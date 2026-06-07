export type ToolParameterType =
  | "string"
  | "number"
  | "boolean"
  | "object"
  | "array";

export interface ToolParameterSchema {
  type: ToolParameterType;
  required?: boolean;
  description?: string;
  defaultValue?: unknown;
  enum?: unknown[];
}

export interface RecommendedConditionField {
  label: string;
  path: string;
  type: ToolParameterType;
  suggestedOperators?: string[];
  description?: string;
}

export interface WorkflowToolDefinition {
  name: string;
  title: string;
  label?: string;
  description: string;
  category: string;
  parameters: Record<string, ToolParameterSchema>;
  outputSchema?: Record<string, unknown>;
  recommendedConditionFields?: RecommendedConditionField[];
}

export interface ToolDefinition extends WorkflowToolDefinition {}

export interface ToolExecutionResult {
  text: string;
  data: unknown;
  meta?: Record<string, unknown>;
  raw?: unknown;
}

export interface RuntimeTool {
  definition: ToolDefinition;
  execute: (args: Record<string, unknown>) => Promise<ToolExecutionResult>;
}

export interface ToolArgsValidationResult {
  valid: boolean;
  args: Record<string, unknown>;
  errors: string[];
}
