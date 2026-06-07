import type { NodeTypes } from "@xyflow/react";
import {
  InputNode,
  LLMNode,
  OutputNode,
  ToolNode,
  ConditionNode,
  HumanNode,
} from "../WorkflowNodes";

export { InputNode, LLMNode, OutputNode, ToolNode, ConditionNode, HumanNode };

export const workflowNodeTypes: NodeTypes = {
  input: InputNode,
  llm: LLMNode,
  tool: ToolNode,
  output: OutputNode,
  condition: ConditionNode,
  human: HumanNode,
};
