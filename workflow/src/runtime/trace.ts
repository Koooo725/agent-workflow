import { getDisplayText, getToolCalls } from "./output";

export type AgentTraceStepType =
  | "llm_start"
  | "tool_call"
  | "tool_result"
  | "llm_final";

export interface AgentTraceStep {
  id: string;
  type: AgentTraceStepType;
  title: string;
  description?: string;
  round?: number;
  toolName?: string;
  arguments?: unknown;
  result?: unknown;
}

//对页面展示的结果长度进行约束
function truncateText(text: string, maxLength = 120) {
  const normalized = text.replace(/\s+/g, " ").trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength)}...`;
}

//把工具结果变成一句摘要
function getToolResultSummary(result: unknown): string {
  if (!result) return "";

  if (typeof result === "string") {
    return truncateText(result);
  }

  if (typeof result === "object") {
    const value = result as any;

    if (typeof value.text === "string") {
      return truncateText(value.text);
    }

    const data = value.data;

    if (data && typeof data === "object") {
      // weather 工具摘要
      if (Array.isArray(data.days) && data.days.length > 0) {
        const firstDay = data.days[0];

        return [
          data.city ? `${data.city}` : "",
          firstDay.date ? `${firstDay.date}` : "",
          firstDay.weather ? `${firstDay.weather}` : "",
          firstDay.temperatureMin !== undefined &&
          firstDay.temperatureMax !== undefined
            ? `${firstDay.temperatureMin}°C ~ ${firstDay.temperatureMax}°C`
            : "",
          firstDay.precipitationProbability !== undefined
            ? `降水概率 ${firstDay.precipitationProbability}%`
            : "",
        ]
          .filter(Boolean)
          .join("，");
      }

      // calculator 工具摘要
      if (data.result !== undefined) {
        return `结果：${String(data.result)}`;
      }
    }
  }

  return truncateText(JSON.stringify(result));
}

//工具调用参数摘要
function getCompactArguments(args: unknown): unknown {
  if (!args || typeof args !== "object") {
    return args;
  }

  const value = args as Record<string, unknown>;

  const compact: Record<string, unknown> = {};

  for (const key of ["city", "forecastDays", "expression", "text"]) {
    if (value[key] !== undefined) {
      compact[key] = value[key];
    }
  }

  return Object.keys(compact).length > 0 ? compact : value;
}

// function getToolResultText(result: unknown): string {
//   if (!result) return "";

//   if (typeof result === "string") {
//     return result;
//   }

//   if (typeof result === "object") {
//     const value = result as any;

//     if (typeof value.text === "string") {
//       return value.text;
//     }

//     if (value.data !== undefined) {
//       return JSON.stringify(value.data, null, 2);
//     }
//   }

//   return JSON.stringify(result, null, 2);
// }

export function buildAgentTraceSteps(params: {
  input?: unknown;
  output: unknown;
}): AgentTraceStep[] {
  const toolCalls = getToolCalls(params.output);

  const steps: AgentTraceStep[] = [];

  steps.push({
    id: "llm-start",
    type: "llm_start",
    title: "接收任务",
    description:
      params.input !== undefined
        ? truncateText(getDisplayText(params.input), 100)
        : "Agent 开始分析任务。",
  });

  if (toolCalls.length > 0) {
    for (const [index, toolCall] of toolCalls.entries()) {
      const round = toolCall.round ?? index + 1;
      steps.push({
        id: `tool-call-${index}`,
        type: "tool_call",
        title: `第 ${round} 轮：调用工具`,
        round,
        toolName: toolCall.name,
        arguments: getCompactArguments(toolCall.arguments),
      });

      steps.push({
        id: `tool-result-${index}`,
        type: "tool_result",
        title: `第 ${round} 轮：工具返回`,
        round,
        toolName: toolCall.name,
        description: getToolResultSummary(toolCall.result),
      });
    }
  } else {
    steps.push({
      id: "no-tool-call",
      type: "tool_call",
      title: "未调用工具",
      description: "模型判断当前任务可以直接回答。",
    });
  }

  steps.push({
    id: "llm-final",
    type: "llm_final",
    title: "生成最终回答",
  });

  return steps;
}
