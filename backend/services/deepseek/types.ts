import type { DeepSeekModel } from "../../config/deepseek.ts";

export type DeepSeekReasoningEffort = "high" | "max";

export type DeepSeekResponseFormat = "text" | "json_object";

export interface DeepSeekChatInput {
  systemPrompt: string;
  userPrompt: string;
  model: DeepSeekModel;
  temperature: number;
  thinkingEnabled: boolean;
  reasoningEffort: DeepSeekReasoningEffort;
  maxTokens: number;
  responseFormat?: DeepSeekResponseFormat;
  agentMaxSteps?:number;
}

export interface DeepSeekTokenUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
}

export interface DeepSeekChatOutput {
  text: string;
  model?: string;
  usage?: DeepSeekTokenUsage;
  reasoningContent?: string | null;
  finishReason?: string | null;
}

//流式输出可能的返回值
export type DeepSeekStreamEvent =
  | {
      type: "delta";
      textDelta: string;
      reasoningDelta?: string;
      model?: string;
    }
  | {
      type: "usage";
      usage: DeepSeekTokenUsage;
    }
  | {
      type: "done";
      finishReason?: string | null;
    };

//新增Agent输出
export interface DeepSeekToolCallRecord {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  result?: unknown;
}

export interface DeepSeekAgentOutput extends DeepSeekChatOutput {
  toolCalls: DeepSeekToolCallRecord[];
}

export type DeepSeekAgentStopReason =
| "final_answer"
| "max_steps"
| "aborted"
| "tool_error";

export interface DeepSeekToolCallRecord {
  id:string,
  round:number,
  name:string,
  arguments:Record<string,unknown>,
  result?:unknown
}

export interface DeepSeekAgentOutput extends DeepSeekChatOutput{
  toolCalls:DeepSeekToolCallRecord[],
  stopReason:DeepSeekAgentStopReason
}