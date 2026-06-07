import { useMemo, useState } from "react";
import { useWorkflowStore } from "../../store/workflow";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import AgentTracePanel from "../AgentTracePanel";
import MemoryPanel from "../MemoryPanel";

export default function ResultPanel() {
  const nodes = useWorkflowStore((state) => state.nodes);
  const nodeInputs = useWorkflowStore((state) => state.nodeInputs);
  const outputs = useWorkflowStore((state) => state.outputs);
  const isRunning = useWorkflowStore((state) => state.isRunning);
  const executionError = useWorkflowStore((state) => state.executionError);
  const executionLogs = useWorkflowStore((state) => state.executionLogs);
  const streamingOutputs = useWorkflowStore((state) => state.streamingOutputs);
  const nodeStatusMap = useWorkflowStore((state) => state.nodeStatusMap);
  const nodeDebugItems = useMemo(() => {
    return nodes
      .map((node) => {
        const input = nodeInputs[node.id];
        const output = outputs[node.id];
        const status = nodeStatusMap[node.id] || "idle";
        const lastLog = getLastLogForNode(executionLogs, node.id);

        return {
          nodeId: node.id,
          title: node.data.title,
          type: node.type,
          status,
          input,
          output,
          lastLog,
        };
      })
      .filter((item) => item.status !== "idle");
  }, [nodes, nodeInputs, outputs, nodeStatusMap, executionLogs]);

  //human node
  const pendingHumanActions = useWorkflowStore(
    (state) => state.pendingHumanActions,
  );
  const approveHumanAction = useWorkflowStore(
    (state) => state.approveHumanAction,
  );
  const rejectHumanAction = useWorkflowStore(
    (state) => state.rejectHumanAction,
  );

  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>(
    {},
  );

  function getDisplayText(output: unknown) {
    if (typeof output === "string") {
      return output;
    }

    if (output && typeof output === "object") {
      const value = output as any;

      if (typeof value.text === "string") {
        return value.text;
      }

      if (typeof value.output === "string") {
        return value.output;
      }
    }

    return JSON.stringify(output, null, 2);
  }
  function getToolCalls(output: unknown) {
    if (!output || typeof output !== "object") {
      return [];
    }

    const value = output as any;

    if (Array.isArray(value.meta?.toolCalls)) {
      return value.meta.toolCalls;
    }

    if (Array.isArray(value.data?.toolCalls)) {
      return value.data.toolCalls;
    }

    return [];
  }

  function safeJson(value: unknown) {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }

  function getOutputData(output: unknown) {
    if (!output || typeof output !== "object") {
      return undefined;
    }

    return (output as any).data;
  }

  function getOutputMeta(output: unknown) {
    if (!output || typeof output !== "object") {
      return undefined;
    }

    return (output as any).meta;
  }

  function getLastLogForNode(logs: typeof executionLogs, nodeId: string) {
    return [...logs].reverse().find((log) => log.nodeId === nodeId);
  }

  function getShortText(value: unknown, maxLength = 120) {
    const text = getDisplayText(value).replace(/\s+/g, " ").trim();

    if (text.length <= maxLength) {
      return text;
    }

    return `${text.slice(0, maxLength)}...`;
  }

  //从当前输出节点中获取上游的agent节点的id，但是默认output节点上游是angent节点
  function getAgentSourceNodeId(output: unknown) {
    if (!output || typeof output !== "object") {
      return null;
    }

    const value = output as any;

    if (typeof value.meta?.sourceNodeId === "string") {
      return value.meta.sourceNodeId;
    }
  }

  //既保存text也保留原始output
  const finalOutputs = useMemo(() => {
    return nodes
      .filter((node) => node.type === "output")
      .map((node) => {
        const output = outputs[node.id];

        const agentSourceNodeId = getAgentSourceNodeId(output);

        const traceInput =
          agentSourceNodeId && nodeInputs[agentSourceNodeId] !== undefined
            ? nodeInputs[agentSourceNodeId]
            : nodeInputs[node.id];

        return {
          nodeId: node.id,
          title: node.data.title,
          input: traceInput,
          output,
          text: getDisplayText(output),
          toolCalls: getToolCalls(output),
        };
      })
      .filter((item) => item.output !== undefined);
  }, [nodes, outputs, nodeInputs]);

  const streamingItems = useMemo(() => {
    return nodes
      .filter((node) => node.type === "llm")
      .map((node) => ({
        nodeId: node.id,
        title: node.data.title,
        text: streamingOutputs[node.id],
      }))
      .filter((item) => item.text);
  }, [nodes, streamingOutputs]);

  function ConditionDebug({ output }: { output: unknown }) {
    const data = getOutputData(output) as any;
    const meta = getOutputMeta(output) as any;

    const branch = meta?.conditionBranch || data?.branch;
    const matched = data?.matched;
    const evaluatedRules = Array.isArray(data?.evaluatedRules)
      ? data.evaluatedRules
      : [];

    if (!branch && evaluatedRules.length === 0) {
      return null;
    }

    return (
      <div className="node-debug-special">
        <div className="debug-row">
          <span>判断结果：</span>
          <strong>{String(matched)}</strong>
        </div>

        <div className="debug-row">
          <span>命中分支：</span>
          <code>{branch || "未知"}</code>
        </div>

        {evaluatedRules.length > 0 && (
          <div className="condition-debug-rules">
            {evaluatedRules.map((rule: any, index: number) => (
              <div key={rule.id || index} className="condition-debug-rule">
                <strong>Rule {index + 1}</strong>

                <div>
                  path: <code>{rule.path}</code>
                </div>
                <div>
                  operator: <code>{rule.operator}</code>
                </div>
                <div>
                  expected: <code>{safeJson(rule.expected)}</code>
                </div>
                <div>
                  actual: <code>{safeJson(rule.actual)}</code>
                </div>
                <div>
                  matched:{" "}
                  <strong
                    className={rule.matched ? "text-success" : "text-error"}
                  >
                    {String(rule.matched)}
                  </strong>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  function ToolDebug({ output }: { output: unknown }) {
    const data = getOutputData(output) as any;
    const meta = getOutputMeta(output) as any;

    const toolName = meta?.toolName;

    if (!toolName && data === undefined) {
      return null;
    }

    return (
      <div className="node-debug-special">
        {toolName && (
          <div className="debug-row">
            <span>工具：</span>
            <code>{toolName}</code>
          </div>
        )}

        {meta?.argsMode && (
          <div className="debug-row">
            <span>Args Mode:</span>
            <code>{meta.argsMode}</code>
          </div>
        )}

        {typeof meta?.validationPassed === "boolean" && (
          <div className="debug-row">
            <span>Validation:</span>
            <code>{meta.validationPassed ? "passed" : "failed"}</code>
          </div>
        )}

        {typeof meta?.durationMs === "number" && (
          <div className="debug-row">
            <span>Duration:</span>
            <code>{meta.durationMs}ms</code>
          </div>
        )}

        {meta?.args && (
          <details className="mini-debug">
            <summary>Tool Args</summary>
            <pre>{safeJson(meta.args)}</pre>
          </details>
        )}

        {typeof (output as any)?.text === "string" && (
          <div className="debug-row">
            <span>结果摘要：</span>
            <span>{getShortText(output)}</span>
          </div>
        )}
      </div>
    );
  }

  function LLMDebug({ output }: { output: unknown }) {
    const meta = getOutputMeta(output) as any;

    if (!meta) {
      return null;
    }

    return (
      <div className="node-debug-special">
        {meta.executionMode && (
          <div className="debug-row">
            <span>模式：</span>
            <code>{meta.executionMode}</code>
          </div>
        )}

        {meta.model && (
          <div className="debug-row">
            <span>模型：</span>
            <code>{meta.model}</code>
          </div>
        )}

        {meta.stopReason && (
          <div className="debug-row">
            <span>停止原因：</span>
            <code>{meta.stopReason}</code>
          </div>
        )}

        {meta.usage && (
          <details className="mini-debug">
            <summary>usage</summary>
            <pre>{safeJson(meta.usage)}</pre>
          </details>
        )}

        {typeof meta.memoryInjected === "boolean" && (
          <div className="debug-row">
            <span>Memory：</span>
            <code>{meta.memoryInjected ? "已注入" : "未注入"}</code>
          </div>
        )}

        {meta.memoryInjected && (
          <div className="debug-row">
            <span>Memory 数量：</span>
            <code>{String(meta.memoryItemCount ?? 0)}</code>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="panel result-panel">
      <h2>运行结果</h2>
      {pendingHumanActions.length > 0 && (
        <div className="human-approval-panel">
          <h3>等待人工确认</h3>

          {pendingHumanActions.map((action) => (
            <div key={action.id} className="human-approval-card">
              <div className="human-approval-title">{action.title}</div>

              {action.description && (
                <div className="human-approval-description">
                  {action.description}
                </div>
              )}

              <div className="human-approval-meta">
                节点：{action.nodeTitle}
              </div>

              <details className="debug-output" open>
                <summary>查看上游输入</summary>
                <pre>{JSON.stringify(action.input, null, 2)}</pre>
              </details>

              <textarea
                className="config-textarea"
                placeholder="拒绝原因，可选"
                value={rejectReasons[action.id] || ""}
                onChange={(e) => {
                  setRejectReasons((prev) => ({
                    ...prev,
                    [action.id]: e.target.value,
                  }));
                }}
              />

              <div className="human-approval-actions">
                <button
                  className="secondary-btn"
                  onClick={() => approveHumanAction(action.id)}
                >
                  通过
                </button>

                <button
                  className="danger-btn"
                  onClick={() =>
                    rejectHumanAction(action.id, rejectReasons[action.id])
                  }
                >
                  拒绝
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <MemoryPanel />

      {isRunning && <div className="empty-state">工作流运行中...</div>}

      {isRunning &&
        streamingItems.map((item) => (
          <div key={item.nodeId} className="runtime-result">
            <strong>{item.title} 正在生成</strong>
            <div className="result-markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {item.text}
              </ReactMarkdown>
            </div>
          </div>
        ))}

      {!isRunning && executionError && (
        <div className="validation-error">{executionError}</div>
      )}

      {!isRunning && !executionError && finalOutputs.length === 0 && (
        <div className="empty-state">暂无输出，请先运行工作流</div>
      )}

      {!isRunning &&
        !executionError &&
        finalOutputs.map((item) => (
          <div key={item.nodeId} className="runtime-result">
            <strong>{item.title}</strong>

            <div className="result-markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {item.text}
              </ReactMarkdown>
            </div>

            {item.toolCalls.length > 0 && (
              <details className="tool-calls">
                <summary>工具调用记录</summary>

                {item.toolCalls.map((toolCall: any, index: number) => (
                  <div key={toolCall.id || index} className="tool-call-item">
                    <div className="tool-call-name">
                      调用工具：{toolCall.name}
                    </div>

                    <div className="tool-call-block">
                      <span>参数</span>
                      <pre>{JSON.stringify(toolCall.arguments, null, 2)}</pre>
                    </div>

                    <div className="tool-call-block">
                      <span>结果</span>
                      <pre>{JSON.stringify(toolCall.result, null, 2)}</pre>
                    </div>
                  </div>
                ))}
              </details>
            )}

            <AgentTracePanel input={item.input} output={item.output} />

            {import.meta.env.DEV && (
              <details className="debug-output">
                <summary>Debug Output</summary>
                <pre>{JSON.stringify(item.output, null, 2)}</pre>
              </details>
            )}
          </div>
        ))}

      {executionLogs.length > 0 && (
        <details className="execution-logs">
          <summary>执行日志</summary>

          <div className="log-list">
            {executionLogs.map((log) => (
              <div key={log.id} className={`log-item log-${log.status}`}>
                <div className="log-title">
                  [{log.nodeType}] {log.nodeTitle}
                </div>
                <div className="log-message">{log.message}</div>
              </div>
            ))}
          </div>
        </details>
      )}

      {nodeDebugItems.length > 0 && (
        <details className="node-debug-panel">
          <summary>节点调试详情</summary>

          <div className="node-debug-list">
            {nodeDebugItems.map((item) => (
              <details
                key={item.nodeId}
                className={`node-debug-item debug-${item.status}`}
              >
                <summary>
                  <span>
                    [{item.type}] {item.title}
                  </span>
                  <span className={`debug-status status-${item.status}`}>
                    {item.status}
                  </span>
                </summary>

                {item.lastLog && (
                  <div className="debug-last-log">{item.lastLog.message}</div>
                )}

                {item.type === "llm" && <LLMDebug output={item.output} />}

                {item.type === "tool" && <ToolDebug output={item.output} />}

                {item.type === "condition" && (
                  <ConditionDebug output={item.output} />
                )}

                <div className="node-debug-section">
                  <strong>Input</strong>
                  {item.input === undefined ? (
                    <div className="debug-empty">无输入</div>
                  ) : (
                    <pre>{safeJson(item.input)}</pre>
                  )}
                </div>

                <div className="node-debug-section">
                  <strong>Output</strong>
                  {item.output === undefined ? (
                    <div className="debug-empty">暂无输出</div>
                  ) : (
                    <pre>{safeJson(item.output)}</pre>
                  )}
                </div>
              </details>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
