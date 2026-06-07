import { create } from "zustand";
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import type {
  CandidateMemoryItem,
  ExecutionLogItem,
  MemoryItem,
  NodeExecutionStatus, // 节点执行状态
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeType,
  WorkflowState,
  WorkflowValidationResult,
} from "../types/workflow";
import { nodeRegistry } from "../runtime/nodeRegistry";
import { buildNodeRuntimeInput, getDisplayText } from "../runtime/output";
import {
  completeWorkflowRunApi,
  createNodeRunApi,
  createWorkflowRunApi,
} from "../api/workflowRuns";
import { createWorkflowApi } from "../api/workflows";
import {
  clearWorkflowMemoryApi,
  createMemoryApi,
  deleteMemoryApi,
  listMemoryApi,
  updateMemoryApi,
} from "../api/memory";
//localstorage工具函数
const SAVED_WORKFLOWS_STORAGE_KEY = "agent-workflow:saved-workflows";
//声明最大并行节点数
const MAX_PARALLEL_NODES = 4;

//当前活动的工作流abort控制器
let activeWorkflowAbortController: AbortController | null = null;

//human
const humanApprovalResolvers = new Map<
  string,
  {
    resolve: (decision: { approved: boolean; reason?: string }) => void;
    reject: (error: Error) => void;
    cleanup?: () => void;
  }
>();

//从abortsignal中提取取消原因，并转化成字符串
function getAbortReasonMessage(signal?: AbortSignal) {
  const reason = signal?.reason;

  if (typeof reason === "string") {
    return reason;
  }

  if (reason instanceof Error) {
    return reason.message;
  }

  return "请求已取消。";
}

//判断一个错误是否是‘取消‘的错误
function isAbortError(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const value = error as any;

  return (
    value.name === "AbortError" ||
    String(value.message || "").includes("aborted") ||
    String(value.message || "").includes("取消") ||
    String(value.message || "").includes("停止")
  );
}

function isUserCancelledWorkflow(message: string | null, signal: AbortSignal) {
  const reason = getAbortReasonMessage(signal);
  const text = [message, reason].filter(Boolean).join(" ");

  return text.includes("用户已停止工作流") || text.includes("新的工作流开始");
}

//把父级取消和子级取消合并起来
function createLinkAbortController(params: {
  parentSignal: AbortSignal;
  timeoutMs: number;
  timeoutMessage: string;
}) {
  //创建子controller
  const controller = new AbortController();

  const abortFromParent = () => {
    if (!controller.signal.aborted) {
      controller.abort(params.parentSignal.reason || "工作流已停止");
    }
  };

  //父级取消时，子级也取消
  params.parentSignal.addEventListener("abort", abortFromParent, {
    once: true,
  });

  //子任务超时自动取消
  const timeoutId = window.setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort(params.timeoutMessage);
    }
  }, params.timeoutMs);

  //任务结束时清理资源
  const clearup = () => {
    window.clearTimeout(timeoutId);
    params.parentSignal.removeEventListener("abort", abortFromParent);
  };

  return {
    controller,
    clearup,
    signal: controller.signal,
  };
}

//让一个普通的异步任务支持abortsignal取消，通过promise.race实现
function runWithAbortSignal<T>(
  task: () => Promise<T> | T,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new Error(getAbortReasonMessage(signal)));
  }

  let removeAbortListener: (() => void) | null = null;

  //当检测到abort直接reject，否则一直pending
  const abortPromise = new Promise<never>((_, reject) => {
    const onAbort = () => {
      reject(new Error(getAbortReasonMessage(signal)));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    removeAbortListener = () => {
      signal.removeEventListener("abort", onAbort);
    };
  });

  const taskPromise = Promise.resolve().then(task);

  taskPromise.catch(() => {
    // 防止 race 后原始 promise 后续 reject 造成未处理异常
  });

  return Promise.race([taskPromise, abortPromise]).finally(() => {
    removeAbortListener?.();
  });
}

function createRuntimeId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isUuid(value: string | null | undefined): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
//从localstorage中获取相关值
function readJsonFromStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(key);

    if (!raw) {
      return fallback;
    }

    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
function writeJsonToStorage<T>(key: string, value: T) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(key, JSON.stringify(value));
}

function getFinalOutputText(params: {
  nodes: WorkflowNode[];
  nodeOutputs: Record<string, unknown>;
}) {
  const outputNodes = params.nodes.filter((node) => node.type === "output");

  return outputNodes
    .map((node) => getDisplayText(params.nodeOutputs[node.id]))
    .filter(Boolean)
    .join("\n\n");
}

function getWorkflowInputText(params: {
  userInput?: string;
  nodes: WorkflowNode[];
  nodeOutputs: Record<string, unknown>;
}) {
  if (typeof params.userInput === "string" && params.userInput.trim()) {
    return params.userInput.trim();
  }

  const inputNode = params.nodes.find((node) => node.type === "input");

  return inputNode ? getDisplayText(params.nodeOutputs[inputNode.id]).trim() : "";
}

function normalizeMemoryContent(text: string) {
  return text.replace(/[\s。，,.！!？?]/g, "").trim();
}

function isDuplicateMemory(params: {
  content: string;
  existingMemory: MemoryItem[];
  existingCandidates: CandidateMemoryItem[];
}) {
  const normalized = normalizeMemoryContent(params.content);

  if (!normalized) return true;

  return (
    params.existingMemory.some(
      (item) => normalizeMemoryContent(item.content) === normalized,
    ) ||
    params.existingCandidates.some(
      (item) => normalizeMemoryContent(item.content) === normalized,
    )
  );
}

function includesAny(text: string, keywords: string[]) {
  return keywords.some((keyword) => text.includes(keyword));
}

function findMemoryByContentKeywords(memory: MemoryItem[], keywords: string[]) {
  return memory.find((item) => includesAny(item.content, keywords));
}

function createCandidateMemoryItems(input: {
  workflowId: string;
  userInput: string;
  finalText: string;
  existingMemory: MemoryItem[];
  existingCandidates: CandidateMemoryItem[];
}): CandidateMemoryItem[] {
  const userInput = input.userInput.trim();

  if (!userInput) return [];

  const memoryIntentKeywords = [
    "记住",
    "以后",
    "下次",
    "默认",
    "每次",
    "都要",
    "不要",
    "偏好",
    "我喜欢",
    "我希望",
    "我不喜欢",
    "尽量",
  ];
  const hasMemoryIntent = memoryIntentKeywords.some((keyword) =>
    userInput.includes(keyword),
  );

  if (!hasMemoryIntent) return [];

  type CandidateDraft = Omit<
    CandidateMemoryItem,
    "id" | "workflowId" | "createdAt"
  >;

  const candidates: CandidateDraft[] = [];

  const pushCreateCandidate = (candidate: Omit<CandidateDraft, "action">) => {
    candidates.push({
      ...candidate,
      action: "create",
    });
  };

  const pushUpdateCandidate = (params: {
    target: MemoryItem;
    content: string;
    category: CandidateMemoryItem["category"];
    tags: string[];
    reason: string;
    score: number;
  }) => {
    candidates.push({
      action: "update",
      role: "system",
      content: params.content,
      source: "candidate",
      category: params.category,
      targetMemoryId: params.target.id,
      tags: params.tags,
      reason: params.reason,
      score: params.score,
    });
  };

  const pushDisableCandidate = (params: {
    target: MemoryItem;
    category: CandidateMemoryItem["category"];
    tags: string[];
    reason: string;
    score: number;
  }) => {
    candidates.push({
      action: "disable",
      role: "system",
      content: params.target.content,
      source: "candidate",
      category: params.category,
      targetMemoryId: params.target.id,
      tags: params.tags,
      reason: params.reason,
      score: params.score,
    });
  };

  const wantsDisable =
    includesAny(userInput, ["不要记住", "别记住", "忘记", "删除记忆", "取消记忆"]) ||
    (userInput.includes("不要") && includesAny(userInput, ["记忆", "memory", "Memory"]));

  if (wantsDisable) {
    const disableRules: Array<{
      keywords: string[];
      category: CandidateMemoryItem["category"];
      tags: string[];
      reason: string;
    }> = [
      {
        keywords: ["怕冷", "冷"],
        category: "personal_preference",
        tags: ["candidate", "personal_preference"],
        reason: "用户表达了不再保留怕冷相关记忆的意图。",
      },
      {
        keywords: ["简洁", "简短", "短一点", "啰嗦"],
        category: "style_preference",
        tags: ["candidate", "style_preference"],
        reason: "用户表达了不再保留简洁回答偏好的意图。",
      },
      {
        keywords: ["面试", "简历", "求职"],
        category: "scenario_preference",
        tags: ["candidate", "scenario_preference"],
        reason: "用户表达了不再保留面试相关场景记忆的意图。",
      },
    ];

    for (const rule of disableRules) {
      if (!includesAny(userInput, rule.keywords)) continue;

      const target = findMemoryByContentKeywords(
        input.existingMemory,
        rule.keywords,
      );

      if (target) {
        pushDisableCandidate({
          target,
          category: rule.category,
          tags: rule.tags,
          reason: rule.reason,
          score: 4,
        });
      }
    }

    return candidates.map((candidate) => ({
      ...candidate,
      id: createRuntimeId("candidate-memory"),
      workflowId: input.workflowId,
      createdAt: Date.now(),
    }));
  }

  if (includesAny(userInput, ["怕冷", "容易冷", "不抗冻"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户偏好：给出建议时需要考虑用户怕冷。",
      source: "candidate",
      category: "personal_preference",
      tags: ["candidate", "personal_preference"],
      reason: "用户输入中表达了长期偏好“怕冷”。",
      score: 4,
    });
  }

  if (includesAny(userInput, ["怕热", "容易热"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户偏好：给出建议时需要考虑用户怕热。",
      source: "candidate",
      category: "personal_preference",
      tags: ["candidate", "personal_preference"],
      reason: "用户输入中表达了长期偏好“怕热”。",
      score: 4,
    });
  }

  if (includesAny(userInput, ["不吃辣", "不能吃辣"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户偏好：饮食建议中应避免辛辣。",
      source: "candidate",
      category: "personal_preference",
      tags: ["candidate", "personal_preference"],
      reason: "用户输入中表达了饮食偏好或限制。",
      score: 4,
    });
  }

  if (includesAny(userInput, ["清淡"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户偏好：饮食建议应偏清淡。",
      source: "candidate",
      category: "personal_preference",
      tags: ["candidate", "personal_preference"],
      reason: "用户输入中表达了饮食风格偏好。",
      score: 3,
    });
  }

  if (includesAny(userInput, ["预算有限", "便宜", "省钱", "别太贵"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户偏好：推荐方案时应考虑预算，避免过高成本。",
      source: "candidate",
      category: "constraint",
      tags: ["candidate", "constraint"],
      reason: "用户输入中表达了预算约束。",
      score: 4,
    });
  }

  if (includesAny(userInput, ["简洁", "短一点", "简短", "别太啰嗦", "不要太啰嗦"])) {
    const detailedMemory = findMemoryByContentKeywords(input.existingMemory, [
      "详细",
      "分步骤",
      "更详细",
    ]);

    if (detailedMemory) {
      pushUpdateCandidate({
        target: detailedMemory,
        content: "用户回答风格偏好：回答应尽量简洁。",
        category: "style_preference",
        tags: ["candidate", "style_preference"],
        reason: "用户新的回答风格偏好与已有详细回答偏好冲突，建议更新。",
        score: 4,
      });
    } else {
      pushCreateCandidate({
        role: "system",
        content: "用户回答风格偏好：回答应尽量简洁。",
        source: "candidate",
        category: "style_preference",
        tags: ["candidate", "style_preference"],
        reason: "用户输入中表达了回答风格偏好。",
        score: 4,
      });
    }
  }

  if (includesAny(userInput, ["详细", "讲细", "分步骤", "一步步"])) {
    const conciseMemory = findMemoryByContentKeywords(input.existingMemory, [
      "简洁",
      "简短",
      "短",
    ]);

    if (conciseMemory) {
      pushUpdateCandidate({
        target: conciseMemory,
        content: "用户回答风格偏好：回答应更详细并分步骤。",
        category: "style_preference",
        tags: ["candidate", "style_preference"],
        reason: "用户新的回答风格偏好与已有简洁回答偏好冲突，建议更新。",
        score: 4,
      });
    } else {
      pushCreateCandidate({
        role: "system",
        content: "用户回答风格偏好：回答应更详细并分步骤。",
        source: "candidate",
        category: "style_preference",
        tags: ["candidate", "style_preference"],
        reason: "用户输入中表达了回答风格偏好。",
        score: 4,
      });
    }
  }

  if (includesAny(userInput, ["表格", "表格形式"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户回答风格偏好：适合对比的信息优先使用表格。",
      source: "candidate",
      category: "style_preference",
      tags: ["candidate", "style_preference"],
      reason: "用户输入中表达了展示格式偏好。",
      score: 3,
    });
  }

  if (includesAny(userInput, ["正式一点", "正式"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户回答风格偏好：回答应保持正式表达。",
      source: "candidate",
      category: "style_preference",
      tags: ["candidate", "style_preference"],
      reason: "用户输入中表达了语气风格偏好。",
      score: 3,
    });
  }

  if (includesAny(userInput, ["口语化", "自然一点"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户回答风格偏好：回答应更口语化、自然。",
      source: "candidate",
      category: "style_preference",
      tags: ["candidate", "style_preference"],
      reason: "用户输入中表达了语气风格偏好。",
      score: 3,
    });
  }

  if (includesAny(userInput, ["不要用英文", "不用英文", "别用英文"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户约束：回答中应尽量避免使用英文。",
      source: "candidate",
      category: "constraint",
      tags: ["candidate", "constraint"],
      reason: "用户输入中表达了语言使用约束。",
      score: 4,
    });
  }

  if (includesAny(userInput, ["不要太复杂", "别太复杂", "简单一点"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户约束：方案应尽量简单，避免过度复杂。",
      source: "candidate",
      category: "constraint",
      tags: ["candidate", "constraint"],
      reason: "用户输入中表达了复杂度约束。",
      score: 4,
    });
  }

  if (includesAny(userInput, ["面试", "简历", "求职"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户偏好：建议内容需要结合面试场景。",
      source: "candidate",
      category: "scenario_preference",
      tags: ["candidate", "scenario_preference"],
      reason: "用户输入中表达了长期场景偏好。",
      score: 3,
    });
  }

  if (includesAny(userInput, ["旅行", "出差"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户场景偏好：建议内容需要结合旅行或出差场景。",
      source: "candidate",
      category: "scenario_preference",
      tags: ["candidate", "scenario_preference"],
      reason: "用户输入中表达了长期场景偏好。",
      score: 3,
    });
  }

  if (includesAny(userInput, ["穿搭", "穿衣", "衣服"])) {
    pushCreateCandidate({
      role: "system",
      content: "用户场景偏好：建议内容需要结合穿搭场景。",
      source: "candidate",
      category: "scenario_preference",
      tags: ["candidate", "scenario_preference"],
      reason: "用户输入中表达了长期场景偏好。",
      score: 3,
    });
  }

  if (candidates.length === 0) {
    pushCreateCandidate({
      role: "system",
      content: `用户偏好：${userInput.slice(0, 60)}`,
      source: "candidate",
      category: "default_rule",
      tags: ["candidate", "default_rule"],
      reason: "用户输入中包含长期记忆意图。",
      score: 3,
    });
  }

  return candidates
    .map((candidate) => ({
      ...candidate,
      content: candidate.content.slice(0, 80),
      id: createRuntimeId("candidate-memory"),
      workflowId: input.workflowId,
      createdAt: Date.now(),
    }))
    .filter(
      (candidate) =>
        candidate.action !== "create" ||
        !isDuplicateMemory({
          content: candidate.content,
          existingMemory: input.existingMemory,
          existingCandidates: input.existingCandidates,
        }),
    );
}

//获取节点位置
const getNodePosition = (count: number) => {
  return {
    x: 100 + (count % 3) * 220,
    y: 80 + Math.floor(count / 3) * 140,
  };
};

//根据节点类型创建节点
const createNodeByType = (
  type: WorkflowNodeType,
  id: string,
  nodePosition: { x: number; y: number },
): WorkflowNode => {
  switch (type) {
    case "input":
      return {
        id,
        type: "input",
        position: nodePosition,
        data: {
          title: "Input Node",
          description: "输入文本",
          defaultText: "",
        },
      };

    case "llm":
      return {
        id,
        type: "llm",
        position: nodePosition,
        data: {
          title: "LLM Node",
          description: "调用 DeepSeek 大模型",
          systemPrompt: "You are a helpful assistant.",
          userPrompt: "{{input}}",
          temperature: 0.7,
          model: "deepseek-v4-flash",
          thinkingEnabled: false,
          reasoningEffort: "high",
          maxTokens: 1024,

          executionMode: "chat",

          streamingEnabled: true,
          responseFormat: "text",
          dataSchema: `{
  "text": "给用户展示的自然语言结果",
  "data": {
    "key": "给后续 Tool 节点使用的结构化数据"
  }
}`,
          targetToolName: "",
          extractFields: [],
          toolCallingEnabled: true,

          agentMaxSteps: 5,
          memoryEnabled: true,
        },
      };

    case "tool":
      return {
        id,
        type: "tool",
        position: nodePosition,
        data: {
          title: "Tool Node",
          description: "调用工具",
          toolName: "calculator",
          argsTemplate: `{
  "expression": "{{input}}"
}`,
        },
      };
    case "condition":
      return {
        id,
        type: "condition",
        position: nodePosition,
        data: {
          title: "Condition Node",
          description: "根据上游数据选择 true / false 分支",
          combinator: "all",
          rules: [
            {
              id: createRuntimeId("condition-rule"),
              path: "data",
              operator: "exists",
              value: "",
            },
          ],
        },
      };

    case "human":
      return {
        id,
        type: "human",
        position: nodePosition,
        data: {
          title: "Human Approval",
          description: "等待用户确认后继续执行",
          approvalTitle: "请确认是否继续执行",
          approvalDescription: "请检查上游节点输出，确认是否继续执行后续流程。",
          approvalTimeoutMs: 300000,
        },
      };
    case "output":
      return {
        id,
        type: "output",
        position: nodePosition,
        data: {
          title: "Output Node",
          description: "输出最终结果",
        },
      };
  }
};

//把agent实际调用工具时的参数转成TOOL Node 的默认atgstemplate
function createArgsTemplateFromToolCallArgs(
  args?: Record<string, unknown>,
): string {
  if (!args || typeof args !== "object") {
    return "{}";
  }

  return JSON.stringify(args, null, 2);
}
//创建初始节点状态映射
const createInitialNodeStatusMap = (
  nodes: WorkflowNode[],
): Record<string, NodeExecutionStatus> => {
  const statusMap: Record<string, NodeExecutionStatus> = {};

  //初始所有节点的状态是idle
  for (const node of nodes) {
    statusMap[node.id] = "idle"; // 初始状态为 idle
  }
  return statusMap;
};

const createLog = (
  node: WorkflowNode,
  status: "running" | "success" | "error" | "skipped" | "waiting",
  message: string,
): ExecutionLogItem => {
  return {
    id: `${node.id}-${status}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    nodeId: node.id,
    nodeTitle: node.data.title,
    nodeType: node.type,
    status,
    message,
    timestamp: Date.now(),
  };
};

//验证工作流是否有效
const runWorkflowValidation = (
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): WorkflowValidationResult => {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const outgoingEdges = new Map<string, WorkflowEdge[]>();
  const incomingEdges = new Map<string, WorkflowEdge[]>();
  const adjacencyMap = new Map<string, string[]>();
  const reverseAdjacencyMap = new Map<string, string[]>();

  for (const node of nodes) {
    outgoingEdges.set(node.id, []);
    incomingEdges.set(node.id, []);
    adjacencyMap.set(node.id, []);
    reverseAdjacencyMap.set(node.id, []);
  }

  for (const edge of edges) {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);

    if (!sourceNode || !targetNode) {
      errors.push(
        `存在断开的连线：${edge.source} -> ${edge.target}，请删除后重新连接。`,
      );
      continue;
    }

    if (edge.source === edge.target) {
      errors.push(`节点「${sourceNode.data.title}」不能连接到自己。`);
      continue;
    }

    outgoingEdges.get(edge.source)?.push(edge);
    incomingEdges.get(edge.target)?.push(edge);
    adjacencyMap.get(edge.source)?.push(edge.target);
    reverseAdjacencyMap.get(edge.target)?.push(edge.source);
  }

  const collectReachable = (
    startIds: string[],
    adjacency: Map<string, string[]>,
  ) => {
    const visited = new Set<string>();
    const queue = [...startIds];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;

      visited.add(current);

      const neighbors = adjacency.get(current) || [];
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          queue.push(neighbor);
        }
      }
    }

    return visited;
  };

  // 1. 必须有且仅有一个 Input
  const inputNodes = nodes.filter((node) => node.type === "input");
  if (inputNodes.length === 0) {
    errors.push("流程必须包含 1 个 Input 节点。");
  }
  if (inputNodes.length > 1) {
    errors.push("流程中只能存在 1 个 Input 节点。");
  }

  // 2. 至少有一个 Output
  const outputNodes = nodes.filter((node) => node.type === "output");
  if (outputNodes.length === 0) {
    errors.push("流程至少需要 1 个 Output 节点。");
  }

  // 3. Input 不能直接连接 Output
  for (const edge of edges) {
    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);

    if (!sourceNode || !targetNode) continue;

    if (sourceNode.type === "input" && targetNode.type === "output") {
      errors.push("Input 节点不能直接连接 Output 节点。");
      break;
    }
  }

  const { hasCycle } = topologicalSort(nodes, edges);
  if (hasCycle) {
    errors.push("检测到环，当前流程不是合法 DAG。");
  }

  for (const inputNode of inputNodes) {
    if ((incomingEdges.get(inputNode.id) || []).length > 0) {
      errors.push(`Input 节点「${inputNode.data.title}」不能有入边。`);
    }
  }

  for (const outputNode of outputNodes) {
    if ((incomingEdges.get(outputNode.id) || []).length === 0) {
      errors.push(`Output 节点「${outputNode.data.title}」至少需要一个上游节点。`);
    }

    if ((outgoingEdges.get(outputNode.id) || []).length > 0) {
      warnings.push(
        `Output 节点「${outputNode.data.title}」还有下游节点，这些节点不会影响最终输出，建议确认连接方向。`,
      );
    }
  }

  // 4. 所有节点必须从 Input 可达
  if (inputNodes.length === 1) {
    const inputId = inputNodes[0].id;
    const visited = collectReachable([inputId], adjacencyMap);

    const unreachableNodes = nodes.filter((node) => !visited.has(node.id));
    if (unreachableNodes.length > 0) {
      const titles = unreachableNodes.map((node) => node.data.title || node.id);
      errors.push(
        `存在不可达节点，这些节点无法从 Input 到达：${titles.join("、")}`,
      );
    }
  }

  if (outputNodes.length > 0) {
    const canReachOutput = collectReachable(
      outputNodes.map((node) => node.id),
      reverseAdjacencyMap,
    );

    const deadEndNodes = nodes.filter(
      (node) => node.type !== "output" && !canReachOutput.has(node.id),
    );

    if (deadEndNodes.length > 0) {
      const titles = deadEndNodes.map((node) => node.data.title || node.id);
      warnings.push(
        `这些节点没有通向 Output 的路径，运行后可能看不到它们的结果：${titles.join("、")}`,
      );
    }
  }

  for (const node of nodes) {
    const incoming = incomingEdges.get(node.id) || [];
    const outgoing = outgoingEdges.get(node.id) || [];

    if (node.type !== "input" && incoming.length === 0) {
      warnings.push(
        `节点「${node.data.title}」没有上游输入，运行时可能拿不到预期数据。`,
      );
    }

    if (
      node.type !== "output" &&
      node.type !== "condition" &&
      node.type !== "human" &&
      outgoing.length === 0
    ) {
      warnings.push(
        `节点「${node.data.title}」没有下游节点，它的结果不会继续传递。`,
      );
    }
  }

  //condition的校验
  for (const node of nodes) {
    if (node.type !== "condition") continue;

    const nodeOutgoingEdges = outgoingEdges.get(node.id) || [];

    if (nodeOutgoingEdges.length === 0) {
      errors.push(
        `Condition 节点「${node.data.title}」至少需要连接一个 true 或 false 分支。`,
      );
      continue;
    }

    const invalidEdges = nodeOutgoingEdges.filter(
      (edge) => edge.sourceHandle !== "true" && edge.sourceHandle !== "false",
    );

    if (invalidEdges.length > 0) {
      errors.push(
        `Condition 节点「${node.data.title}」的出边必须从 true 或 false handle 连接。`,
      );
    }

    const branchCounts = new Map<string, number>();
    for (const edge of nodeOutgoingEdges) {
      const branch = String(edge.sourceHandle || "");
      branchCounts.set(branch, (branchCounts.get(branch) || 0) + 1);
    }

    for (const branch of ["true", "false"]) {
      if ((branchCounts.get(branch) || 0) === 0) {
        warnings.push(
          `Condition 节点「${node.data.title}」缺少 ${branch} 分支，部分判断结果会直接中断后续路径。`,
        );
      }

      if ((branchCounts.get(branch) || 0) > 1) {
        warnings.push(
          `Condition 节点「${node.data.title}」有多个 ${branch} 分支，命中时会并行触发多个下游节点。`,
        );
      }
    }

    const rules = node.data.rules || [];
    if (rules.length === 0) {
      errors.push(`Condition 节点「${node.data.title}」至少需要一条判断规则。`);
    }

    for (const [index, rule] of rules.entries()) {
      if (!String(rule.path || "").trim()) {
        errors.push(
          `Condition 节点「${node.data.title}」第 ${index + 1} 条规则缺少判断路径。`,
        );
      }
    }
  }

  //human的校验
  for (const node of nodes) {
    if (node.type !== "human") continue;

    const nodeOutgoingEdges = outgoingEdges.get(node.id) || [];

    if (nodeOutgoingEdges.length === 0) {
      errors.push(
        `Human 节点「${node.data.title}」至少需要连接一个 approved 或 rejected 分支。`,
      );
      continue;
    }

    const invalidEdges = nodeOutgoingEdges.filter(
      (edge) =>
        edge.sourceHandle !== "approved" && edge.sourceHandle !== "rejected",
    );

    if (invalidEdges.length > 0) {
      errors.push(
        `Human 节点「${node.data.title}」的出边必须从 approved 或 rejected handle 连接。`,
      );
    }

    const branchCounts = new Map<string, number>();
    for (const edge of nodeOutgoingEdges) {
      const branch = String(edge.sourceHandle || "");
      branchCounts.set(branch, (branchCounts.get(branch) || 0) + 1);
    }

    for (const branch of ["approved", "rejected"]) {
      if ((branchCounts.get(branch) || 0) === 0) {
        warnings.push(
          `Human 节点「${node.data.title}」缺少 ${branch} 分支，用户选择该结果时后续路径会停止。`,
        );
      }

      if ((branchCounts.get(branch) || 0) > 1) {
        warnings.push(
          `Human 节点「${node.data.title}」有多个 ${branch} 分支，命中时会并行触发多个下游节点。`,
        );
      }
    }

    if (!String(node.data.approvalTitle || "").trim()) {
      warnings.push(`Human 节点「${node.data.title}」没有配置审批标题。`);
    }
  }

  for (const node of nodes) {
    if (node.type === "llm") {
      if (!String(node.data.systemPrompt || "").trim()) {
        warnings.push(`LLM 节点「${node.data.title}」没有 system prompt。`);
      }

      if (!String(node.data.userPrompt || "").trim()) {
        errors.push(`LLM 节点「${node.data.title}」缺少 user prompt。`);
      }

      if (
        node.data.executionMode === "structured_data" &&
        (!node.data.extractFields || node.data.extractFields.length === 0)
      ) {
        warnings.push(
          `Structured Data 节点「${node.data.title}」没有配置抽取字段，后续 Tool 可能拿不到参数。`,
        );
      }
    }

    if (node.type === "tool") {
      if (!String(node.data.toolName || "").trim()) {
        errors.push(`Tool 节点「${node.data.title}」没有选择工具。`);
      }

      const argsMode = node.data.argsMode || "auto";
      if (argsMode === "template") {
        try {
          JSON.parse(node.data.argsTemplate || "{}");
        } catch {
          errors.push(
            `Tool 节点「${node.data.title}」的参数模板不是合法 JSON。`,
          );
        }
      }

      if (argsMode === "auto") {
        const upstreamNodes = (incomingEdges.get(node.id) || [])
          .map((edge) => nodeMap.get(edge.source))
          .filter(Boolean) as WorkflowNode[];
        const hasStructuredUpstream = upstreamNodes.some(
          (sourceNode) =>
            sourceNode.type === "llm" &&
            sourceNode.data.executionMode === "structured_data",
        );

        if (!hasStructuredUpstream) {
          warnings.push(
            `Tool 节点「${node.data.title}」使用自动参数模式，但上游没有明显的 Structured Data 节点，可能会回退到参数模板。`,
          );
        }
      }
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings: [...new Set(warnings)],
  };
};

//把node和edge转化成图结构 方便后续拓扑排序
const buildGraph = (nodes: WorkflowNode[], edges: WorkflowEdge[]) => {
  //入度表 邻接表 入边表
  const indegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();

  //给每个节点初始化
  for (const node of nodes) {
    indegree.set(node.id, 0);
    adjacency.set(node.id, []);
    incoming.set(node.id, []);
  }

  //遍历所有edge填充三个map表
  for (const edge of edges) {
    //邻接表 从source可达target ，把target加入source的邻接表
    adjacency.get(edge.source)?.push(edge.target);
    //入边表 从source可达target ，把source加入target的入边表
    incoming.get(edge.target)?.push(edge.source);
    //入度表 从source可达target ，把target的入度加1
    indegree.set(edge.target, (indegree.get(edge.target) || 0) + 1);
  }

  return { indegree, adjacency, incoming };
};

//返回edge级别结构方便condition节点根据source node的输出判断哪个edge应该被激活
function buildExecutionGraph(nodes: WorkflowNode[], edges: WorkflowEdge[]) {
  const incomingEdges = new Map<string, WorkflowEdge[]>();
  const outgoingEdges = new Map<string, WorkflowEdge[]>();

  for (const node of nodes) {
    incomingEdges.set(node.id, []);
    outgoingEdges.set(node.id, []);
  }

  for (const edge of edges) {
    incomingEdges.get(edge.target)?.push(edge);
    outgoingEdges.get(edge.source)?.push(edge);
  }

  return {
    incomingEdges,
    outgoingEdges,
  };
}

//使用拓扑算法确定节点的执行顺序，并检测是否有环
const topologicalSort = (nodes: WorkflowNode[], edges: WorkflowEdge[]) => {
  //1. 获取图结构
  const { indegree, adjacency } = buildGraph(nodes, edges);

  const queue: string[] = [];
  const order: string[] = [];

  //2. 找出所有入度为0的节点作为起点
  for (const node of nodes) {
    if ((indegree.get(node.id) || 0) === 0) {
      queue.push(node.id);
    }
  }

  //3. 循环处理队列
  while (queue.length > 0) {
    //取出队首节点
    const current = queue.shift()!;
    order.push(current);

    //遍历当前节点的所有下游节点 将其入度减一
    const nextNodes = adjacency.get(current) || [];
    for (const next of nextNodes) {
      indegree.set(next, (indegree.get(next) || 0) - 1);

      //如果入度变成0，加入queue
      if ((indegree.get(next) || 0) === 0) {
        queue.push(next);
      }
    }
  }

  //4. 返回结果,并判断是否有环
  return { order, hasCycle: order.length !== nodes.length };
};

//condition节点辅助函数
function getEdgeRuntimeId(edge: WorkflowEdge) {
  return edge.id || `${edge.source}-${edge.sourceHandle || ""}-${edge.target}`;
}

// function getConditionBranchFromOutput(
//   output: unknown,
// ): "true" | "false" | null {
//   if (!output || typeof output !== "object") {
//     return null;
//   }

//   const value = output as any;

//   if (value.meta?.conditionBranch === "true") return "true";
//   if (value.meta?.conditionBranch === "false") return "false";

//   if (value.data?.branch === "true") return "true";
//   if (value.data?.branch === "false") return "false";

//   return null;
// }

function getBranchFromOutput(output: unknown): string | null {
  if (!output || typeof output !== "object") {
    return null;
  }

  const value = output as any;

  if (typeof value.meta?.conditionBranch === "string") {
    return value.meta.conditionBranch;
  }

  if (typeof value.meta?.humanBranch === "string") {
    return value.meta.humanBranch;
  }

  if (typeof value.data?.branch === "string") {
    return value.data.branch;
  }

  return null;
}

function isEdgeActiveAfterSourceExecution(params: {
  edge: WorkflowEdge;
  sourceNode: WorkflowNode;
  sourceOutput: unknown;
}) {
  if (
    params.sourceNode.type !== "condition" &&
    params.sourceNode.type !== "human"
  ) {
    return true;
  }

  const branch = getBranchFromOutput(params.sourceOutput);

  if (!branch) {
    return false;
  }

  return params.edge.sourceHandle === branch;
}

//导出store
export const useWorkflowStore = create<WorkflowState>((set, get) => ({
  nodes: [],
  edges: [],
  selectedNodeId: null,
  validationResult: null,
  runtimeOutput: null,
  runtimeError: null,
  outputs: {},
  nodeInputs: {},
  nodeStatusMap: {},
  executionLogs: [],
  executionOrder: [],
  isRunning: false,
  executionError: null,
  currentWorkflowId: null,
  //流式输出数据存储
  streamingOutputs: {},

  //memory
  savedWorkflows: readJsonFromStorage(SAVED_WORKFLOWS_STORAGE_KEY, []),
  memory: [],
  candidateMemoryItems: [],
  memoryEnabled: true,
  maxMemoryItems: 10,

  //abort
  isStopping: false,
  workflowTimeoutMs: 60000,
  nodeTimeoutMs: 30000,

  //human
  pendingHumanActions: [],

  setNodes: (nodes) => set({ nodes }),
  setEdges: (edges) => set({ edges }),
  setSelectedNodeId: (nodeId) => set({ selectedNodeId: nodeId }),
  addNode: (type, nodePosition) =>
    set((state) => {
      const id = `${type}-${Date.now()}`;
      const finalPosition = nodePosition ?? getNodePosition(state.nodes.length);
      const newNode = createNodeByType(type, id, finalPosition);

      return {
        nodes: [...state.nodes, newNode],
      };
    }),

  //删除逻辑
  deleteNodeById: (nodeId) => {
    set((state) => {
      //把删除节点和与之相连的edge删除，清空输出
      const nextNodes = state.nodes.filter((node) => node.id !== nodeId);
      const nextEdges = state.edges.filter(
        (edge) => edge.source !== nodeId && edge.target !== nodeId,
      );

      //必须先浅拷贝再删除
      //直接修改会改变原对象，zustand因为引用没变不能检测到变化，不会触发ui重新渲染。违反不可变更新的原则
      const nextOutputs = { ...state.outputs };
      //delete是js原生方法用于删除对象的属性
      delete nextOutputs[nodeId];

      const nextNodeInputs = { ...state.nodeInputs };
      delete nextNodeInputs[nodeId];

      const nextNodeStatusMap = { ...state.nodeStatusMap };
      delete nextNodeStatusMap[nodeId];

      const nextExecutionLogs = state.executionLogs.filter(
        (log) => log.nodeId !== nodeId,
      );
      const nextExecutionOrder = state.executionOrder.filter(
        (id) => id !== nodeId,
      );
      return {
        nodes: nextNodes,
        edges: nextEdges,
        selectedNodeId:
          state.selectedNodeId === nodeId ? null : state.selectedNodeId,
        outputs: nextOutputs,
        nodeInputs: nextNodeInputs,
        nodeStatusMap: nextNodeStatusMap,
        executionLogs: nextExecutionLogs,
        executionOrder: nextExecutionOrder,
      };
    });
  },

  updateNodeData: (nodeId, data) =>
    set((state) => {
      const nextNodes: WorkflowNode[] = state.nodes.map((node) => {
        if (node.id !== nodeId) return node;
        switch (node.type) {
          case "input":
            return { ...node, data: { ...node.data, ...data } };
          case "llm":
            return { ...node, data: { ...node.data, ...data } };
          case "tool":
            return { ...node, data: { ...node.data, ...data } };
          case "output":
            return { ...node, data: { ...node.data, ...data } };
          case "condition":
            return { ...node, data: { ...node.data, ...data } };
          case "human":
            return { ...node, data: { ...node.data, ...data } };
          default:
            return node;
        }
      });
      return { nodes: nextNodes };
    }),
  resetWorkflow: () =>
    set({
      nodes: [],
      edges: [],
      selectedNodeId: null,
      validationResult: null,
      runtimeOutput: null,
      runtimeError: null,
      outputs: {},
      executionOrder: [],
      isRunning: false,
      executionError: null,
      streamingOutputs: {},
      isStopping: false,
      currentWorkflowId: null,
      memory: [],
      candidateMemoryItems: [],
    }),
  validateWorkflow: () => {
    const { nodes, edges } = get();
    const result = runWorkflowValidation(nodes, edges);
    set({ validationResult: result });
    return result;
  },
  clearValidationResult: () => set({ validationResult: null }),
  clearRuntimeResult: () => set({ runtimeOutput: null, runtimeError: null }),
  runSingleNode: async (nodeId, input) => {
    const { nodes } = get();
    const node = nodes.find((item) => item.id === nodeId);
    if (!node) {
      set({ runtimeOutput: null, runtimeError: "未找到目标节点。" });
      return;
    }
    const runtime = nodeRegistry[node.type];
    if (!runtime) {
      set({
        runtimeOutput: null,
        runtimeError: `未注册节点类型：${node.type}`,
      });
      return;
    }
    const result = await runtime.execute(node as never, input, {
      userInput: typeof input === "string" ? input : undefined,
      memory: [],
      nodeOutputs: {},
      currentNodeId: node.id,
    });
    if (result.success) {
      set({ runtimeOutput: result.output, runtimeError: null });
    } else {
      set({
        runtimeOutput: null,
        runtimeError: result.error || "节点执行失败。",
      });
    }
  },
  clearExecutionResult: () =>
    set({
      outputs: {},
      executionOrder: [],
      executionError: null,
      streamingOutputs: {},
      isRunning: false,
      isStopping: false,
    }),

  // runWorkflow: async (userInput) => {
  //   const {
  //     nodes,
  //     edges,
  //     validateWorkflow,
  //     memory,
  //     memoryEnabled,
  //     maxMemoryItems,
  //   } = get();
  //   //初始化
  //   set({
  //     isRunning: true,
  //     executionError: null,
  //     outputs: {},
  //     nodeInputs: {},
  //     nodeStatusMap: createInitialNodeStatusMap(nodes),
  //     executionLogs: [],
  //     executionOrder: [],
  //     streamingOutputs: {},
  //   });
  //   //验证工作流
  //   const validation = validateWorkflow();
  //   if (!validation.isValid) {
  //     set({ isRunning: false, executionError: validation.errors.join("\n") });
  //     return;
  //   }
  //   const { order, hasCycle } = topologicalSort(nodes, edges);
  //   if (hasCycle) {
  //     set({
  //       isRunning: false,
  //       executionError: "检测到环，当前流程不是合法 DAG。",
  //     });
  //     return;
  //   }

  //   const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  //   const { incoming } = buildGraph(nodes, edges);
  //   const nodeOutputs: Record<string, unknown> = {};
  //   const nodeInputs: Record<string, unknown> = {};
  //   const executedOrder: string[] = [];
  //   const logs: ExecutionLogItem[] = [];
  //   const statusMap: Record<string, NodeExecutionStatus> =
  //     createInitialNodeStatusMap(nodes);
  //   for (const nodeId of order) {
  //     const node = nodeMap.get(nodeId);
  //     if (!node) {
  //       set({
  //         isRunning: false,
  //         executionError: `执行失败：未找到节点 ${nodeId}`,
  //         outputs: nodeOutputs,
  //         nodeInputs,
  //         nodeStatusMap: statusMap,
  //         executionLogs: logs,
  //         executionOrder: executedOrder,
  //       });
  //       return;
  //     }
  //     const runtime = nodeRegistry[node.type];

  //     if (!runtime) {
  //       statusMap[node.id] = "error";
  //       logs.push(
  //         createLog(node, "error", `节点类型 ${node.type} 未注册 runtime`),
  //       );
  //       set({
  //         isRunning: false,
  //         executionError: `执行失败：节点类型 ${node.type} 未注册 runtime`,
  //         outputs: nodeOutputs,
  //         nodeInputs,
  //         nodeStatusMap: { ...statusMap },
  //         executionLogs: [...logs],
  //         executionOrder: [...executedOrder],
  //       });
  //       return;
  //     }

  //     //找到对应的runtime函数
  //     const upstreamNodeIds = incoming.get(node.id) || [];

  //     const input = buildNodeRuntimeInput({
  //       upstreamNodeIds,
  //       nodeOutputs,
  //       nodeMap,
  //     });

  //     nodeInputs[node.id] = input;
  //     statusMap[node.id] = "running";
  //     logs.push(createLog(node, "running", `节点 ${node.data.title} 开始执行`));
  //     set({
  //       nodeInputs: { ...nodeInputs },
  //       nodeStatusMap: { ...statusMap },
  //       executionLogs: [...logs],
  //     });

  //     const result = await runtime.execute(node as never, input, {
  //       userInput,
  //       memory: memoryEnabled ? memory.slice(-maxMemoryItems) : [],
  //       nodeOutputs,
  //       currentNodeId: node.id,

  //       //把这个函数传给runtime函数，用于流式输出时调用
  //       //实时将流式输出存储到state 页面数据更新
  //       emitStreamChunk: (chunk) => {
  //         set((state) => {
  //           const previous = state.streamingOutputs[chunk.nodeId] || "";
  //           const nextText =
  //             chunk.fullText !== undefined
  //               ? chunk.fullText
  //               : previous + (chunk.textDelta || "");

  //           return {
  //             streamingOutputs: {
  //               ...state.streamingOutputs,
  //               [chunk.nodeId]: nextText,
  //             },
  //           };
  //         });
  //       },
  //     });

  //     if (!result.success) {
  //       statusMap[node.id] = "error";
  //       logs.push(
  //         createLog(
  //           node,
  //           "error",
  //           result.error || `节点 ${node.data.title} 执行失败`,
  //         ),
  //       );
  //       set({
  //         isRunning: false,
  //         executionError:
  //           result.error || `节点 ${node.data.title || node.id} 执行失败。`,
  //         outputs: { ...nodeOutputs },
  //         nodeInputs: { ...nodeInputs },
  //         nodeStatusMap: { ...statusMap },
  //         executionLogs: [...logs],
  //         executionOrder: [...executedOrder],
  //       });
  //       return;
  //     }
  //     nodeOutputs[node.id] = result.output;
  //     executedOrder.push(node.id);
  //     statusMap[node.id] = "success";

  //     const toolCalls = getAgentToolCalls(result.output);

  //     if (toolCalls.length > 0) {
  //       logs.push(
  //         createLog(
  //           node,
  //           "success",
  //           `LLM 自动调用了 ${toolCalls.length} 个工具`,
  //         ),
  //       );

  //       for (const toolCall of toolCalls) {
  //         const toolName = toolCall.name || "unknown";
  //         const toolArgs = JSON.stringify(toolCall.arguments ?? {});
  //         const toolResult = formatToolCallResult(toolCall.result);

  //         logs.push(
  //           createLog(
  //             node,
  //             "success",
  //             `Tool Calling：${toolName}，参数：${toolArgs}，结果：${toolResult}`,
  //           ),
  //         );
  //       }
  //     }

  //     let successMessage = `节点 ${node.data.title} 执行成功`;

  //     if (
  //       result.output &&
  //       typeof result.output === "object" &&
  //       "type" in result.output &&
  //       (result.output as any).type === "llm_result"
  //     ) {
  //       const usage = (result.output as any).usage;
  //       const model = (result.output as any).model;

  //       successMessage = `LLM 调用成功${model ? `，模型：${model}` : ""}`;

  //       if (usage) {
  //         successMessage += `，Token：${JSON.stringify(usage)}`;
  //       }
  //     }

  //     if (
  //       result.output &&
  //       typeof result.output === "object" &&
  //       "type" in result.output &&
  //       (result.output as any).type === "llm_result"
  //     ) {
  //       const usage = (result.output as any).usage;
  //       const model = (result.output as any).model;

  //       successMessage = `LLM 调用成功${model ? `，模型：${model}` : ""}`;

  //       if (usage) {
  //         successMessage += `，Token：${JSON.stringify(usage)}`;
  //       }
  //     }

  //     logs.push(createLog(node, "success", successMessage));

  //     set({
  //       outputs: { ...nodeOutputs },
  //       nodeInputs: { ...nodeInputs },
  //       nodeStatusMap: { ...statusMap },
  //       executionLogs: [...logs],
  //       executionOrder: [...executedOrder],
  //     });
  //   }

  //   //
  //   let nextMemory = get().memory;

  //   if (memoryEnabled) {
  //     const inputNode = nodes.find((node) => node.type === "input");
  //     const outputNodes = nodes.filter((node) => node.type === "output");

  //     const userMemoryText = inputNode
  //       ? extractTextFromOutput(nodeOutputs[inputNode.id])
  //       : "";

  //     const assistantMemoryText = outputNodes
  //       .map((node) => extractTextFromOutput(nodeOutputs[node.id]))
  //       .filter(Boolean)
  //       .join("\n\n");

  //     const newMemoryItems = [];

  //     if (userMemoryText.trim()) {
  //       newMemoryItems.push({
  //         id: createRuntimeId("memory"),
  //         role: "user" as const,
  //         content: userMemoryText,
  //         createdAt: Date.now(),
  //         source: "workflow_input",
  //       });
  //     }

  //     if (assistantMemoryText.trim()) {
  //       newMemoryItems.push({
  //         id: createRuntimeId("memory"),
  //         role: "assistant" as const,
  //         content: assistantMemoryText,
  //         createdAt: Date.now(),
  //         source: "workflow_output",
  //       });
  //     }

  //     if (newMemoryItems.length > 0) {
  //       nextMemory = [...nextMemory, ...newMemoryItems].slice(-maxMemoryItems);
  //       writeJsonToStorage(MEMORY_STORAGE_KEY, nextMemory);
  //     }
  //   }
  //   set({
  //     isRunning: false,
  //     outputs: nodeOutputs,
  //     nodeInputs,
  //     nodeStatusMap: statusMap,
  //     executionLogs: logs,
  //     executionOrder: executedOrder,
  //     executionError: null,
  //     memory: nextMemory,
  //   });
  // },

  runWorkflow: async (userInput) => {
    const {
      nodes,
      edges,
      validateWorkflow,
      memoryEnabled,
      maxMemoryItems,
      workflowTimeoutMs,
      nodeTimeoutMs,
      currentWorkflowId,
    } = get();

    //初始化 清空上一次运行状态
    set({
      isRunning: true,
      isStopping: false,
      executionError: null,
      outputs: {},
      nodeInputs: {},
      streamingOutputs: {},
      nodeStatusMap: createInitialNodeStatusMap(nodes),
      executionLogs: [],
      executionOrder: [],
    });

    //取消旧的workflow
    activeWorkflowAbortController?.abort("新的工作流开始，旧工作流已取消。");
    //创建当前workflow的总控制器
    const workflowAbortController = new AbortController();
    activeWorkflowAbortController = workflowAbortController;

    //workflow总超时
    const workflowTimeoutId = window.setTimeout(() => {
      if (!workflowAbortController.signal.aborted) {
        workflowAbortController.abort(
          `工作流执行超时，已超过 ${workflowTimeoutMs}ms。`,
        );
      }
    }, workflowTimeoutMs);

    const cleanupWorkflowRun = () => {
      window.clearTimeout(workflowTimeoutId);

      if (activeWorkflowAbortController === workflowAbortController) {
        activeWorkflowAbortController = null;
      }
    };

    const validation = validateWorkflow();

    if (!validation.isValid) {
      //早返回要清理timeout和controller
      cleanupWorkflowRun();
      set({
        isRunning: false,
        executionError: validation.errors.join("\n"),
      });
      return;
    }

    const { order, hasCycle } = topologicalSort(nodes, edges);

    if (hasCycle) {
      cleanupWorkflowRun();
      set({
        isRunning: false,
        executionError: "检测到环，当前流程不是合法 DAG。",
      });
      return;
    }

    let currentRunId: string | null = null;
    const workflowStartedAt = Date.now();
    let persistedWorkflowId: string | null = isUuid(currentWorkflowId)
      ? currentWorkflowId
      : null;

    if (!persistedWorkflowId) {
      try {
        const workflow = await createWorkflowApi({
          name: `自动保存工作流 ${new Date(workflowStartedAt).toLocaleString()}`,
          nodes,
          edges,
        });
        const snapshot = {
          id: workflow.id,
          name: workflow.name,
          nodes: workflow.nodes,
          edges: workflow.edges,
          createdAt: Date.parse(workflow.createdAt) || workflowStartedAt,
          updatedAt: Date.parse(workflow.updatedAt) || workflowStartedAt,
        };

        persistedWorkflowId = workflow.id;

        set((state) => {
          const nextSavedWorkflows = [snapshot, ...state.savedWorkflows];

          writeJsonToStorage(SAVED_WORKFLOWS_STORAGE_KEY, nextSavedWorkflows);

          return {
            currentWorkflowId: workflow.id,
            savedWorkflows: nextSavedWorkflows,
          };
        });
      } catch (error) {
        console.warn("[run-history] failed to persist workflow:", error);
      }
    }

    if (persistedWorkflowId) {
      try {
        const run = await createWorkflowRunApi({
          workflowId: persistedWorkflowId,
          inputText: userInput,
        });

        currentRunId = run.id;
      } catch (error) {
        console.warn("[run-history] failed to create workflow run:", error);
      }
    }

    if (persistedWorkflowId) {
      try {
        const memory = await listMemoryApi({
          workflowId: persistedWorkflowId,
          enabledOnly: false,
          limit: 50,
        });

        set({ memory });
      } catch (error) {
        console.warn("[memory] failed to load workflow memory:", error);
      }
    }

    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    //incoming获取上游节点 adjacency获取下游节点
    const { incomingEdges, outgoingEdges } = buildExecutionGraph(nodes, edges);

    const nodeOutputs: Record<string, unknown> = {};
    const nodeInputs: Record<string, unknown> = {};
    //记录节点实际完成顺序
    const executedOrder: string[] = [];
    const logs: ExecutionLogItem[] = [];
    //记录每个节点的状态
    const statusMap: Record<string, NodeExecutionStatus> =
      createInitialNodeStatusMap(nodes);

    //condition
    const activeEdgeIds = new Set<string>();
    const skippedNodeIds = new Set<string>();
    const resolvedIncomingCount = new Map<string, number>();
    const activeIncomingCount = new Map<string, number>();

    for (const node of nodes) {
      resolvedIncomingCount.set(node.id, 0);
      activeIncomingCount.set(node.id, 0);
    }

    const readyQueue: string[] = [];

    //只要没有任何入边的节点一开始可以执行 通常就是input节点
    for (const nodeId of order) {
      const totalIncoming = incomingEdges.get(nodeId)?.length ?? 0;

      if (totalIncoming === 0) {
        readyQueue.push(nodeId);
      }
    }

    //保证每个节点执行一次
    const runningNodeIds = new Set<string>();
    const completedNodeIds = new Set<string>();
    const scheduledNodeIds = new Set<string>();

    let failed = false;
    let failureMessage: string | null = null;
    let finalized = false;

    //统一日志和状态同步
    const pushLogAndSync = (
      node: WorkflowNode,
      status: "running" | "success" | "error" | "skipped" | "waiting",
      message: string,
    ) => {
      logs.push(createLog(node, status, message));

      set({
        outputs: { ...nodeOutputs },
        nodeInputs: { ...nodeInputs },
        nodeStatusMap: { ...statusMap },
        executionLogs: [...logs],
        executionOrder: [...executedOrder],
      });
    };

    const persistNodeRun = (params: {
      node: WorkflowNode;
      status: "success" | "error" | "skipped";
      input: unknown;
      output: unknown;
      error?: string;
      durationMs: number;
      warning: string;
    }) => {
      if (!currentRunId) return;

      createNodeRunApi(currentRunId, {
        nodeId: params.node.id,
        nodeType: params.node.type,
        nodeTitle: params.node.data.title,
        status: params.status,
        input: params.input,
        output: params.output,
        error: params.error,
        durationMs: params.durationMs,
      }).catch((error) => {
        console.warn(params.warning, error);
      });
    };

    const finalizeFailureIfIdle = (resolve: () => void) => {
      window.clearTimeout(workflowTimeoutId);

      if (activeWorkflowAbortController === workflowAbortController) {
        activeWorkflowAbortController = null;
      }
      if (!failed) return;
      if (finalized) return;
      //如果当前还有节点执行，先不要马上收，否则会出现状态混乱
      if (runningNodeIds.size > 0) return;

      finalized = true;

      set({
        isRunning: false,
        isStopping: false,
        executionError: failureMessage || "工作流执行失败。",
        outputs: { ...nodeOutputs },
        nodeInputs: { ...nodeInputs },
        nodeStatusMap: { ...statusMap },
        executionLogs: [...logs],
        executionOrder: [...executedOrder],
      });

      if (currentRunId) {
        const cancelled = isUserCancelledWorkflow(
          failureMessage,
          workflowAbortController.signal,
        );

        completeWorkflowRunApi(currentRunId, {
          status: cancelled ? "cancelled" : "error",
          finalText: "",
          error: cancelled
            ? "Workflow cancelled by user."
            : failureMessage || "Workflow execution failed.",
          durationMs: Date.now() - workflowStartedAt,
        }).catch((error) => {
          console.warn(
            cancelled
              ? "[run-history] failed to complete cancelled workflow run:"
              : "[run-history] failed to complete failed workflow run:",
            error,
          );
        });
      }

      resolve();
    };

    const finalizeSuccess = (resolve: () => void) => {
      window.clearTimeout(workflowTimeoutId);

      if (activeWorkflowAbortController === workflowAbortController) {
        activeWorkflowAbortController = null;
      }
      if (finalized) return;

      finalized = true;
      const finalText = getFinalOutputText({
        nodes,
        nodeOutputs,
      });

      if (memoryEnabled && persistedWorkflowId) {
        try {
          const candidates = createCandidateMemoryItems({
            workflowId: persistedWorkflowId,
            userInput: getWorkflowInputText({
              userInput,
              nodes,
              nodeOutputs,
            }),
            finalText,
            existingMemory: get().memory,
            existingCandidates: get().candidateMemoryItems,
          });

          if (candidates.length > 0) {
            set((state) => ({
              candidateMemoryItems: [
                ...state.candidateMemoryItems,
                ...candidates,
              ],
            }));
          }
        } catch (error) {
          console.warn("[memory] failed to create candidate memory:", error);
        }
      }

      set({
        isRunning: false,
        isStopping: false,
        outputs: { ...nodeOutputs },
        nodeInputs: { ...nodeInputs },
        nodeStatusMap: { ...statusMap },
        executionLogs: [...logs],
        executionOrder: [...executedOrder],
        executionError: null,
      });

      if (currentRunId) {
        completeWorkflowRunApi(currentRunId, {
          status: "success",
          finalText,
          durationMs: Date.now() - workflowStartedAt,
        }).catch((error) => {
          console.warn(
            "[run-history] failed to complete workflow run:",
            error,
          );
        });
      }

      resolve();
    };

    await new Promise<void>((resolve) => {
      const markNodeFailed = (node: WorkflowNode, message: string) => {
        failed = true;
        failureMessage = message;

        statusMap[node.id] = "error";

        pushLogAndSync(node, "error", message);
      };

      //构造当前节点的input
      function getActiveUpstreamNodeIds(nodeId: string) {
        return (incomingEdges.get(nodeId) || [])
          .filter((edge) => activeEdgeIds.has(getEdgeRuntimeId(edge)))
          .map((edge) => edge.source);
      }

      const requestHumanApproval = (params: {
        nodeId: string;
        nodeTitle: string;
        title: string;
        description: string;
        input: unknown;
        signal?: AbortSignal;
      }) => {
        return new Promise<{ approved: boolean; reason?: string }>(
          (resolveDecision, rejectDecision) => {
            const actionId = createRuntimeId("human-action");

            const node = nodeMap.get(params.nodeId);

            if (node) {
              statusMap[params.nodeId] = "waiting";

              pushLogAndSync(
                node,
                "waiting",
                `节点 ${node.data.title} 等待人工确认`,
              );
            }

            const cleanup = () => {
              params.signal?.removeEventListener("abort", onAbort);
            };

            const onAbort = () => {
              cleanup();

              humanApprovalResolvers.delete(actionId);

              set((state) => ({
                pendingHumanActions: state.pendingHumanActions.filter(
                  (action) => action.id !== actionId,
                ),
              }));

              rejectDecision(new Error(getAbortReasonMessage(params.signal)));
            };

            if (params.signal?.aborted) {
              onAbort();
              return;
            }

            params.signal?.addEventListener("abort", onAbort, { once: true });

            humanApprovalResolvers.set(actionId, {
              resolve: resolveDecision,
              reject: rejectDecision,
              cleanup,
            });

            set((state) => ({
              pendingHumanActions: [
                ...state.pendingHumanActions,
                {
                  id: actionId,
                  nodeId: params.nodeId,
                  nodeTitle: params.nodeTitle,
                  title: params.title,
                  description: params.description,
                  input: params.input,
                  createdAt: Date.now(),
                },
              ],
            }));
          },
        );
      };

      //给当前节点创建子取消控制器
      const executeNode = async (nodeId: string) => {
        const node = nodeMap.get(nodeId);

        if (!node) {
          failed = true;
          failureMessage = `执行失败：未找到节点 ${nodeId}`;
          finalizeFailureIfIdle(resolve);
          return;
        }

        // 跳过分支上的节点不应再执行；正常节点继续进入 runtime。
        if (skippedNodeIds.has(nodeId)) {
          return;
        }

        const runtime = nodeRegistry[node.type];

        if (!runtime) {
          markNodeFailed(
            node,
            `执行失败：节点类型 ${node.type} 未注册 runtime`,
          );
          finalizeFailureIfIdle(resolve);
          return;
        }

        runningNodeIds.add(node.id);

        const upstreamNodeIds = getActiveUpstreamNodeIds(node.id);

        const input = buildNodeRuntimeInput({
          upstreamNodeIds,
          nodeOutputs,
          nodeMap,
        });

        nodeInputs[node.id] = input;
        statusMap[node.id] = "running";

        pushLogAndSync(node, "running", `节点 ${node.data.title} 开始执行`);

        const currentNodeTimeoutMs =
          node.type === "human"
            ? node.data.approvalTimeoutMs || 300000
            : nodeTimeoutMs;
        const nodeAbort = createLinkAbortController({
          parentSignal: workflowAbortController.signal,
          timeoutMs: currentNodeTimeoutMs,
          timeoutMessage: `节点 ${node.data.title} 执行超时，已超过 ${currentNodeTimeoutMs}ms。`,
        });
        const startedAt = performance.now();

        try {
          //执行节点，让execute这个普通异步任务具备abortcontroller的取消功能
          const result = await runWithAbortSignal(
            () =>
              runtime.execute(node as never, input, {
                userInput,
                memory: memoryEnabled
                  ? get()
                      .memory.filter((item) => item.enabled)
                      .slice(0, maxMemoryItems || 5)
                  : [],
                nodeOutputs,
                currentNodeId: node.id,
                //注意这里要把signal传下去，才能在runtime内部的fetch等操作中使用这个signal实现取消功能
                signal: nodeAbort.signal,

                requestHumanApproval: (params) =>
                  requestHumanApproval({
                    ...params,
                    signal: nodeAbort.signal,
                  }),

                emitStreamChunk: (chunk) => {
                  //双重判断，避免取消后仍然更新状态
                  if (
                    workflowAbortController.signal.aborted ||
                    nodeAbort.signal.aborted
                  ) {
                    return;
                  }

                  set((state) => {
                    const previous = state.streamingOutputs[chunk.nodeId] || "";
                    const nextText =
                      chunk.fullText !== undefined
                        ? chunk.fullText
                        : previous + (chunk.textDelta || "");

                    return {
                      streamingOutputs: {
                        ...state.streamingOutputs,
                        [chunk.nodeId]: nextText,
                      },
                    };
                  });
                },
              }),
            nodeAbort.signal,
          );

          //计算节点执行时间
          const durationMs = Math.round(performance.now() - startedAt);

          if (!result.success) {
            const errorMessage =
              result.error || `节点 ${node.data.title} 执行失败。`;

            persistNodeRun({
              node,
              status: "error",
              input,
              output: null,
              error: errorMessage,
              durationMs,
              warning: "[run-history] failed to create error node run:",
            });

            markNodeFailed(node, errorMessage);
            return;
          }

          nodeOutputs[node.id] = result.output;

          completedNodeIds.add(node.id);
          executedOrder.push(node.id);
          statusMap[node.id] = "success";

          let successMessage = `节点 ${node.data.title} 执行成功`;

          if (
            result.output &&
            typeof result.output === "object" &&
            typeof (result.output as any).meta?.model === "string"
          ) {
            successMessage = `LLM 调用成功，模型：${
              (result.output as any).meta.model
            }`;
          }

          successMessage += `，耗时 ${durationMs}ms`;

          pushLogAndSync(node, "success", successMessage);

          persistNodeRun({
            node,
            status: "success",
            input,
            output: result.output,
            durationMs,
            warning: "[run-history] failed to create node run:",
          });

          if (failed) {
            return;
          }
          resolveOutgoingEdges(node.id, true);

          //这个逻辑无脑激活true和false两条分支！！要改
          //找到当前节点的所有下游节点 的pendindeps减一，变为零则放入readyqueue
          // const nextNodeIds = adjacency.get(node.id) || [];

          // for (const nextNodeId of nextNodeIds) {
          //   const nextPending = (pendingDeps.get(nextNodeId) ?? 0) - 1;
          //   pendingDeps.set(nextNodeId, nextPending);

          //   if (
          //     nextPending === 0 &&
          //     !scheduledNodeIds.has(nextNodeId) &&
          //     !completedNodeIds.has(nextNodeId)
          //   ) {
          //     readyQueue.push(nextNodeId);
          //   }
          // }
        } catch (error: any) {
          const message = isAbortError(error)
            ? getAbortReasonMessage(nodeAbort.signal) ||
              getAbortReasonMessage(workflowAbortController.signal) ||
              "请求已取消。"
            : error?.message || `节点 ${node.data.title} 执行异常。`;
          const durationMs = Math.round(performance.now() - startedAt);

          persistNodeRun({
            node,
            status: "error",
            input,
            output: null,
            error: message,
            durationMs,
            warning: "[run-history] failed to create error node run:",
          });

          markNodeFailed(node, message);
        } finally {
          //无论成功失败都清理当前节点的取消控制器，避免内存泄漏
          nodeAbort.clearup();
          runningNodeIds.delete(node.id);

          schedule();
        }
      };

      //真正的调度器
      const schedule = () => {
        if (finalized) return;

        if (failed) {
          finalizeFailureIfIdle(resolve);
          return;
        }

        while (
          readyQueue.length > 0 &&
          runningNodeIds.size < MAX_PARALLEL_NODES
        ) {
          const nodeId = readyQueue.shift()!;

          if (
            scheduledNodeIds.has(nodeId) ||
            completedNodeIds.has(nodeId) ||
            runningNodeIds.has(nodeId)
          ) {
            continue;
          }

          scheduledNodeIds.add(nodeId);
          //这里不是await而是 启动这个异步任务但是不在这里等待完成
          void executeNode(nodeId);
        }

        if (completedNodeIds.size === nodes.length) {
          finalizeSuccess(resolve);
          return;
        }

        if (runningNodeIds.size === 0 && readyQueue.length === 0) {
          failed = true;
          failureMessage =
            "工作流调度异常：存在未完成节点，但没有可执行节点。请检查连接关系。";
          finalizeFailureIfIdle(resolve);
        }
      };

      const markNodeSkipped = (nodeId: string, reason: string) => {
        if (
          skippedNodeIds.has(nodeId) ||
          completedNodeIds.has(nodeId) ||
          runningNodeIds.has(nodeId)
        ) {
          return;
        }

        const node = nodeMap.get(nodeId);

        if (!node) return;

        skippedNodeIds.add(nodeId);
        completedNodeIds.add(nodeId);
        statusMap[nodeId] = "skipped";

        persistNodeRun({
          node,
          status: "skipped",
          input: nodeInputs[node.id],
          output: null,
          error: reason,
          durationMs: 0,
          warning: "[run-history] failed to create skipped node run:",
        });

        pushLogAndSync(
          node,
          "skipped",
          `节点 ${node.data.title} 已跳过：${reason}`,
        );

        resolveOutgoingEdges(nodeId, false);
      };

      const tryScheduleOrSkipTarget = (targetNodeId: string) => {
        const totalIncoming = incomingEdges.get(targetNodeId)?.length ?? 0;
        const resolvedCount = resolvedIncomingCount.get(targetNodeId) ?? 0;
        const activeCount = activeIncomingCount.get(targetNodeId) ?? 0;

        if (resolvedCount < totalIncoming) {
          return;
        }

        if (activeCount === 0 && totalIncoming > 0) {
          markNodeSkipped(targetNodeId, "没有命中的上游分支");
          return;
        }

        if (
          !scheduledNodeIds.has(targetNodeId) &&
          !completedNodeIds.has(targetNodeId) &&
          !runningNodeIds.has(targetNodeId)
        ) {
          readyQueue.push(targetNodeId);
        }
      };

      function resolveOutgoingEdges(
        sourceNodeId: string,
        sourceExecuted: boolean,
      ) {
        const sourceNode = nodeMap.get(sourceNodeId);
        const sourceOutput = nodeOutputs[sourceNodeId];
        const edgesFromSource = outgoingEdges.get(sourceNodeId) || [];

        for (const edge of edgesFromSource) {
          const edgeId = getEdgeRuntimeId(edge);

          const active =
            sourceExecuted && sourceNode
              ? isEdgeActiveAfterSourceExecution({
                  edge,
                  sourceNode,
                  sourceOutput,
                })
              : false;

          resolvedIncomingCount.set(
            edge.target,
            (resolvedIncomingCount.get(edge.target) ?? 0) + 1,
          );

          if (active) {
            activeEdgeIds.add(edgeId);

            activeIncomingCount.set(
              edge.target,
              (activeIncomingCount.get(edge.target) ?? 0) + 1,
            );
          }

          tryScheduleOrSkipTarget(edge.target);
        }
      }

      schedule();
    });
  },

  //memory的增删查
  saveWorkflow: async (name) => {
    const trimmedName = name.trim();
    const { nodes, edges } = get();
    const now = Date.now();
    const workflowName =
      trimmedName || `未命名工作流 ${new Date(now).toLocaleString()}`;

    let snapshot = {
      id: createRuntimeId("workflow"),
      name: workflowName,
      nodes,
      edges,
      createdAt: now,
      updatedAt: now,
    };
    let currentWorkflowId: string | null = null;

    try {
      const workflow = await createWorkflowApi({
        name: workflowName,
        nodes,
        edges,
      });

      snapshot = {
        id: workflow.id,
        name: workflow.name,
        nodes: workflow.nodes,
        edges: workflow.edges,
        createdAt: Date.parse(workflow.createdAt) || now,
        updatedAt: Date.parse(workflow.updatedAt) || now,
      };
      currentWorkflowId = workflow.id;
    } catch (error) {
      console.warn("[workflow] failed to save workflow to backend:", error);
    }

    set((state) => {
      const nextSavedWorkflows = [snapshot, ...state.savedWorkflows];

      writeJsonToStorage(SAVED_WORKFLOWS_STORAGE_KEY, nextSavedWorkflows);

      return {
        savedWorkflows: nextSavedWorkflows,
        currentWorkflowId,
        memory: [],
        candidateMemoryItems: [],
      };
    });
  },

  loadWorkflow: (workflowId) => {
    set((state) => {
      const snapshot = state.savedWorkflows.find(
        (item) => item.id === workflowId,
      );

      if (!snapshot) {
        return {};
      }

      return {
        nodes: snapshot.nodes,
        edges: snapshot.edges,
        currentWorkflowId: isUuid(snapshot.id) ? snapshot.id : null,
        selectedNodeId: null,
        validationResult: null,
        runtimeOutput: null,
        runtimeError: null,
        outputs: {},
        nodeInputs: {},
        nodeStatusMap: createInitialNodeStatusMap(snapshot.nodes),
        executionLogs: [],
        executionOrder: [],
        isRunning: false,
        executionError: null,
        memory: [],
        candidateMemoryItems: [],
      };
    });
  },

  deleteSavedWorkflow: (workflowId) => {
    set((state) => {
      const nextSavedWorkflows = state.savedWorkflows.filter(
        (item) => item.id !== workflowId,
      );

      writeJsonToStorage(SAVED_WORKFLOWS_STORAGE_KEY, nextSavedWorkflows);

      return {
        savedWorkflows: nextSavedWorkflows,
        currentWorkflowId:
          state.currentWorkflowId === workflowId ? null : state.currentWorkflowId,
        memory: state.currentWorkflowId === workflowId ? [] : state.memory,
        candidateMemoryItems:
          state.currentWorkflowId === workflowId
            ? []
            : state.candidateMemoryItems,
      };
    });
  },

  loadMemory: async () => {
    const { currentWorkflowId } = get();

    if (!currentWorkflowId) {
      set({ memory: [] });
      return;
    }

    const memory = await listMemoryApi({
      workflowId: currentWorkflowId,
      enabledOnly: false,
      limit: 50,
    });

    set({ memory });
  },

  addMemoryItem: (item) =>
    get().currentWorkflowId
      ? createMemoryApi({
          workflowId: get().currentWorkflowId!,
          role: item.role,
          content: item.content,
          source: item.source || "manual",
          enabled: item.enabled ?? true,
          importance: item.importance ?? 1,
          tags: item.tags || [],
        }).then((memoryItem) => {
          set((state) => ({
            memory: [memoryItem, ...state.memory],
          }));
        })
      : Promise.reject(new Error("请先保存 workflow，再添加 memory。")),

  deleteMemoryItem: async (id) => {
    await deleteMemoryApi(id);

    set((state) => ({
      memory: state.memory.filter((item) => item.id !== id),
    }));
  },

  toggleMemoryItem: async (id, enabled) => {
    const memoryItem = await updateMemoryApi(id, { enabled });

    set((state) => ({
      memory: state.memory.map((item) =>
        item.id === id ? memoryItem : item,
      ),
    }));
  },

  clearMemory: async () => {
    const { currentWorkflowId } = get();

    if (!currentWorkflowId) {
      return;
    }

    await clearWorkflowMemoryApi(currentWorkflowId);

    set({
      memory: [],
    });
  },

  setCandidateMemoryItems: (items) =>
    set({
      candidateMemoryItems: items,
    }),

  confirmCandidateMemory: async (candidateId) => {
    const { candidateMemoryItems, currentWorkflowId } = get();
    const candidate = candidateMemoryItems.find(
      (item) => item.id === candidateId,
    );

    if (!candidate) {
      return;
    }

    if (!currentWorkflowId) {
      throw new Error("请先保存 workflow，再加入 memory。");
    }

    const importance = Math.max(1, Math.min(5, candidate.score));
    const tags = Array.from(
      new Set(["candidate", candidate.category, ...candidate.tags]),
    );

    if (candidate.action === "create") {
      const memoryItem = await createMemoryApi({
        workflowId: currentWorkflowId,
        role: candidate.role,
        content: candidate.content,
        source: "candidate",
        enabled: true,
        importance,
        tags,
      });

      set((state) => ({
        memory: [memoryItem, ...state.memory],
        candidateMemoryItems: state.candidateMemoryItems.filter(
          (item) => item.id !== candidateId,
        ),
      }));
      return;
    }

    if (!candidate.targetMemoryId) {
      throw new Error("候选记忆缺少目标 Memory。");
    }

    const memoryItem = await updateMemoryApi(candidate.targetMemoryId, {
      content:
        candidate.action === "update" ? candidate.content : undefined,
      enabled: candidate.action === "disable" ? false : true,
      importance,
      tags,
    });

    set((state) => ({
      memory: state.memory.map((item) =>
        item.id === memoryItem.id ? memoryItem : item,
      ),
      candidateMemoryItems: state.candidateMemoryItems.filter(
        (item) => item.id !== candidateId,
      ),
    }));
  },

  ignoreCandidateMemory: (candidateId) =>
    set((state) => ({
      candidateMemoryItems: state.candidateMemoryItems.filter(
        (item) => item.id !== candidateId,
      ),
    })),

  clearCandidateMemory: () =>
    set({
      candidateMemoryItems: [],
    }),

  setMemoryEnabled: (enabled) =>
    set({
      memoryEnabled: enabled,
    }),

  setMaxMemoryItems: (count) =>
    set(() => {
      const safeCount = Math.max(1, Math.min(50, Math.floor(count || 10)));

      return {
        maxMemoryItems: safeCount,
      };
    }),
  addToolNodeFromCall: ({ toolName, args, position }) =>
    set((state) => {
      const id = `tool-${Date.now()}`;
      const finalPosition = position ?? getNodePosition(state.nodes.length);

      const toolNode: WorkflowNode = {
        id,
        type: "tool",
        position: finalPosition,
        data: {
          title: `Tool: ${toolName}`,
          description: "由 Agent Tool Call 建议添加",
          toolName,
          argsTemplate: createArgsTemplateFromToolCallArgs(args),
        },
      } as WorkflowNode;

      return {
        nodes: [...state.nodes, toolNode],
        selectedNodeId: id,
      };
    }),
  stopWorkflow: () => {
    if (activeWorkflowAbortController) {
      activeWorkflowAbortController.abort("用户已停止工作流。");
    }

    set({
      isStopping: true,
    });
  },

  setExecutionTimeouts: ({ workflowTimeoutMs, nodeTimeoutMs }) => {
    set((state) => {
      const nextWorkflowTimeoutMs =
        typeof workflowTimeoutMs === "number" &&
        Number.isFinite(workflowTimeoutMs) &&
        workflowTimeoutMs >= 1000
          ? workflowTimeoutMs
          : state.workflowTimeoutMs;

      const nextNodeTimeoutMs =
        typeof nodeTimeoutMs === "number" &&
        Number.isFinite(nodeTimeoutMs) &&
        nodeTimeoutMs >= 1000
          ? nodeTimeoutMs
          : state.nodeTimeoutMs;

      return {
        workflowTimeoutMs: nextWorkflowTimeoutMs,
        nodeTimeoutMs: nextNodeTimeoutMs,
      };
    });
  },

  //human
  approveHumanAction: (actionId) => {
    const resolver = humanApprovalResolvers.get(actionId);

    if (!resolver) return;

    resolver.cleanup?.();
    resolver.resolve({
      approved: true,
    });

    humanApprovalResolvers.delete(actionId);

    set((state) => ({
      pendingHumanActions: state.pendingHumanActions.filter(
        (action) => action.id !== actionId,
      ),
    }));
  },

  rejectHumanAction: (actionId, reason) => {
    const resolver = humanApprovalResolvers.get(actionId);

    if (!resolver) return;

    resolver.cleanup?.();
    resolver.resolve({
      approved: false,
      reason,
    });

    humanApprovalResolvers.delete(actionId);

    set((state) => ({
      pendingHumanActions: state.pendingHumanActions.filter(
        (action) => action.id !== actionId,
      ),
    }));
  },
}));

export const onNodesChangeHandler = (changes: NodeChange<WorkflowNode>[]) => {
  useWorkflowStore.setState((state) => ({
    nodes: applyNodeChanges(changes, state.nodes),
  }));
};

export const onEdgesChangeHandler = (changes: EdgeChange<WorkflowEdge>[]) => {
  useWorkflowStore.setState((state) => ({
    edges: applyEdgeChanges(changes, state.edges),
  }));
};

export const onConnectHandler = (connection: Connection) => {
  useWorkflowStore.setState((state) => ({
    edges: addEdge(
      {
        ...connection,
        animated: true,
      },
      state.edges,
    ),
  }));
};
