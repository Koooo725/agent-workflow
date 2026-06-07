import type { RuntimeTool, ToolDefinition } from "./types.ts";
import { weatherTool } from "./weather.ts";
import { validateToolArgs } from "./validation.ts";

function toOpenAIToolParameters(parameters: ToolDefinition["parameters"]) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [name, schema] of Object.entries(parameters)) {
    properties[name] = {
      type: schema.type,
      description: schema.description,
      enum: schema.enum,
    };

    if (schema.required) {
      required.push(name);
    }
  }

  return {
    type: "object",
    properties,
    required,
  };
}

function calculateExpression(expression: string): number {
  const raw = expression.trim();
  const match = raw.match(
    /^(-?\d+(?:\.\d+)?)\s*([\+\-\*\/])\s*(-?\d+(?:\.\d+)?)$/,
  );

  if (!match) {
    throw new Error("calculator 只支持形如 1+2、3*4、12/6 的简单表达式。");
  }

  const left = Number(match[1]);
  const operator = match[2];
  const right = Number(match[3]);

  switch (operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "/":
      if (right === 0) {
        throw new Error("除数不能为 0。");
      }
      return left / right;
    default:
      throw new Error("不支持的运算符。");
  }
}

export const toolRegistry: Record<string, RuntimeTool> = {
  calculator: {
    definition: {
      name: "calculator",
      title: "计算器",
      label: "计算器",
      description: "执行简单数学表达式计算",
      category: "计算",
      parameters: {
        expression: {
          type: "string",
          required: true,
          description: "数学表达式，例如 128*36",
        },
      },
      outputSchema: {
        expression: "string",
        result: "number",
      },
      recommendedConditionFields: [
        {
          label: "计算结果",
          path: "result",
          type: "number",
          suggestedOperators: ["gt", "gte", "lt", "lte", "equals"],
          description: "计算器返回的数值结果",
        },
      ],
    },
    execute: async (args) => {
      const expression = String(args.expression ?? "");
      const result = calculateExpression(expression);

      return {
        text: String(result),
        data: {
          expression,
          result,
        },
        meta: {
          toolName: "calculator",
        },
        raw: {
          expression,
          result,
        },
      };
    },
  },

  uppercase: {
    definition: {
      name: "uppercase",
      title: "转大写",
      label: "转大写",
      description: "把输入文本转换为大写。",
      category: "文本",
      parameters: {
        text: {
          type: "string",
          required: true,
          description: "需要转换为大写的文本",
        },
      },
    },
    execute: async (args) => {
      const text = String(args.text ?? "");
      const result = text.toUpperCase();

      return {
        text: result,
        data: {
          input: text,
          result,
        },
        meta: {
          toolName: "uppercase",
        },
        raw: {
          input: text,
          result,
        },
      };
    },
  },

  weather: weatherTool,
};

export function getToolDefinitions() {
  return Object.values(toolRegistry).map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.definition.name,
      description: tool.definition.description,
      parameters: toOpenAIToolParameters(tool.definition.parameters),
    },
  }));
}

export function getToolList() {
  return Object.values(toolRegistry).map((tool) => ({
    ...tool.definition,
    label: tool.definition.label || tool.definition.title,
  }));
}

export function getToolByName(name: string) {
  return toolRegistry[name] || null;
}

export async function executeToolByName(
  name: string,
  args: Record<string, unknown>,
) {
  const tool = getToolByName(name);

  if (!tool) {
    throw new Error(`Unknown tool: ${name}`);
  }

  const validation = validateToolArgs(tool, args);

  if (!validation.valid) {
    throw new Error(`Tool 参数校验失败：${validation.errors.join("；")}`);
  }

  const startedAt = Date.now();
  const result = await tool.execute(validation.args);
  const durationMs = Date.now() - startedAt;

  return {
    ...result,
    meta: {
      ...(result.meta || {}),
      toolName: name,
      args: validation.args,
      durationMs,
      validationPassed: true,
    },
  };
}
