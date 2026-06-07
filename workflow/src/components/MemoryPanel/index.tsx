import { useEffect, useState } from "react";
import { useWorkflowStore } from "../../store/workflow";
import type { CandidateMemoryItem } from "../../types/workflow";

function formatDateTime(value: string | number) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString();
}

function getCandidateActionLabel(action: CandidateMemoryItem["action"]) {
  if (action === "update") return "更新";
  if (action === "disable") return "禁用";
  return "新增";
}

function getCandidateCategoryLabel(category: CandidateMemoryItem["category"]) {
  const labels: Record<CandidateMemoryItem["category"], string> = {
    style_preference: "回答风格",
    personal_preference: "个人偏好",
    scenario_preference: "场景偏好",
    constraint: "约束",
    default_rule: "默认规则",
  };

  return labels[category];
}

export default function MemoryPanel() {
  const currentWorkflowId = useWorkflowStore((state) => state.currentWorkflowId);
  const memory = useWorkflowStore((state) => state.memory);
  const candidateMemoryItems = useWorkflowStore(
    (state) => state.candidateMemoryItems,
  );
  const memoryEnabled = useWorkflowStore((state) => state.memoryEnabled);
  const setMemoryEnabled = useWorkflowStore((state) => state.setMemoryEnabled);
  const loadMemory = useWorkflowStore((state) => state.loadMemory);
  const addMemoryItem = useWorkflowStore((state) => state.addMemoryItem);
  const deleteMemoryItem = useWorkflowStore((state) => state.deleteMemoryItem);
  const toggleMemoryItem = useWorkflowStore((state) => state.toggleMemoryItem);
  const clearMemory = useWorkflowStore((state) => state.clearMemory);
  const confirmCandidateMemory = useWorkflowStore(
    (state) => state.confirmCandidateMemory,
  );
  const ignoreCandidateMemory = useWorkflowStore(
    (state) => state.ignoreCandidateMemory,
  );
  const clearCandidateMemory = useWorkflowStore(
    (state) => state.clearCandidateMemory,
  );
  const [newMemoryContent, setNewMemoryContent] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadMemory().catch((loadError: any) => {
      setError(loadError?.message || "加载 Memory 失败。");
    });
  }, [currentWorkflowId, loadMemory]);

  const handleAddMemory = async () => {
    const content = newMemoryContent.trim();

    if (!content) {
      setError("Memory 内容不能为空。");
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      await addMemoryItem({
        role: "system",
        content,
        source: "manual",
        enabled: true,
        importance: 1,
        tags: [],
      });
      setNewMemoryContent("");
    } catch (saveError: any) {
      setError(saveError?.message || "添加 Memory 失败。");
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearMemory = async () => {
    setError(null);

    try {
      await clearMemory();
    } catch (clearError: any) {
      setError(clearError?.message || "清空 Memory 失败。");
    }
  };

  const handleConfirmCandidate = async (candidateId: string) => {
    setError(null);

    try {
      await confirmCandidateMemory(candidateId);
    } catch (confirmError: any) {
      setError(confirmError?.message || "应用候选记忆失败。");
    }
  };

  return (
    <details className="memory-panel" open={candidateMemoryItems.length > 0}>
      <summary>
        {candidateMemoryItems.length > 0 ? "Memory（有候选记忆）" : "Memory"}
      </summary>

      <label className="memory-toggle">
        <input
          type="checkbox"
          checked={memoryEnabled}
          onChange={(event) => setMemoryEnabled(event.target.checked)}
        />
        启用 Saved Memory 注入
      </label>

      {!currentWorkflowId && (
        <div className="empty-state">
          请先保存 workflow，Memory 会绑定到已保存的 workflow。
        </div>
      )}

      {error && <div className="validation-error">{error}</div>}

      {currentWorkflowId && (
        <>
          <section className="candidate-memory-section">
            <div className="memory-section-header">
              <h3 className="sub-title">候选记忆</h3>
              {candidateMemoryItems.length > 0 && (
                <button className="danger-btn" onClick={clearCandidateMemory}>
                  清空候选
                </button>
              )}
            </div>

            <div className="panel-tip">
              这些内容来自本次运行，只有点击加入后才会保存到当前 workflow 的
              Memory，并在后续运行中可能注入 LLM。
            </div>

            {candidateMemoryItems.length === 0 && (
              <div className="empty-state">暂无候选记忆。</div>
            )}

            {candidateMemoryItems.length > 0 && (
              <div className="candidate-memory-list">
                {candidateMemoryItems.map((candidate) => (
                  <div key={candidate.id} className="candidate-memory-item">
                    <div className="candidate-memory-tags">
                      <span>{getCandidateActionLabel(candidate.action)}</span>
                      <span>{getCandidateCategoryLabel(candidate.category)}</span>
                    </div>

                    <div className="memory-content">{candidate.content}</div>
                    <div className="candidate-memory-reason">
                      {candidate.reason}
                    </div>
                    <div className="candidate-memory-score">
                      重要度：{candidate.score}
                    </div>
                    <div className="candidate-memory-actions">
                      <button
                        className="secondary-btn"
                        onClick={() => void handleConfirmCandidate(candidate.id)}
                      >
                        {candidate.action === "create"
                          ? "加入 Memory"
                          : "应用变更"}
                      </button>
                      <button
                        className="danger-btn"
                        onClick={() => ignoreCandidateMemory(candidate.id)}
                      >
                        忽略
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="saved-memory-section">
            <h3 className="sub-title">已保存 Memory</h3>

            <div className="memory-add-box">
              <textarea
                className="config-textarea"
                placeholder="添加一条 system memory"
                value={newMemoryContent}
                onChange={(event) => setNewMemoryContent(event.target.value)}
              />
              <button
                className="secondary-btn"
                disabled={isSaving}
                onClick={handleAddMemory}
              >
                {isSaving ? "添加中..." : "添加 system memory"}
              </button>
            </div>

            <div className="memory-actions">
              <button
                className="danger-btn"
                disabled={memory.length === 0}
                onClick={handleClearMemory}
              >
                清空当前 workflow memory
              </button>
            </div>

            {memory.length === 0 && (
              <div className="empty-state">当前 workflow 暂无 Saved Memory。</div>
            )}

            {memory.length > 0 && (
              <div className="memory-list">
                {memory.map((item) => (
                  <div key={item.id} className="memory-item">
                    <div className="memory-meta">
                      <strong>{item.role}</strong>
                      <span>{formatDateTime(item.createdAt)}</span>
                      <span>{item.enabled ? "已启用" : "已禁用"}</span>
                    </div>

                    <div className="memory-content">{item.content}</div>

                    <div className="memory-actions">
                      <button
                        className="secondary-btn"
                        onClick={() =>
                          void toggleMemoryItem(item.id, !item.enabled).catch(
                            (toggleError: any) => {
                              setError(
                                toggleError?.message || "更新 Memory 失败。",
                              );
                            },
                          )
                        }
                      >
                        {item.enabled ? "禁用" : "启用"}
                      </button>
                      <button
                        className="danger-btn"
                        onClick={() =>
                          void deleteMemoryItem(item.id).catch(
                            (deleteError: any) => {
                              setError(
                                deleteError?.message || "删除 Memory 失败。",
                              );
                            },
                          )
                        }
                      >
                        删除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </details>
  );
}
