import { useEffect, useMemo, useState } from "react";
import { useWorkflowStore } from "../../store/workflow";
import { fetchTools, type ToolDefinition } from "../../api/tools";
import type {
  ConditionRule,
  ExtractField,
  ExtractFieldType,
  WorkflowNode,
} from "../../types/workflow";
import {
  createBlankExtractField,
  createExtractFieldsFromToolParameters,
} from "../../utils/structuredData";

const DEFAULT_STRUCTURED_DATA_SCHEMA = `{
  "text": "给用户展示的自然语言结果",
  "data": {
    "intent": "weather",
    "city": "用户要查询天气的城市，例如：西安",
    "date": "用户要查询的日期，例如：明天"
  }
}`;

void DEFAULT_STRUCTURED_DATA_SCHEMA;

function Field({
  label,
  value,
  onChange,
  type = "text",
  disabled = false,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  type?: string;
  disabled?: boolean;
}) {
  return (
    <div className="config-row">
      <label>{label}</label>
      <input
        className="config-input"
        type={type}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
function TextareaField({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="config-row">
      <label>{label}</label>
      <textarea
        className="config-textarea"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { label: string; value: string }[];
  disabled?: boolean;
}) {
  return (
    <div className="config-row">
      <label>{label}</label>
      <select
        className="config-input"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function CheckboxField({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="config-row">
      <label>{label}</label>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </div>
  );
}

const FIELD_TYPE_OPTIONS: { label: string; value: ExtractFieldType }[] = [
  { label: "string", value: "string" },
  { label: "number", value: "number" },
  { label: "boolean", value: "boolean" },
  { label: "object", value: "object" },
  { label: "array", value: "array" },
];

function StructuredFieldsEditor({
  fields,
  disabled,
  onChange,
}: {
  fields: ExtractField[];
  disabled: boolean;
  onChange: (fields: ExtractField[]) => void;
}) {
  const updateField = (
    fieldId: string,
    patch: Partial<ExtractField>,
  ) => {
    onChange(
      fields.map((field) =>
        field.id === fieldId ? { ...field, ...patch } : field,
      ),
    );
  };

  return (
    <div className="extract-fields">
      <div className="extract-fields-header">
        <strong>Extract Fields</strong>
        <button
          type="button"
          className="secondary-btn extract-add-btn"
          disabled={disabled}
          onClick={() => onChange([...fields, createBlankExtractField()])}
        >
          Add Field
        </button>
      </div>

      {fields.length === 0 ? (
        <div className="empty-state">No fields configured.</div>
      ) : (
        fields.map((field) => (
          <div key={field.id} className="extract-field-item">
            <Field
              label="Name"
              value={field.name}
              disabled={disabled}
              onChange={(value) => updateField(field.id, { name: value })}
            />
            <SelectField
              label="Type"
              value={field.type}
              disabled={disabled}
              onChange={(value) =>
                updateField(field.id, {
                  type: value as ExtractFieldType,
                })
              }
              options={FIELD_TYPE_OPTIONS}
            />
            <TextareaField
              label="Description"
              value={field.description}
              disabled={disabled}
              onChange={(value) =>
                updateField(field.id, { description: value })
              }
            />
            <CheckboxField
              label="Required"
              checked={field.required}
              disabled={disabled}
              onChange={(value) => updateField(field.id, { required: value })}
            />
            <Field
              label="Default Value"
              value={field.defaultValue || ""}
              disabled={disabled}
              onChange={(value) =>
                updateField(field.id, { defaultValue: value })
              }
            />
            <button
              type="button"
              className="danger-btn-delete extract-remove-btn"
              disabled={disabled}
              onClick={() =>
                onChange(fields.filter((item) => item.id !== field.id))
              }
            >
              Remove
            </button>
          </div>
        ))
      )}

      {disabled && (
        <div className="panel-tip">
          Fields are generated from the selected tool schema.
        </div>
      )}
    </div>
  );
}

function getOutputData(output: unknown): unknown {
  if (output && typeof output === "object" && "data" in output) {
    return (output as { data?: unknown }).data;
  }

  return output;
}

function getFieldPathOptions(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return prefix ? [prefix] : [];

    return getFieldPathOptions(value[0], prefix ? `${prefix}.0` : "0");
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);

    if (entries.length === 0) return prefix ? [prefix] : [];

    return entries.flatMap(([key, child]) =>
      getFieldPathOptions(child, prefix ? `${prefix}.${key}` : key),
    );
  }

  return prefix ? [prefix] : [];
}

function uniquePaths(paths: string[]) {
  return Array.from(new Set(paths.filter((path) => path.trim())));
}

function getConditionFieldLabel(path: string) {
  if (path === "data") return "全部数据";
  if (path === "text") return "展示文本";
  if (path === "success") return "提取成功";
  if (path === "missing") return "缺失字段";
  if (path === "extra") return "额外信息";
  if (path === "confidence") return "置信度";
  if (path === "matched") return "判断结果";
  if (path === "branch") return "分支";
  if (path === "approved") return "审批结果";
  if (path === "reason") return "审批原因";
  if (path.startsWith("params.")) return `参数：${path.slice("params.".length)}`;

  return path;
}

function getConditionFieldOption(path: string) {
  return {
    label: getConditionFieldLabel(path),
    value: path,
  };
}

function getStaticConditionFieldOptionsFromNode(node: WorkflowNode): string[] {
  if (node.type === "llm" && node.data.executionMode === "structured_data") {
    const paramPaths = (node.data.extractFields || [])
      .map((field) => field.name.trim())
      .filter(Boolean)
      .map((name) => `params.${name}`);

    return uniquePaths([
      "data",
      "success",
      ...paramPaths,
      "missing",
      "extra",
      "confidence",
    ]);
  }

  if (node.type === "input") {
    return ["input", "data"];
  }

  if (node.type === "condition") {
    return ["matched", "branch"];
  }

  if (node.type === "human") {
    return ["approved", "branch", "reason"];
  }

  return [];
}

function getFriendlyRuntimeFieldOptions(value: unknown) {
  return getFieldPathOptions(value).filter(
    (path) =>
      path === "data" ||
      (!path.startsWith("toolCalls.") &&
        !path.startsWith("raw.") &&
        !path.startsWith("meta.")),
  );
}

function getConditionFieldOptions(params: {
  upstreamNodes: WorkflowNode[];
  outputs: Record<string, unknown>;
  tools: ToolDefinition[];
  sourceNodeId?: string;
  currentPath: string;
}) {
  const sourceNode = params.upstreamNodes.find(
    (node) => node.id === params.sourceNodeId,
  );

  if (!sourceNode) return [];

  if (sourceNode.type === "tool") {
    const tool = params.tools.find((item) => item.name === sourceNode.data.toolName);
    const recommendedFields = tool?.recommendedConditionFields || [];

    if (recommendedFields.length > 0) {
      const options = recommendedFields.map((field) => ({
        label: `${tool?.title || tool?.label || tool?.name} · ${field.label}`,
        value: field.path,
      }));

      if (
        params.currentPath &&
        !options.some((option) => option.value === params.currentPath)
      ) {
        options.unshift({
          label: getConditionFieldLabel(params.currentPath),
          value: params.currentPath,
        });
      }

      return options;
    }
  }

  const outputData = getOutputData(params.outputs[sourceNode.id]);
  const staticPaths = getStaticConditionFieldOptionsFromNode(sourceNode);
  const runtimePaths = getFriendlyRuntimeFieldOptions(outputData);
  const paths = uniquePaths([...staticPaths, ...runtimePaths]);
  const options = paths.map(getConditionFieldOption);

  if (
    params.currentPath &&
    !options.some((option) => option.value === params.currentPath)
  ) {
    options.unshift({
      label: getConditionFieldLabel(params.currentPath),
      value: params.currentPath,
    });
  }

  return options;
}

const CONDITION_OPERATOR_OPTIONS = [
  { label: "exists", value: "exists" },
  { label: "not exists", value: "not_exists" },
  { label: "equals", value: "equals" },
  { label: "not equals", value: "not_equals" },
  { label: "contains", value: "contains" },
  { label: "not contains", value: "not_contains" },
  { label: ">", value: "gt" },
  { label: ">=", value: "gte" },
  { label: "<", value: "lt" },
  { label: "<=", value: "lte" },
  { label: "in", value: "in" },
  { label: "not in", value: "not_in" },
  { label: "truthy", value: "truthy" },
  { label: "falsy", value: "falsy" },
  { label: "regex", value: "regex" },
];

function ConditionRulesEditor({
  rules,
  upstreamNodes,
  outputs,
  tools,
  onChange,
}: {
  rules: ConditionRule[];
  upstreamNodes: WorkflowNode[];
  outputs: Record<string, unknown>;
  tools: ToolDefinition[];
  onChange: (rules: ConditionRule[]) => void;
}) {
  const sourceOptions = upstreamNodes.map((node) => ({
    label: node.data.title || node.id,
    value: node.id,
  }));

  return (
    <div className="condition-rule-list">
      {rules.map((rule, index) => {
        const selectedSourceNodeId =
          rule.sourceNodeId || upstreamNodes[0]?.id || "";
        const fieldOptions = getConditionFieldOptions({
          upstreamNodes,
          outputs,
          tools,
          sourceNodeId: selectedSourceNodeId,
          currentPath: rule.path,
        });

        return (
          <div key={rule.id} className="condition-rule-item">
            <div className="condition-rule-header">
              <strong>Rule {index + 1}</strong>

              <button
                className="danger-btn-delete"
                disabled={rules.length <= 1}
                onClick={() => onChange(rules.filter((item) => item.id !== rule.id))}
              >
                Delete
              </button>
            </div>

            <SelectField
              label="Source Node"
              value={selectedSourceNodeId}
              onChange={(value) => {
                const nextFieldOptions = getConditionFieldOptions({
                  upstreamNodes,
                  outputs,
                  tools,
                  sourceNodeId: value,
                  currentPath: "",
                });

                onChange(
                  rules.map((item) =>
                    item.id === rule.id
                      ? {
                          ...item,
                          sourceNodeId: value,
                          path: nextFieldOptions[0]?.value || "",
                        }
                      : item,
                  ),
                );
              }}
              options={
                sourceOptions.length > 0
                  ? sourceOptions
                  : [{ label: "No upstream nodes", value: "" }]
              }
              disabled={sourceOptions.length === 0}
            />

            <SelectField
              label="Field"
              value={rule.path}
              onChange={(value) =>
                onChange(
                  rules.map((item) =>
                    item.id === rule.id
                      ? {
                          ...item,
                          sourceNodeId: selectedSourceNodeId,
                          path: value,
                        }
                      : item,
                  ),
                )
              }
              options={
                fieldOptions.length > 0
                  ? fieldOptions
                  : [{ label: "No fields yet", value: "" }]
              }
              disabled={fieldOptions.length === 0}
            />

            <details className="condition-manual-path">
              <summary>Advanced manual path</summary>
              <Field
                label="Path"
                value={rule.path}
                onChange={(value) =>
                  onChange(
                    rules.map((item) =>
                      item.id === rule.id
                        ? { ...item, sourceNodeId: undefined, path: value }
                        : item,
                    ),
                  )
                }
              />
            </details>

            <SelectField
              label="Operator"
              value={rule.operator}
              onChange={(value) =>
                onChange(
                  rules.map((item) =>
                    item.id === rule.id
                      ? {
                          ...item,
                          operator: value as ConditionRule["operator"],
                        }
                      : item,
                  ),
                )
              }
              options={CONDITION_OPERATOR_OPTIONS}
            />

            {!["exists", "not_exists", "truthy", "falsy"].includes(
              rule.operator,
            ) && (
              <Field
                label="Value"
                value={rule.value || ""}
                onChange={(value) =>
                  onChange(
                    rules.map((item) =>
                      item.id === rule.id ? { ...item, value } : item,
                    ),
                  )
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function ConfigPanel() {
  const { nodes, edges, outputs, selectedNodeId, updateNodeData } =
    useWorkflowStore();
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [toolsError, setToolsError] = useState("");

  useEffect(() => {
    let cancelled = false;

    fetchTools()
      .then((items) => {
        if (!cancelled) {
          setTools(items);
          setToolsError("");
        }
      })
      .catch((error: any) => {
        if (!cancelled) {
          setToolsError(error?.message || "Failed to load tools.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const selectedNode = useMemo(() => {
    return nodes.find((item) => item.id === selectedNodeId);
  }, [nodes, selectedNodeId]);

  useEffect(() => {
    if (
      !selectedNode ||
      selectedNode.type !== "llm" ||
      selectedNode.data.executionMode !== "structured_data" ||
      !selectedNode.data.targetToolName ||
      (selectedNode.data.extractFields || []).length > 0
    ) {
      return;
    }

    const targetTool = tools.find(
      (tool) => tool.name === selectedNode.data.targetToolName,
    );

    if (!targetTool) return;

    updateNodeData(selectedNode.id, {
      extractFields: createExtractFieldsFromToolParameters(
        targetTool.parameters,
      ),
    });
  }, [selectedNode, tools, updateNodeData]);

  if (!selectedNode) {
    return (
      <>
        <div className="panel">
          <h2>配置面板</h2>
          <div className="empty-state">请选择一个节点</div>
        </div>
      </>
    );
  }
  const handleChange = (
    field: string,
    value: string | number | boolean | ConditionRule[] | ExtractField[],
  ) => {
    updateNodeData(selectedNode.id, {
      [field]: value,
    });
  };
  const llmMode =
    selectedNode.type === "llm"
      ? selectedNode.data.executionMode || "chat"
      : null;
  const toolOptions = [
    { label: "Manual fields", value: "" },
    ...tools.map((tool) => ({
      label: tool.label || tool.name,
      value: tool.name,
    })),
  ];
  const conditionUpstreamNodes =
    selectedNode.type === "condition"
      ? edges
          .filter((edge) => edge.target === selectedNode.id)
          .map((edge) => nodes.find((node) => node.id === edge.source))
          .filter((node): node is WorkflowNode => Boolean(node))
      : [];

  return (
    <>
      <div className="panel">
        {" "}
        <h2>配置面板</h2> {/* 通用字段 */}{" "}
        <Field
          label="Title"
          value={selectedNode.data.title}
          onChange={(v) => handleChange("title", v)}
        />{" "}
        <Field
          label="Description"
          value={selectedNode.data.description || ""}
          onChange={(v) => handleChange("description", v)}
        />{" "}
        {/* Input Node */}{" "}
        {selectedNode.type === "input" && (
          <Field
            label="Input Text"
            value={selectedNode.data.defaultText}
            onChange={(v) => handleChange("defaultText", v)}
          />
        )}{" "}
        {/* LLM Node */}{" "}
        {selectedNode.type === "llm" && (
          <>
            <SelectField
              label="Execution Mode"
              value={llmMode || "chat"}
              onChange={(v) => {
                handleChange("executionMode", v);

                if (v === "chat") {
                  handleChange("responseFormat", "text");
                  handleChange("toolCallingEnabled", false);
                  handleChange("streamingEnabled", true);
                  handleChange("memoryEnabled", true);
                }

                if (v === "structured_data") {
                  handleChange("responseFormat", "json_object");
                  handleChange("toolCallingEnabled", false);
                  handleChange("streamingEnabled", false);
                  handleChange("temperature", 0.2);
                  handleChange("memoryEnabled", true);
                  handleChange(
                    "extractFields",
                    selectedNode.data.extractFields || [],
                  );
                }

                if (v === "agent") {
                  handleChange("responseFormat", "text");
                  handleChange("toolCallingEnabled", true);
                  handleChange("streamingEnabled", false);
                  handleChange("memoryEnabled", true);
                }
              }}
              options={[
                { label: "Chat", value: "chat" },
                { label: "Structured Data", value: "structured_data" },
                { label: "Agent", value: "agent" },
              ]}
            />

            <TextareaField
              label="System Prompt"
              value={selectedNode.data.systemPrompt}
              onChange={(v) => handleChange("systemPrompt", v)}
            />

            <TextareaField
              label="User Prompt"
              value={selectedNode.data.userPrompt}
              onChange={(v) => handleChange("userPrompt", v)}
            />

            {llmMode === "structured_data" && (
              <>
                <SelectField
                  label="Target Tool"
                  value={selectedNode.data.targetToolName || ""}
                  onChange={(value) => {
                    const targetTool = tools.find(
                      (tool) => tool.name === value,
                    );

                    updateNodeData(selectedNode.id, {
                      targetToolName: value,
                      extractFields: targetTool
                        ? createExtractFieldsFromToolParameters(
                            targetTool.parameters,
                          )
                        : selectedNode.data.extractFields || [],
                    });
                  }}
                  options={toolOptions}
                />

                {toolsError && <div className="validation-error">{toolsError}</div>}

                {selectedNode.data.targetToolName ? (
                  <div className="panel-tip">
                    Fields are generated automatically from the selected tool.
                  </div>
                ) : (
                  <StructuredFieldsEditor
                    fields={selectedNode.data.extractFields || []}
                    disabled={false}
                    onChange={(fields) => handleChange("extractFields", fields)}
                  />
                )}
              </>
            )}

            <SelectField
              label="Model"
              value={selectedNode.data.model}
              onChange={(v) => handleChange("model", v)}
              options={[
                { label: "DeepSeek V4 Flash", value: "deepseek-v4-flash" },
                { label: "DeepSeek V4 Pro", value: "deepseek-v4-pro" },
              ]}
            />

            <Field
              label="Temperature"
              type="number"
              value={selectedNode.data.temperature}
              onChange={(v) => handleChange("temperature", Number(v))}
            />

            <Field
              label="Max Tokens"
              type="number"
              value={selectedNode.data.maxTokens}
              onChange={(v) => handleChange("maxTokens", Number(v))}
            />

            {llmMode === "chat" && (
              <CheckboxField
                label="Streaming Enabled"
                checked={selectedNode.data.streamingEnabled}
                onChange={(v) => handleChange("streamingEnabled", v)}
              />
            )}

            {llmMode === "chat" && (
              <div className="panel-tip">
                Chat 模式用于普通文本生成，可以开启 Streaming。适合放在 workflow
                最后生成用户回答。
              </div>
            )}

            {llmMode === "structured_data" && (
              <div className="panel-tip">
                Structured Data 模式会输出 {"{ text, data }"}，适合连接 Tool
                节点。该模式强制关闭 Streaming。
              </div>
            )}

            {llmMode === "agent" && (
              <div className="panel-tip">
                Agent 模式会自动启用 Tool Calling，并关闭
                Streaming。模型会根据输入自行决定是否调用工具。
              </div>
            )}

            <CheckboxField
              label="Memory Enabled"
              checked={
                selectedNode.data.memoryEnabled ??
                selectedNode.data.executionMode !== "structured_data"
              }
              onChange={(v) => handleChange("memoryEnabled", v)}
            />

            {selectedNode.data.executionMode === "structured_data" && (
              <div className="panel-tip">
                Structured Data 模式默认不建议开启
                Memory，避免历史上下文污染参数抽取结果。
              </div>
            )}
          </>
        )}
        //agent模式下的循环次数
        {selectedNode.data.executionMode === "agent" && (
          <>
            <Field
              label="Agent Max Steps"
              type="number"
              value={
                typeof selectedNode.data.agentMaxSteps === "number"
                  ? selectedNode.data.agentMaxSteps
                  : 5
              }
              onChange={(v) => handleChange("agentMaxSteps", Number(v))}
            />

            <div className="panel-tip">
              Agent
              模式会进行多轮工具调用循环。每一轮模型可以选择调用工具，直到模型不再调用工具或达到最大步数。
            </div>
          </>
        )}
        {/* Tool Node */}{" "}
        {selectedNode.type === "tool" && (
          <>
            <SelectField
              label="Tool Name"
              value={selectedNode.data.toolName}
              onChange={(v) => {
                handleChange("toolName", v);

                if (v === "calculator") {
                  handleChange(
                    "argsTemplate",
                    `{
  "expression": "{{input}}"
}`,
                  );
                }

                if (v === "uppercase") {
                  handleChange(
                    "argsTemplate",
                    `{
  "text": "{{input}}"
}`,
                  );
                }

                if (v === "weather") {
                  handleChange(
                    "argsTemplate",
                    `{
  "city": "{{city}}",
  "forecastDays": 2
}`,
                  );
                }
              }}
              options={[
                { label: "Calculator", value: "calculator" },
                { label: "Uppercase", value: "uppercase" },
                { label: "Weather", value: "weather" },
              ]}
            />

            <div className="panel-tip">
              Tool arguments are read from upstream Structured Data params.
            </div>
          </>
        )}{" "}
        //condition Node
        {selectedNode.type === "condition" && (
          <>
            <SelectField
              label="Rule Mode"
              value={selectedNode.data.combinator}
              onChange={(v) => handleChange("combinator", v)}
              options={[
                { label: "All rules must match", value: "all" },
                { label: "Any rule matches", value: "any" },
              ]}
            />

            <ConditionRulesEditor
              rules={selectedNode.data.rules}
              upstreamNodes={conditionUpstreamNodes}
              outputs={outputs}
              tools={tools}
              onChange={(rules) => handleChange("rules", rules)}
            />

            <button
              className="secondary-btn"
              onClick={() => {
                const newRule: ConditionRule = {
                  id: `condition-rule-${Date.now()}-${Math.random()
                    .toString(16)
                    .slice(2)}`,
                  sourceNodeId: getConditionFieldOptions({
                    upstreamNodes: conditionUpstreamNodes,
                    outputs,
                    tools,
                    sourceNodeId: conditionUpstreamNodes[0]?.id,
                    currentPath: "",
                  })[0]?.value
                    ? conditionUpstreamNodes[0]?.id
                    : undefined,
                  path:
                    getConditionFieldOptions({
                      upstreamNodes: conditionUpstreamNodes,
                      outputs,
                      tools,
                      sourceNodeId: conditionUpstreamNodes[0]?.id,
                      currentPath: "",
                    })[0]?.value || "data",
                  operator: "exists",
                  value: "",
                };

                handleChange("rules", [...selectedNode.data.rules, newRule]);
              }}
            >
              添加规则
            </button>

            <div className="panel-tip">
              Condition Node 会根据上游输出判断 true / false
              分支。单上游可以直接写
              city、days.0.weather、days.0.precipitationProbability。多上游可以写
              inputs.0.data.city、inputs.1.data.result。
            </div>
          </>
        )}
        //human node
        {selectedNode.type === "human" && (
          <>
            <Field
              label="Approval Title"
              value={selectedNode.data.approvalTitle}
              onChange={(v) => handleChange("approvalTitle", v)}
            />

            <TextareaField
              label="Approval Description"
              value={selectedNode.data.approvalDescription}
              onChange={(v) => handleChange("approvalDescription", v)}
            />

            <Field
              label="Approval Timeout 秒"
              type="number"
              value={Math.round(
                Number(selectedNode.data.approvalTimeoutMs ?? 300000) / 1000,
              )}
              onChange={(v) =>
                handleChange("approvalTimeoutMs", Number(v) * 1000)
              }
            />

            <div className="panel-tip">
              Human Approval Node 会在 workflow
              执行到此节点时暂停，等待用户点击通过或拒绝。 通过后走 approved
              分支，拒绝后走 rejected 分支。
            </div>
          </>
        )}
      </div>
    </>
  );
}
