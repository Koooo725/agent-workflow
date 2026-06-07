import { buildAgentTraceSteps } from "../../runtime/trace";
import { getExecutionMode, getToolCalls } from "../../runtime/output";

interface AgentTracePanelProps {
  input?: unknown;
  output: unknown;
}

// function renderJson(value: unknown) {
//   if (value === undefined || value === null) return "无";

//   if (typeof value === "string") {
//     return value;
//   }

//   return JSON.stringify(value, null, 2);
// }

export default function AgentTracePanel({
  input,
  output,
}: AgentTracePanelProps) {
  const executionMode = getExecutionMode(output);
  const toolCalls = getToolCalls(output);

  // const [addedToolCallIds] = useState<Set<string>>(
  //   () => new Set(),
  // );

  // const addToolNodeFromCall = useWorkflowStore(
  //   (state) => state.addToolNodeFromCall,
  // );

  if (executionMode !== "agent" && toolCalls.length === 0) {
    return null;
  }

  const steps = buildAgentTraceSteps({
    input,
    output,
  });

  return (
    <details className="agent-trace" open>
      <summary>Agent 执行轨迹</summary>

      <div className="agent-trace-list">
        {steps.map((step, index) => {
          // const isAdded = addedToolCallIds.has(step.id);

          return (
            <div key={step.id} className={`agent-trace-step step-${step.type}`}>
              <div className="agent-trace-index">Step {index + 1}</div>

              <div className="agent-trace-content">
                <div className="agent-trace-title">{step.title}</div>

                {step.toolName && (
                  <div className="agent-trace-line">
                    <span>工具：</span>
                    <code>{step.toolName}</code>
                  </div>
                )}

                {/* {step.arguments !== undefined && (
                  <div className="agent-trace-block">
                    <span>参数</span>
                    <pre>{renderJson(step.arguments)}</pre>
                  </div>
                )} */}

                {/* {step.type === "tool_call" && step.toolName && (
                  <button
                    className="secondary-btn"
                    disabled={isAdded}
                    onClick={() => {
                      addToolNodeFromCall({
                        toolName: step.toolName!,
                        args:
                          step.arguments &&
                          typeof step.arguments === "object" &&
                          !Array.isArray(step.arguments)
                            ? (step.arguments as Record<string, unknown>)
                            : {},
                      });

                      setAddedToolCallIds((prev) => {
                        const next = new Set(prev);
                        next.add(step.id);
                        return next;
                      });
                    }}
                  >
                    {isAdded ? "已添加" : "添加为 Tool Node"}
                  </button>
                )} */}
                {/* 
                {step.result !== undefined && (
                  <div className="agent-trace-block">
                    <span>结果</span>
                    <pre>{renderJson(step.result)}</pre>
                  </div>
                )} */}

                {step.description && (
                  <div className="agent-trace-description">
                    {step.description}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </details>
  );
}
