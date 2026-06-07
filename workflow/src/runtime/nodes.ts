import {
  createNodeOutput,
  getDisplayText,
  getLLMInputText,
  isNodeOutputEnvelope,
  getNodeData,
  isMultiInputEnvelope,
} from "./output";
import type {
  ExtractField,
  InputWorkflowNode,
  LLMWorkflowNode,
  OutputWorkflowNode,
  ToolWorkflowNode,
  HumanWorkflowNode,
} from "../types/workflow";
import { executeTool } from "../api/tools";
import { validateStructuredExtractionData } from "../utils/structuredData";

import type { NodeRuntime } from "../types/runtime";
import { callLLM, callLLMStream, callAgentLLM } from "../api/llm";

import type { ConditionRule, ConditionWorkflowNode } from "../types/workflow";

// //将memory数组转化成一段文本
// function buildMemoryText(memory: { role: string; content: string }[] = []) {
//   if (!memory.length) {
//     return "";
//   }

//   return memory.map((item) => `${item.role}: ${item.content}`).join("\n");
// }
//将memory注入到systemprompt中
function formatMemoryForPrompt(memory: unknown[]) {
  return memory
    .map((item) => {
      if (!item || typeof item !== "object") return "";

      const value = item as any;
      const role = value.role || "user";
      const content = String(value.content || "").trim();

      if (!content) return "";

      return `${role}: ${content}`;
    })
    .filter(Boolean)
    .join("\n");
}

function injectMemoryToSystemPrompt(systemPrompt: string, memory: unknown[]) {
  const memoryText = formatMemoryForPrompt(memory);

  if (!memoryText) {
    return systemPrompt;
  }

  return [
    systemPrompt,
    "",
    "以下是该 workflow 的历史记忆。请只在相关时参考，不要机械复述，也不要用历史记忆覆盖当前用户输入：",
    memoryText,
  ].join("\n");
}

export const inputNodeRuntime: NodeRuntime<InputWorkflowNode> = {
  type: "input",
  execute: async (node, _input, context) => {
    const finalInput =
      typeof context.userInput === "string" && context.userInput.trim()
        ? context.userInput
        : node.data.defaultText;

    return {
      success: true,
      output: createNodeOutput({
        text: finalInput,
        data: finalInput,
        meta: {
          sourceNodeId: node.id,
          sourceNodeType: node.type,
        },
      }),
    };
  },
};

//安全的解析JSON字符串 如果参数不是合法的JSON返回null 而不是报错
function safeParseJson(rawText: string): unknown {
  try {
    return JSON.parse(rawText);
  } catch {
    return null;
  }
}

//返回要求的JSON格式
function normalizeJsonLLMOutput(rawText: string): {
  text: string;
  data: unknown;
} {
  const parsed = safeParseJson(rawText);

  //如果不是对象就退回普通文本
  if (!parsed || typeof parsed !== "object") {
    return {
      text: rawText,
      data: null,
    };
  }

  const value = parsed as Record<string, unknown>;

  //筛选出给用户展示的文本
  const text =
    typeof value.text === "string"
      ? value.text
      : typeof value.output === "string"
        ? value.output
        : typeof value.message === "string"
          ? value.message
          : JSON.stringify(parsed, null, 2);

  //提取结构化data 如果JSON里面有data字符字段 把data传给下游节点 反之将整个JSON作为data返回
  const data = value.data !== undefined ? value.data : parsed;

  return {
    text,
    data,
  };
}

//处理普通文本输出的情况，不解析JSON 直接返回原始文本
function normalizeTextLLMOutput(rawText: string): {
  text: string;
  data: unknown;
} {
  const parsed = safeParseJson(rawText);

  if (parsed && typeof parsed === "object") {
    const value = parsed as Record<string, unknown>;

    if (typeof value.text === "string") {
      return {
        text: value.text,
        data: value.data ?? null,
      };
    }

    if (typeof value.output === "string") {
      return {
        text: value.output,
        data: value.data ?? null,
      };
    }

    if (typeof value.message === "string") {
      return {
        text: value.message,
        data: value.data ?? null,
      };
    }
  }

  return {
    text: rawText,
    data: null,
  };
}

function buildJsonModePrompt(params: {
  systemPrompt: string;
  userPrompt: string;
  dataSchema: string;
}) {
  const systemPrompt = [
    params.systemPrompt,
    "",
    "你必须只返回合法 json，不要返回 Markdown，不要返回代码块，不要返回解释性文字。",
    "返回的 json 必须包含两个顶层字段：",
    `1. "text": string，用于展示给用户。`,
    `2. "data": object，用于系统后续节点处理。`,
  ].join("\n");

  const userPrompt = [
    params.userPrompt,
    "",
    "请严格按照下面的 json 示例结构返回：",
    params.dataSchema,
  ].join("\n");

  return {
    systemPrompt,
    userPrompt,
  };
}

//根据LLM三种模式 返回不同的配置
void buildJsonModePrompt;

function buildStructuredDataPrompt(params: {
  systemPrompt: string;
  userPrompt: string;
  targetToolName?: string;
  extractFields?: ExtractField[];
}) {
  const fields = (params.extractFields || [])
    .map((field) => ({
      name: field.name.trim(),
      type: field.type,
      description: field.description,
      required: Boolean(field.required),
      defaultValue: field.defaultValue || "",
    }))
    .filter((field) => field.name);

  const systemPrompt = [
    params.systemPrompt,
    "",
    "You are extracting parameters from user input for a workflow.",
    "Return only valid JSON. Do not return Markdown, code fences, or explanatory text.",
    'The JSON must match this exact top-level shape: {"text": string, "data": {"success": boolean, "params": object, "missing": string[], "extra": object, "confidence": number}}.',
    "Put extracted tool arguments in data.params. Put required field names that cannot be extracted in data.missing. Put useful but unconfigured context in data.extra. Use confidence from 0 to 1.",
  ].join("\n");

  const userPrompt = [
    params.userPrompt,
    "",
    params.targetToolName
      ? `Target tool: ${params.targetToolName}`
      : "Target tool: manual extraction",
    "Extract these fields:",
    JSON.stringify(fields, null, 2),
    "",
    "If a field is required and unavailable, do not invent it. Add its name to data.missing.",
    "If a field has a defaultValue and the user did not provide a value, you may use that default in data.params.",
  ].join("\n");

  return {
    systemPrompt,
    userPrompt,
  };
}

function getLLMRuntimeModeConfig(node: LLMWorkflowNode) {
  const mode = node.data.executionMode || "chat";

  if (mode === "agent") {
    return {
      executionMode: "agent" as const,
      responseFormat: "text" as const,
      streamingEnabled: false,
      toolCallingEnabled: true,
    };
  }

  if (mode === "structured_data") {
    return {
      executionMode: "structured_data" as const,
      responseFormat: "json_object" as const,
      streamingEnabled: false,
      toolCallingEnabled: false,
    };
  }

  return {
    executionMode: "chat" as const,
    responseFormat: "text" as const,
    streamingEnabled: Boolean(node.data.streamingEnabled),
    toolCallingEnabled: false,
  };
}

//强制把agentMaxStep转换成数字 并且限制在1-10之间
function normalizeAgentMaxSteps(value: unknown): number {
  const n = Number(value);

  if (!Number.isFinite(n)) {
    return 5;
  }

  if (n < 1) {
    return 1;
  }

  if (n > 10) {
    return 10;
  }

  return Math.floor(n);
}

function shouldInjectMemoryForLLM(node: LLMWorkflowNode) {
  const mode = node.data.executionMode || "chat";

  // Structured Data 默认强制不注入 Memory
  if (mode === "structured_data") {
    return false;
  }

  // 旧节点没有 memoryEnabled 时，Chat / Agent 默认开启
  return node.data.memoryEnabled !== false;
}
export const llmNodeRuntime: NodeRuntime<LLMWorkflowNode> = {
  type: "llm",
  execute: async (node, input, context) => {
    try {
      const sourceText = getLLMInputText(input);

      //根据用户输入替换userPrompt中的{{input}}
      const baseUserPrompt = node.data.userPrompt.includes("{{input}}")
        ? node.data.userPrompt.replace(/\{\{input\}\}/g, sourceText)
        : `${node.data.userPrompt}\n\n${sourceText}`;

      //运行模式配置
      const modeConfig = getLLMRuntimeModeConfig(node);

      //根据运行模式构建不同的prompt
      //structured_data 模式会强制 responseFormat 为 json_object，
      //因此这里必须使用 modeConfig.responseFormat，不能只看节点上可能滞后的 responseFormat 字段。
      const prompt =
        modeConfig.responseFormat === "json_object"
          ? buildStructuredDataPrompt({
              systemPrompt: node.data.systemPrompt,
              userPrompt: baseUserPrompt,
              targetToolName: node.data.targetToolName,
              extractFields: node.data.extractFields,
            })
          : {
              systemPrompt: node.data.systemPrompt,
              userPrompt: baseUserPrompt,
            };

      const shouldUseMemory = shouldInjectMemoryForLLM(node);

      const finalSystemPrompt = shouldUseMemory
        ? injectMemoryToSystemPrompt(prompt.systemPrompt, context.memory || [])
        : prompt.systemPrompt;
      const params = {
        systemPrompt: finalSystemPrompt,
        userPrompt: prompt.userPrompt,
        temperature: node.data.temperature,
        model: node.data.model,
        thinkingEnabled: node.data.thinkingEnabled,
        reasoningEffort: node.data.reasoningEffort,
        maxTokens: node.data.maxTokens,
        responseFormat: modeConfig.responseFormat,
        agentMaxSteps: normalizeAgentMaxSteps(node.data.agentMaxSteps),
      };

      const result =
        modeConfig.executionMode === "agent"
          ? await callAgentLLM(
              {
                ...params,
                responseFormat: "text",
                thinkingEnabled: false,
              },
              {
                signal: context.signal,
              },
            )
          : modeConfig.streamingEnabled
            ? await callLLMStream(
                params,
                {
                  onToken: (token) => {
                    if (context.signal?.aborted) return;

                    context.emitStreamChunk?.({
                      nodeId: node.id,
                      textDelta: token,
                    });
                  },
                  onReasoningToken: (token) => {
                    if (context.signal?.aborted) return;

                    context.emitStreamChunk?.({
                      nodeId: node.id,
                      reasoningDelta: token,
                    });
                  },
                },
                {
                  signal: context.signal,
                },
              )
            : await callLLM(params, {
                signal: context.signal,
              });
      //规范化LLM输出 原始返回结果是text 根据当前的模式进行包装
      const normalized =
        modeConfig.responseFormat === "json_object"
          ? normalizeJsonLLMOutput(result.text)
          : normalizeTextLLMOutput(result.text);
      const structuredData =
        modeConfig.executionMode === "structured_data"
          ? validateStructuredExtractionData(
              normalized.data,
              node.data.extractFields || [],
            )
          : null;

      return {
        success: true,
        output: createNodeOutput({
          text: normalized.text,
          data:
            modeConfig.executionMode === "agent"
              ? {
                  toolCalls: result.toolCalls ?? [],
                  stopReason: result.stopReason ?? null,
                  result: normalized.data,
                }
              : modeConfig.executionMode === "structured_data"
                ? structuredData
                : normalized.data,
          meta: {
            sourceNodeId: node.id,
            sourceNodeType: node.type,
            executionMode: modeConfig.executionMode,
            targetToolName: node.data.targetToolName || null,
            extractFields: node.data.extractFields || [],
            model: result.model,
            usage: result.usage,
            reasoningContent: result.reasoningContent,
            finishReason: result.finishReason,
            stopReason: result.stopReason ?? null,
            toolCalls: result.toolCalls ?? [],
            memoryInjected: shouldUseMemory,
            memoryItemCount: shouldUseMemory
              ? (context.memory || []).length
              : 0,
          },
          raw: result.text,
        }),
      };
    } catch (error: any) {
      return {
        success: false,
        output: null,
        error: error?.message || "LLM 节点调用失败。",
      };
    }
  },
};
//根据路径从对象中取值 user.name
function getValueByPath(source: unknown, path: string): unknown {
  if (!path.trim()) {
    return source;
  }

  const normalizedPath = path.trim().replace(/^\$\./, "");
  const parts = normalizedPath.split(".");
  let current: any = source;

  for (const part of parts) {
    if (current === null || current === undefined) {
      return undefined;
    }

    current = current[part];
  }

  return current;
}

//把用户在页面输入的字符串转成真实类型
function parseConditionValue(value?: string): unknown {
  if (value === undefined) return undefined;

  const trimmed = value.trim();

  if (!trimmed) return "";

  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;

  const numberValue = Number(trimmed);

  if (Number.isFinite(numberValue) && trimmed !== "") {
    return numberValue;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

//真正执行条件比较
function compareValues(
  actual: unknown,
  //比较方式
  operator: ConditionRule["operator"],
  //原始字符串
  expectedRaw?: string,
): boolean {
  const expected = parseConditionValue(expectedRaw);

  switch (operator) {
    //是否存在
    case "exists":
      return actual !== undefined && actual !== null && actual !== "";

    case "not_exists":
      return actual === undefined || actual === null || actual === "";
    //真假值判断
    case "truthy":
      return Boolean(actual);

    case "falsy":
      return !actual;
    ////字符串化比较
    case "equals":
      return String(actual) === String(expected);

    case "not_equals":
      return String(actual) !== String(expected);
    //数值比较
    case "gt":
      return Number(actual) > Number(expected);

    case "gte":
      return Number(actual) >= Number(expected);

    case "lt":
      return Number(actual) < Number(expected);

    case "lte":
      return Number(actual) <= Number(expected);
    //actual是否包含expected
    case "contains": {
      if (Array.isArray(actual)) {
        return actual.some((item) => String(item) === String(expected));
      }

      if (typeof actual === "string") {
        return actual.includes(String(expected));
      }

      return false;
    }

    case "not_contains": {
      if (Array.isArray(actual)) {
        return !actual.some((item) => String(item) === String(expected));
      }

      if (typeof actual === "string") {
        return !actual.includes(String(expected));
      }

      return true;
    }
    //actual是否属于expected
    case "in": {
      if (!Array.isArray(expected)) return false;
      return expected.some((item) => String(item) === String(actual));
    }

    case "not_in": {
      if (!Array.isArray(expected)) return true;
      return !expected.some((item) => String(item) === String(actual));
    }
    //正则匹配
    case "regex": {
      try {
        return new RegExp(String(expected)).test(String(actual ?? ""));
      } catch {
        return false;
      }
    }

    default:
      return false;
  }
}
//把不同类型上游输出统一成可查询对象
function createConditionSource(input: unknown): Record<string, unknown> {
  const data = getNodeData(input);
  const text = getDisplayText(input);

  if (isMultiInputEnvelope(input)) {
    return {
      input: data,
      data,
      text,
      raw: input,
      inputs: data && typeof data === "object" ? (data as any).inputs : [],
    };
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    return {
      ...(data as Record<string, unknown>),
      input: data,
      data,
      text,
      raw: input,
    };
  }

  return {
    input: data,
    data,
    text,
    raw: input,
  };
}
//执行所有规则得出true还是false
function getConditionRuleValue(
  input: unknown,
  fallbackSource: Record<string, unknown>,
  rule: ConditionRule,
) {
  if (rule.sourceNodeId && isMultiInputEnvelope(input)) {
    const upstream = input.inputs.find(
      (item) => item.nodeId === rule.sourceNodeId,
    );

    if (upstream) {
      if (rule.path === "data") {
        return upstream.data;
      }

      if (rule.path === "text") {
        return upstream.text;
      }

      return getValueByPath(upstream.data, rule.path);
    }
  }

  return getValueByPath(fallbackSource, rule.path);
}

function evaluateConditionRules(params: {
  input: unknown;
  rules: ConditionRule[];
  combinator: "all" | "any";
}) {
  const source = createConditionSource(params.input);

  const evaluatedRules = params.rules.map((rule) => {
    const actual = getConditionRuleValue(params.input, source, rule);
    const matched = compareValues(actual, rule.operator, rule.value);

    return {
      id: rule.id,
      sourceNodeId: rule.sourceNodeId,
      path: rule.path,
      operator: rule.operator,
      expected: parseConditionValue(rule.value),
      actual,
      matched,
    };
  });

  const matched =
    params.combinator === "any"
      ? evaluatedRules.some((rule) => rule.matched)
      : evaluatedRules.every((rule) => rule.matched);

  return {
    matched,
    branch: matched ? "true" : "false",
    evaluatedRules,
  };
}

function createTemplateSource(input: unknown): Record<string, unknown> {
  const data = getNodeData(input);

  if (data && typeof data === "object" && !Array.isArray(data)) {
    return {
      ...(data as Record<string, unknown>),
    };
  }

  return {
    input: data,
  };
}

function stringifyTemplateValue(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }

  if (typeof value === "string") {
    return value;
  }

  return JSON.stringify(value);
}

//把模板字符串中的{{变量}}替换冲source中的真实数据
function renderTemplateString(template: string, source: unknown) {
  const templateSource = createTemplateSource(source);

  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const value = getValueByPath(templateSource, key);
    return stringifyTemplateValue(value);
  });
}
//tool
function renderArgsTemplate(
  template: string,
  source: unknown,
): Record<string, unknown> {
  const rendered = renderTemplateString(template, source);

  try {
    const parsed = JSON.parse(rendered);

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }

    throw new Error("Args Template 必须渲染为 JSON object。");
  } catch (error: any) {
    throw new Error(
      [
        "Args Template 解析失败，请检查模板是否是合法 JSON。",
        `渲染结果：${rendered}`,
        `错误：${error?.message || "未知错误"}`,
      ].join("\n"),
    );
  }
}

function extractStructuredParams(input: unknown): Record<string, unknown> | null {
  const data = getNodeData(input);

  if (data && typeof data === "object" && !Array.isArray(data)) {
    const value = data as any;

    if (
      value.params &&
      typeof value.params === "object" &&
      !Array.isArray(value.params)
    ) {
      return value.params as Record<string, unknown>;
    }

    if (Array.isArray(value.inputs)) {
      for (const item of value.inputs) {
        const params = item?.data?.params;

        if (params && typeof params === "object" && !Array.isArray(params)) {
          return params as Record<string, unknown>;
        }
      }
    }
  }

  return null;
}

export const toolNodeRuntime: NodeRuntime<ToolWorkflowNode> = {
  type: "tool",
  execute: async (node, input, context) => {
    try {
      const toolInput = getNodeData(input);
      const argsMode = (node.data as any).argsMode || "auto";

      const structuredArgs = extractStructuredParams(input);
      const args =
        argsMode === "template"
          ? renderArgsTemplate(node.data.argsTemplate || "{}", toolInput)
          : structuredArgs ||
            renderArgsTemplate(node.data.argsTemplate || "{}", toolInput);

      const result = await executeTool(
        {
          toolName: node.data.toolName,
          args,
        },
        {
          signal: context.signal,
        },
      );

      return {
        success: true,
        output: createNodeOutput({
          text: result.text,
          data: result.data,
          meta: {
            sourceNodeId: node.id,
            sourceNodeType: node.type,
            toolName: node.data.toolName,
            argsMode,
            ...(result.meta || {}),
          },
          raw: result.raw ?? result,
        }),
      };
    } catch (error: any) {
      return {
        success: false,
        output: null,
        error: error?.message || "Tool 节点调用失败。",
      };
    }
  },
};

//condition节点
export const conditionNodeRuntime: NodeRuntime<ConditionWorkflowNode> = {
  type: "condition",
  execute: async (node, input) => {
    const rules = node.data.rules || [];

    if (rules.length === 0) {
      return {
        success: false,
        output: null,
        error: "Condition Node 至少需要一条判断规则。",
      };
    }

    const result = evaluateConditionRules({
      input,
      rules,
      combinator: node.data.combinator || "all",
    });
    const upstreamData = getNodeData(input);
    const passthroughData =
      upstreamData &&
      typeof upstreamData === "object" &&
      !Array.isArray(upstreamData)
        ? (upstreamData as Record<string, unknown>)
        : {};

    return {
      success: true,
      output: createNodeOutput({
        text: result.matched ? "条件成立" : "条件不成立",
        data: {
          ...passthroughData,
          matched: result.matched,
          branch: result.branch,
          evaluatedRules: result.evaluatedRules,
          input: upstreamData,
        },
        meta: {
          sourceNodeId: node.id,
          sourceNodeType: node.type,
          conditionBranch: result.branch,
        },
        raw: {
          input,
          result,
        },
      }),
    };
  },
};

//human节点
export const humanNodeRuntime: NodeRuntime<HumanWorkflowNode> = {
  type: "human",
  execute: async (node, input, context) => {
    if (!context.requestHumanApproval) {
      return {
        success: false,
        output: null,
        error: "当前执行上下文不支持 Human Approval。",
      };
    }

    const decision = await context.requestHumanApproval({
      nodeId: node.id,
      nodeTitle: node.data.title,
      title: node.data.approvalTitle || node.data.title,
      description: node.data.approvalDescription || node.data.description || "",
      input,
    });

    const branch = decision.approved ? "approved" : "rejected";
    const upstreamData = getNodeData(input);
    const passthroughData =
      upstreamData &&
      typeof upstreamData === "object" &&
      !Array.isArray(upstreamData)
        ? (upstreamData as Record<string, unknown>)
        : {};

    return {
      success: true,
      output: createNodeOutput({
        text: decision.approved ? "人工审批通过" : "人工审批拒绝",
        data: {
          ...passthroughData,
          approved: decision.approved,
          branch,
          reason: decision.reason || "",
          input: upstreamData,
        },
        meta: {
          sourceNodeId: node.id,
          sourceNodeType: node.type,
          humanBranch: branch,
        },
        raw: {
          input,
          decision,
        },
      }),
    };
  },
};

export const outputNodeRuntime: NodeRuntime<OutputWorkflowNode> = {
  type: "output",
  execute: async (node, input) => {
    if (isNodeOutputEnvelope(input)) {
      return {
        success: true,
        output: createNodeOutput({
          text: input.text,
          data: input.data,
          meta: {
            ...input.meta,
            outputNodeId: node.id,
            outputNodeType: node.type,
          },
          raw: input,
        }),
      };
    }

    const text = getDisplayText(input);

    return {
      success: true,
      output: createNodeOutput({
        text,
        data: input,
        meta: {
          sourceNodeId: node.id,
          sourceNodeType: node.type,
        },
        raw: input,
      }),
    };
  },
};
