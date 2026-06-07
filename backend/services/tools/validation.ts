import type {
  RuntimeTool,
  ToolArgsValidationResult,
  ToolParameterSchema,
} from "./types.ts";

function isMissing(value: unknown) {
  return value === undefined || value === null;
}

function validateEnum(
  name: string,
  schema: ToolParameterSchema,
  value: unknown,
  errors: string[],
) {
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`参数 ${name} 必须是 ${schema.enum.join("、")} 之一`);
  }
}

export function validateToolArgs(
  tool: RuntimeTool,
  args: Record<string, unknown>,
): ToolArgsValidationResult {
  const normalizedArgs: Record<string, unknown> = {};
  const errors: string[] = [];
  const parameters = tool.definition.parameters || {};

  for (const [name, schema] of Object.entries(parameters)) {
    const rawValue = args[name];

    if (isMissing(rawValue)) {
      if ("defaultValue" in schema) {
        normalizedArgs[name] = schema.defaultValue;
        continue;
      }

      if (schema.required) {
        errors.push(`缺少必填参数 ${name}`);
      }

      continue;
    }

    if (schema.type === "string") {
      if (typeof rawValue !== "string") {
        errors.push(`参数 ${name} 应为 string`);
        continue;
      }

      const value = rawValue.trim();

      if (schema.required && !value) {
        errors.push(`参数 ${name} 不能为空`);
        continue;
      }

      normalizedArgs[name] = value;
      validateEnum(name, schema, value, errors);
      continue;
    }

    if (schema.type === "number") {
      const value =
        typeof rawValue === "number" ? rawValue : Number(String(rawValue));

      if (!Number.isFinite(value)) {
        errors.push(`参数 ${name} 应为 number`);
        continue;
      }

      normalizedArgs[name] = value;
      validateEnum(name, schema, value, errors);
      continue;
    }

    if (schema.type === "boolean") {
      let value: boolean | null = null;

      if (typeof rawValue === "boolean") {
        value = rawValue;
      } else if (rawValue === "true") {
        value = true;
      } else if (rawValue === "false") {
        value = false;
      }

      if (value === null) {
        errors.push(`参数 ${name} 应为 boolean`);
        continue;
      }

      normalizedArgs[name] = value;
      validateEnum(name, schema, value, errors);
      continue;
    }

    if (schema.type === "array") {
      if (!Array.isArray(rawValue)) {
        errors.push(`参数 ${name} 应为 array`);
        continue;
      }

      normalizedArgs[name] = rawValue;
      validateEnum(name, schema, rawValue, errors);
      continue;
    }

    if (schema.type === "object") {
      if (
        !rawValue ||
        typeof rawValue !== "object" ||
        Array.isArray(rawValue)
      ) {
        errors.push(`参数 ${name} 应为 object`);
        continue;
      }

      normalizedArgs[name] = rawValue;
      validateEnum(name, schema, rawValue, errors);
    }
  }

  return {
    valid: errors.length === 0,
    args: normalizedArgs,
    errors,
  };
}
