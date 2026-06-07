import { useState } from "react";
import ConfigPanel from "./components/ConfigPanel";
import NodePalette from "./components/NodePallette";
import FlowCanvas from "./components/FlowCanvas";
import ResultPanel from "./components/ResultPanel";
import MemoryPanel from "./components/MemoryPanel";
import RunhistoryPanel from "./components/RunhistoryPanel";

type LeftTab = "nodes" | "history";
type RightTab = "result" | "config" | "memory" | "runHistory";

export default function App() {
  const [leftTab, setLeftTab] = useState<LeftTab>("nodes");
  const [rightTab, setRightTab] = useState<RightTab>("result");

  return (
    <div className="app-shell">
      <aside className="left-sidebar">
        <div className="sidebar-tabs">
          <button
            className={leftTab === "nodes" ? "active" : ""}
            onClick={() => setLeftTab("nodes")}
          >
            节点
          </button>
          <button
            className={leftTab === "history" ? "active" : ""}
            onClick={() => setLeftTab("history")}
          >
            历史
          </button>
        </div>
        <NodePalette view={leftTab} />
      </aside>

      <main className="main-content">
        <div className="topbar">
          <div>
            <h1>AI Agent Workflow</h1>
          </div>
        </div>

        <FlowCanvas onNodeSelected={() => setRightTab("config")} />
      </main>

      <aside className="right-sidebar">
        <div className="sidebar-tabs">
          <button
            className={rightTab === "result" ? "active" : ""}
            onClick={() => setRightTab("result")}
          >
            运行结果
          </button>
          <button
            className={rightTab === "config" ? "active" : ""}
            onClick={() => setRightTab("config")}
          >
            配置
          </button>
          <button
            className={rightTab === "memory" ? "active" : ""}
            onClick={() => setRightTab("memory")}
          >
            Memory
          </button>
          <button
            className={rightTab === "runHistory" ? "active" : ""}
            onClick={() => setRightTab("runHistory")}
          >
            运行历史
          </button>
        </div>
        {rightTab === "result" && <ResultPanel />}
        {rightTab === "config" && <ConfigPanel />}
        {rightTab === "memory" && <MemoryPanel />}
        {rightTab === "runHistory" && <RunhistoryPanel />}
      </aside>
    </div>
  );
}
