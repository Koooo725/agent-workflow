import { Router } from "express";
import {
  completeWorkflowRun,
  createNodeRun,
  createWorkflowRun,
  getWorkflowRunDetail,
  listWorkflowRuns,
} from "../services/workflowRuns.ts";

const router = Router();

router.post("/", async (req, res) => {
  try {
    const { workflowId, inputText = "" } = req.body;

    if (!workflowId || typeof workflowId !== "string") {
      return res.status(400).json({
        error: "workflowId is required and must be a string.",
      });
    }

    const run = await createWorkflowRun({
      workflowId,
      inputText,
    });

    res.status(201).json({
      run,
    });
  } catch (error: any) {
    console.error("[workflow-runs] create error:", error);

    res.status(500).json({
      error: error?.message || "Failed to create workflow run.",
    });
  }
});

router.get("/", async (req, res) => {
  try {
    const workflowId = req.query.workflowId;

    if (!workflowId || typeof workflowId !== "string") {
      return res.status(400).json({
        error: "workflowId query is required.",
      });
    }

    const runs = await listWorkflowRuns(workflowId);

    res.json({
      runs,
    });
  } catch (error: any) {
    console.error("[workflow-runs] list error:", error);

    res.status(500).json({
      error: error?.message || "Failed to list workflow runs.",
    });
  }
});

router.get("/:runId", async (req, res) => {
  try {
    const detail = await getWorkflowRunDetail(req.params.runId);

    if (!detail) {
      return res.status(404).json({
        error: "Workflow run not found.",
      });
    }

    res.json(detail);
  } catch (error: any) {
    console.error("[workflow-runs] detail error:", error);

    res.status(500).json({
      error: error?.message || "Failed to get workflow run detail.",
    });
  }
});

router.post("/:runId/node-runs", async (req, res) => {
  try {
    const {
      nodeId,
      nodeType,
      nodeTitle,
      status,
      input,
      output,
      error = "",
      durationMs,
    } = req.body;

    if (!nodeId || typeof nodeId !== "string") {
      return res.status(400).json({
        error: "nodeId is required.",
      });
    }

    if (!nodeType || typeof nodeType !== "string") {
      return res.status(400).json({
        error: "nodeType is required.",
      });
    }

    if (!nodeTitle || typeof nodeTitle !== "string") {
      return res.status(400).json({
        error: "nodeTitle is required.",
      });
    }

    if (
      !["running", "waiting", "success", "error", "skipped"].includes(status)
    ) {
      return res.status(400).json({
        error: "Invalid node run status.",
      });
    }

    const nodeRun = await createNodeRun({
      runId: req.params.runId,
      nodeId,
      nodeType,
      nodeTitle,
      status,
      input,
      output,
      error,
      durationMs,
    });

    res.status(201).json({
      nodeRun,
    });
  } catch (error: any) {
    console.error("[workflow-runs] create node run error:", error);

    res.status(500).json({
      error: error?.message || "Failed to create node run.",
    });
  }
});

router.patch("/:runId/complete", async (req, res) => {
  try {
    const { status, finalText = "", error = "", durationMs } = req.body;

    if (!["success", "error", "cancelled"].includes(status)) {
      return res.status(400).json({
        error: "status must be success, error, or cancelled.",
      });
    }

    const run = await completeWorkflowRun({
      runId: req.params.runId,
      status,
      finalText,
      error,
      durationMs,
    });

    if (!run) {
      return res.status(404).json({
        error: "Workflow run not found.",
      });
    }

    res.json({
      run,
    });
  } catch (error: any) {
    console.error("[workflow-runs] complete error:", error);

    res.status(500).json({
      error: error?.message || "Failed to complete workflow run.",
    });
  }
});

export default router;
