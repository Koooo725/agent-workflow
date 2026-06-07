import type { ExtractField, ExtractFieldType } from "../types/workflow";

export interface StructuredExtractionData {
  success: boolean;
  params: Record<string, unknown>;
  missing: string[];
  extra: Record<string, unknown>;
  confidence: number;
}

export function createExtractFieldId(prefix = "field") {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeSchemaType(type: unknown): ExtractFieldType {
  const rawType = Array.isArray(type) ? type[0] : type;

  if (rawType === "integer" || rawType === "number") return "number";
  if (rawType === "boolean") return "boolean";
  if (rawType === "array") return "array";
  if (rawType === "object") return "object";

  return "string";
}

export function createExtractFieldsFromToolParameters(
  parameters: Record<string, unknown> | undefined,
): ExtractField[] {
  const schema = parameters as any;
  const usesOpenAiSchema = schema && typeof schema.properties === "object";
  const properties = usesOpenAiSchema ? schema.properties : schema || {};
  const required = Array.isArray(schema?.required) ? schema.required : [];

  return Object.entries(properties).map(([name, definition]) => {
    const fieldSchema =
      definition && typeof definition === "object"
        ? (definition as Record<string, unknown>)
        : {};
    const requiredValue = usesOpenAiSchema
      ? required.includes(name)
      : fieldSchema.required === true;
    const defaultValue = usesOpenAiSchema
      ? fieldSchema.default
      : fieldSchema.defaultValue;

    return {
      id: createExtractFieldId("schema-field"),
      name,
      type: normalizeSchemaType(fieldSchema.type),
      description:
        typeof fieldSchema.description === "string"
          ? fieldSchema.description
          : "",
      required: requiredValue,
      defaultValue: defaultValue === undefined ? "" : String(defaultValue),
    };
  });
}

export function createBlankExtractField(): ExtractField {
  return {
    id: createExtractFieldId("manual-field"),
    name: "",
    type: "string",
    description: "",
    required: true,
    defaultValue: "",
  };
}

function hasValue(value: unknown) {
  return value !== undefined && value !== null && value !== "";
}

function parseDefaultValue(field: ExtractField): unknown {
  const raw = field.defaultValue?.trim();

  if (!raw) return undefined;

  switch (field.type) {
    case "number": {
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    }
    case "boolean":
      if (raw === "true") return true;
      if (raw === "false") return false;
      return undefined;
    case "array":
    case "object":
      try {
        return JSON.parse(raw);
      } catch {
        return undefined;
      }
    default:
      return raw;
  }
}

function normalizeValueForType(value: unknown, type: ExtractFieldType) {
  if (!hasValue(value)) {
    return {
      valid: false,
      value,
    };
  }

  if (type === "string") {
    return {
      valid: typeof value === "string",
      value,
    };
  }

  if (type === "number") {
    if (typeof value === "number" && Number.isFinite(value)) {
      return {
        valid: true,
        value,
      };
    }

    if (typeof value === "string") {
      const next = Number(value);

      if (Number.isFinite(next)) {
        return {
          valid: true,
          value: next,
        };
      }
    }

    return {
      valid: false,
      value,
    };
  }

  if (type === "boolean") {
    if (typeof value === "boolean") {
      return {
        valid: true,
        value,
      };
    }

    if (value === "true" || value === "false") {
      return {
        valid: true,
        value: value === "true",
      };
    }

    return {
      valid: false,
      value,
    };
  }

  if (type === "array") {
    return {
      valid: Array.isArray(value),
      value,
    };
  }

  return {
    valid: typeof value === "object" && value !== null && !Array.isArray(value),
    value,
  };
}

function normalizeConfidence(value: unknown) {
  const confidence = Number(value);

  if (!Number.isFinite(confidence)) return 0;

  return Math.max(0, Math.min(1, confidence));
}

function uniqueStrings(values: unknown[]): string[] {
  return Array.from(
    new Set(values.filter((value): value is string => typeof value === "string")),
  );
}

export function validateStructuredExtractionData(
  rawData: unknown,
  fields: ExtractField[],
): StructuredExtractionData {
  const source =
    rawData && typeof rawData === "object"
      ? (rawData as Record<string, unknown>)
      : {};
  const rawParams =
    source.params && typeof source.params === "object" && !Array.isArray(source.params)
      ? (source.params as Record<string, unknown>)
      : source;
  const params: Record<string, unknown> = {};
  const missing: string[] = Array.isArray(source.missing)
    ? uniqueStrings(source.missing)
    : [];
  const configuredNames = new Set(
    fields.map((field) => field.name.trim()).filter(Boolean),
  );
  const extra: Record<string, unknown> =
    source.extra && typeof source.extra === "object" && !Array.isArray(source.extra)
      ? { ...(source.extra as Record<string, unknown>) }
      : {};

  for (const [key, value] of Object.entries(rawParams)) {
    if (!configuredNames.has(key)) {
      extra[key] = value;
    }
  }

  for (const field of fields) {
    const name = field.name.trim();

    if (!name) continue;

    const normalized = normalizeValueForType(rawParams[name], field.type);

    if (normalized.valid) {
      params[name] = normalized.value;
      continue;
    }

    const defaultValue = parseDefaultValue(field);

    if (defaultValue !== undefined) {
      params[name] = defaultValue;
      continue;
    }

    if (field.required) {
      missing.push(name);
    }
  }

  const normalizedMissing = uniqueStrings(missing);

  return {
    success: source.success !== false && normalizedMissing.length === 0,
    params,
    missing: normalizedMissing,
    extra,
    confidence: normalizeConfidence(source.confidence),
  };
}
