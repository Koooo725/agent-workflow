import type { WorkflowNodeType } from "../types/workflow";
import type { NodeRuntime } from "../types/runtime";
import {
  conditionNodeRuntime,
  inputNodeRuntime,
  llmNodeRuntime,
  outputNodeRuntime,
  humanNodeRuntime,
  toolNodeRuntime,
} from "./nodes";

//实现节点类型到节点执行函数的映射
export const nodeRegistry: Record<WorkflowNodeType, NodeRuntime<any>> = {
  input: inputNodeRuntime,
  llm: llmNodeRuntime,
  tool: toolNodeRuntime,
  output: outputNodeRuntime,
  condition: conditionNodeRuntime,
  human: humanNodeRuntime,
};
