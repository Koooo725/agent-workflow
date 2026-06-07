import type { WorkflowNode, WorkflowNodeType, MemoryItem } from "./workflow";

//节点执行上下文
export interface NodeExecuteContext {
  userInput?: string;
  memory?: MemoryItem[];
  nodeOutputs: Record<string, unknown>;
  currentNodeId: string;

  emitStreamChunk?: (chunk: NodeStreamChunk) => void;
}

//节点执行结果
export interface NodeRuntimeResult {
  success: boolean;
  output: unknown;
  error?: string;
}

//节点运行时的类型
//使用泛型TNode保证节点类型是WorkflowNode的子类型，不用明确是哪一种类型
export interface NodeRuntime<TNode extends WorkflowNode = WorkflowNode> {
  type: WorkflowNodeType;
  //接收节点实例、输入数据、执行上下文，返回节点执行结果
  execute: (
    node: TNode,
    input: unknown,
    context: NodeExecuteContext,
  ) => Promise<NodeRuntimeResult> | NodeRuntimeResult;
}

export interface NodeStreamChunk {
  nodeId: string;
  textDelta?: string;
  reasoningDelta?: string;
  fullText?: string;
}

//统一输出类型
export interface NodeOutputEnvelope {
  text: string;
  data: unknown;
  meta?: {
    sourceNodeId?: string;
    sourceNodeType?: string;
    outputNodeId?: string;
    outputNodeType?: string;
    model?: string;
    usage?: unknown;
    reasoningContent?: string | null;
    finishReason?: string | null;
    toolCalls?: RuntimeToolCallRecord[];
    durationMs?: number;
    [key: string]: unknown;
  };
  raw?: unknown;
}

//工具类型守卫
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

export interface RuntimeToolCallRecord {
  id?: string;
  round?: number;
  name: string;
  arguments: Record<string, unknown>;
  result?: unknown;
}

//合并多上流输入
export interface MultiInputItem {
  nodeId: string;
  nodeTitle: string;
  nodeType: WorkflowNodeType;
  text: string;
  data: unknown;
  meta?: NodeOutputEnvelope["meta"];
  output: unknown;
}

export interface MultiInputEnvelope {
  type: "multi_input";
  inputs: MultiInputItem[];
}

export interface NodeExecuteContext {
  userInput?: string;
  memory?: MemoryItem[];
  nodeOutputs: Record<string, unknown>;
  currentNodeId: string;

  //signal会被传给LLM/Tool的请求
  signal?: AbortSignal;

  //human
  requestHumanApproval?: (params: {
    nodeId: string;
    nodeTitle: string;
    title: string;
    description: string;
    input: unknown;
  }) => Promise<{
    approved: boolean;
    reason?: string;
  }>;

  emitStreamChunk?: (chunk: NodeStreamChunk) => void;
}
