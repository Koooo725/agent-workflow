import { type Edge, type Node } from "@xyflow/react";

export type WorkflowNodeType =
  | "input"
  | "llm"
  | "tool"
  | "condition"
  | "human"
  | "output";

export interface BaseNodeData {
  title: string;
  description?: string;
}

//扩展LLM类型
export type LLMExecutionMode = "chat" | "structured_data" | "agent";

export type ExtractFieldType =
  | "string"
  | "number"
  | "boolean"
  | "object"
  | "array";

export interface ExtractField {
  id: string;
  name: string;
  type: ExtractFieldType;
  description: string;
  required: boolean;
  defaultValue?: string;
}

export interface InputNodeData extends BaseNodeData {
  defaultText: string;
}

export type DeepSeekModel = "deepseek-v4-flash" | "deepseek-v4-pro";

export type DeepSeekReasoningEffort = "high" | "max";

export interface LLMNodeData extends BaseNodeData {
  systemPrompt: string;
  userPrompt: string;
  temperature: number;

  model: DeepSeekModel;
  thinkingEnabled: boolean;
  reasoningEffort: DeepSeekReasoningEffort;
  maxTokens: number;

  //新增LLM三种模式
  executionMode: LLMExecutionMode;

  streamingEnabled: boolean;

  responseFormat: LLMResponseFormat;
  //告诉LLM data的结构
  dataSchema: string;
  targetToolName?: string;
  extractFields?: ExtractField[];

  //tool调用能力
  toolCallingEnabled: boolean;

  //agent
  agentMaxSteps: number;

  //memory
  memoryEnabled?: boolean;
}

//两种数据类型
export type LLMResponseFormat = "text" | "json_object";

export interface ToolNodeData extends BaseNodeData {
  toolName: string;
  argsTemplate: string;
  argsMode?: "auto" | "template";
}

export interface HumanNodeData extends BaseNodeData {
  approvalTitle: string;
  approvalDescription: string;
  approvalTimeoutMs: number;
}

export interface OutputNodeData extends BaseNodeData {}

export type RFData<T extends object> = T & Record<string, unknown>;

export type InputWorkflowNode = Node<RFData<InputNodeData>, "input">;
export type LLMWorkflowNode = Node<RFData<LLMNodeData>, "llm">;
export type ToolWorkflowNode = Node<RFData<ToolNodeData>, "tool">;
export type OutputWorkflowNode = Node<RFData<OutputNodeData>, "output">;
export type ConditionWorkflowNode = Node<
  RFData<ConditionNodeData>,
  "condition"
>;
export type HumanWorkflowNode = Node<RFData<HumanNodeData>, "human">;

export type WorkflowNodeData =
  | InputNodeData
  | LLMNodeData
  | ToolNodeData
  | OutputNodeData
  | ConditionNodeData
  | HumanNodeData;

export type WorkflowNode =
  | InputWorkflowNode
  | LLMWorkflowNode
  | ToolWorkflowNode
  | OutputWorkflowNode
  | HumanWorkflowNode
  | ConditionWorkflowNode;

export type WorkflowEdge = Edge;

export interface WorkflowValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

//memory功能
export interface WorkflowSnapshot {
  id: string;
  name: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: number;
  updatedAt: number;
}

export type MemoryRole = "user" | "assistant" | "system";

export interface MemoryItem {
  id: string;
  workflowId: string;
  role: MemoryRole;
  content: string;
  source: string;
  enabled: boolean;
  importance: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CandidateMemoryItem {
  id: string;
  workflowId: string;
  role: "user" | "assistant" | "system";
  content: string;
  source: "candidate";
  action: "create" | "update" | "disable";
  category:
    | "style_preference"
    | "personal_preference"
    | "scenario_preference"
    | "constraint"
    | "default_rule";
  targetMemoryId?: string;
  tags: string[];
  reason: string;
  score: number;
  createdAt: number;
}

//human
export interface PendingHumanAction {
  id: string;
  nodeId: string;
  nodeTitle: string;
  title: string;
  description: string;
  input: unknown;
  createdAt: number;
}

export interface HumanApprovalDecision {
  approved: boolean;
  reasson?: string;
}

export interface WorkflowState {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  selectedNodeId: string | null;

  validationResult: WorkflowValidationResult | null;
  runtimeOutput: unknown | null;
  runtimeError: string | null;

  outputs: Record<string, unknown>; //每个节点的输出
  nodeInputs: Record<string, unknown>;
  nodeStatusMap: Record<string, NodeExecutionStatus>;
  executionLogs: ExecutionLogItem[];

  executionOrder: string[]; //执行顺序
  isRunning: boolean; //执行状态
  executionError: string | null; //执行错误

  currentWorkflowId: string | null;
  savedWorkflows: WorkflowSnapshot[];

  memory: MemoryItem[];
  candidateMemoryItems: CandidateMemoryItem[];
  memoryEnabled: boolean;
  maxMemoryItems: number;

  //abort逻辑
  isStopping: boolean;
  workflowTimeoutMs: number;
  nodeTimeoutMs: number;

  //human
  pendingHumanActions: PendingHumanAction[];

  stopWorkflow: () => void;
  setExecutionTimeouts: (Params: {
    workflowTimeoutMs: number;
    nodeTimeoutMs: number;
  }) => void;

  //memory功能
  saveWorkflow: (name: string) => Promise<void>;
  loadWorkflow: (workflowId: string) => void;
  deleteSavedWorkflow: (workflowId: string) => void;

  loadMemory: () => Promise<void>;
  addMemoryItem: (item: {
    role: MemoryRole;
    content: string;
    source?: string;
    enabled?: boolean;
    importance?: number;
    tags?: string[];
  }) => Promise<void>;
  deleteMemoryItem: (id: string) => Promise<void>;
  toggleMemoryItem: (id: string, enabled: boolean) => Promise<void>;
  clearMemory: () => Promise<void>;
  setCandidateMemoryItems: (items: CandidateMemoryItem[]) => void;
  confirmCandidateMemory: (candidateId: string) => Promise<void>;
  ignoreCandidateMemory: (candidateId: string) => void;
  clearCandidateMemory: () => void;
  setMemoryEnabled: (enabled: boolean) => void;
  setMaxMemoryItems: (count: number) => void;

  //流式输出
  streamingOutputs: Record<string, string>;

  setNodes: (nodes: WorkflowNode[]) => void;
  setEdges: (edges: WorkflowEdge[]) => void;
  setSelectedNodeId: (nodeId: string | null) => void;

  addNode: (
    type: WorkflowNodeType,
    position?: { x: number; y: number },
  ) => void;
  updateNodeData: (nodeId: string, data: Partial<WorkflowNodeData>) => void;
  resetWorkflow: () => void;

  //验证工作流是否有效
  validateWorkflow: () => WorkflowValidationResult;
  clearValidationResult: () => void;

  //运行单个节点
  runSingleNode: (nodeId: string, input?: unknown) => Promise<void>;
  clearRuntimeResult: () => void;

  //调试和日志
  runWorkflow: (userInput?: string) => Promise<void>;
  clearExecutionResult: () => void;

  //删除节点
  deleteNodeById: (nodeId: string) => void;

  //agent添加节点
  addToolNodeFromCall: (params: {
    toolName: string;
    args?: Record<string, unknown>;
    position?: { x: number; y: number };
  }) => void;

  //human
  approveHumanAction: (actionId: string) => void;
  rejectHumanAction: (actionId: string, reason?: string) => void;
}

//调试和日志
export type NodeExecutionStatus =
  | "idle"
  | "running"
  | "success"
  | "error"
  | "skipped"
  | "waiting";

export interface ExecutionLogItem {
  id: string;
  nodeId: string;
  nodeTitle: string;
  nodeType: WorkflowNodeType;
  status: "running" | "success" | "error" | "skipped" | "waiting";
  message: string;
  timestamp: number;
}

//if/else分支
export type ConditionOperator =
  | "exists"
  | "not_exists"
  | "equals"
  | "not_equals"
  | "contains"
  | "not_contains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "in"
  | "not_in"
  | "truthy"
  | "falsy"
  | "regex";

export type ConditionCombinator = "all" | "any";

export interface ConditionRule {
  id: string;
  sourceNodeId?: string;
  path: string;
  operator: ConditionOperator;
  value?: string;
}

export interface ConditionNodeData extends BaseNodeData {
  combinator: ConditionCombinator;
  rules: ConditionRule[];
}
