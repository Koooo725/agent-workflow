//输出规范化工具

import type {
  NodeOutputEnvelope,
  RuntimeToolCallRecord,
  MultiInputEnvelope,
  MultiInputItem,
} from "../types/runtime";
import type { WorkflowNode } from "../types/workflow";

//创建一个标准的节点输出对象
export function createNodeOutput(params: {
  text: string;
  data?: unknown;
  meta?: NodeOutputEnvelope["meta"];
  raw?: unknown;
}): NodeOutputEnvelope {
  return {
    text: params.text,
    //如果没有传data 赋值为null确保一定有data
    data: params.data ?? null,
    meta: params.meta,
    raw: params.raw,
  };
}
//类型守卫 判断某值是不是标准节点输出结构
export function isNodeOutputEnvelope(
  value: unknown,
): value is NodeOutputEnvelope {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as any).text === "string" &&
    "data" in value
  );
}

export function isMultiInputEnvelope(
  value: unknown,
): value is MultiInputEnvelope {
  return (
    !!value && typeof value === "object" && Array.isArray((value as any).inputs)
  );
}

function safeStringify(value: unknown, space = 2): string {
  if (typeof value === "string") {
    return value;
  }

  if (value === null || value === undefined) {
    return "";
  }

  try {
    return JSON.stringify(value, null, space);
  } catch {
    return String(value);
  }
}

export function isRuntimeToolCallRecord(
  value: unknown,
): value is RuntimeToolCallRecord {
  if (!value || typeof value !== "object") {
    return false;
  }

  const item = value as any;
  return (
    typeof item.name === "string" &&
    item.arguments !== undefined &&
    typeof item.arguments === "object"
  );
}

//从任意节点输出中提取展示给用户的文本,这个逻辑多次复用所以封装成一个函数
export function getDisplayText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }

  if (isNodeOutputEnvelope(output)) {
    return output.text;
  }

  //处理多上游输入
  if (isMultiInputEnvelope(output)) {
    return output.inputs
      .map((item, index) => {
        return [`${index + 1}.${item.nodeTitle}(${item.nodeType})`, item.text]
          .filter(Boolean)
          .join("\n");
      })
      .join("\n\n");
  }

  //兼容旧版本或者非标准格式
  if (output && typeof output === "object") {
    const value = output as any;

    if (typeof value.text === "string") return value.text;
    if (typeof value.output === "string") return value.output;
  }

  if (output === null || output === undefined) {
    return "";
  }

  return safeStringify(output);
}

//从任意节点输出中提取给下游节点使用的机器数据
export function getNodeData(output: unknown): unknown {
  if (isNodeOutputEnvelope(output)) {
    return output.data;
  }

  if (isMultiInputEnvelope(output)) {
    return {
      inputs: output.inputs.map((item) => ({
        nodeId: item.nodeId,
        nodeTitle: item.nodeTitle,
        nodeType: item.nodeType,
        text: item.text,
        data: item.data,
        meta: item.meta,
      })),
    };
  }

  if (output && typeof output === "object") {
    const value = output as any;

    if ("data" in value) {
      return value.data;
    }
  }

  return output;
}

//将多个上游节点的输出整理成一段结构清晰的Prompt文本，专门给LLN节点读取
export function formatMultiInputForLLM(input: MultiInputEnvelope): string {
  return input.inputs
    .map((item, index) => {
      const lines = [
        `上游输入 ${index + 1}`,
        `节点：${item.nodeTitle}`,
        `类型：${item.nodeType}`,
        "",
        "text:",
        item.text ?? "无",
        "",
        "data:",
        safeStringify(item.data),
      ];

      return lines.join("\n");
    })
    .join("\n\n");
}

//把上有节点的输出转化成LLM 可以接受的文本
export function getLLMInputText(input: unknown): string {
  const data = getNodeData(input);

  if (typeof data === "string") {
    return data;
  }

  if (data !== null && data !== undefined) {
    return JSON.stringify(data, null, 2);
  }

  return getDisplayText(input);
}

//从节点输出中提取工具调用信息
export function getToolCalls(output: unknown): RuntimeToolCallRecord[] {
  if (!output || typeof output !== "object") {
    return [];
  }

  const value = output as any;

  const toolCalls = Array.isArray(value.meta?.toolCalls)
    ? value.meta.toolCalls
    : Array.isArray(value.data?.toolCalls)
      ? value.data.toolCalls
      : [];

  return toolCalls.filter(isRuntimeToolCallRecord);
}
//获取当前执行模式
export function getExecutionMode(output: unknown): string | null {
  if (!output || typeof output !== "object") {
    return null;
  }

  const value = output as any;

  return typeof value.meta?.executio === "string"
    ? value.meta.executionMode
    : null;
}
//获取输出的元数据信息
export function getOutputMeta(output: unknown): Record<string, unknown> {
  if (!output || typeof output !== "object") {
    return {};
  }

  const value = output as any;

  return typeof value.meta === "object" ? value.meta : {};
}

//创建多上游输入的Envelope对象
export function createMultiInputEnvelope(params: {
  upstreamNodeIds: string[];
  nodeOutputs: Record<string, unknown>;
  //nodeMap是节点id到节点对象的映射
  nodeMap: Map<string, WorkflowNode>;
}): MultiInputEnvelope {
  const inputs: MultiInputItem[] = params.upstreamNodeIds.map((nodeId) => {
    const node = params.nodeMap.get(nodeId);
    const output = params.nodeOutputs[nodeId];

    return {
      nodeId,
      nodeTitle: String(node?.data?.title || nodeId),
      nodeType: node?.type || "llm",
      text: getDisplayText(output),
      data: getNodeData(output),
      meta: isNodeOutputEnvelope(output) ? output.meta : undefined,
      output,
    };
  });

  return {
    type: "multi_input",
    inputs,
  };
}

//根据上游节点的输出构建节点的运行输入
export function buildNodeRuntimeInput(params: {
  upstreamNodeIds: string[];
  nodeOutputs: Record<string, unknown>;
  nodeMap: Map<string, WorkflowNode>;
}): unknown {
  const { upstreamNodeIds, nodeOutputs, nodeMap } = params;

  if (upstreamNodeIds.length === 0) {
    return undefined;
  }

  if (upstreamNodeIds.length === 1) {
    return nodeOutputs[upstreamNodeIds[0]];
  }

  return createMultiInputEnvelope({
    upstreamNodeIds,
    nodeOutputs,
    nodeMap,
  });
}

//判断当前节点是否是多上流输出节点
export function isMultiNodeInputEnvelope(
  value: unknown,
): value is MultiInputEnvelope {
  return (
    !!value &&
    typeof value === "object" &&
    typeof value === "object" &&
    (value as any).type === "multi_input" &&
    Array.isArray((value as any).inputs)
  );
}
