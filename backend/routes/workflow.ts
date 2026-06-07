import { Router } from "express";
import {
  createWorkflow,
  deleteWorkflow,
  getWorkflowById,
  listWorkflows,
  updateWorkflow,
} from "../services/workflows.ts";

//创建router实例，后面再这个router上注册接口
const router = Router();

//校验前端传来的请求体格式是否正确
function validateWorkflowPayload(body: any) {
  const errors: string[] = [];

  if (!body.name || typeof body.name !== "string") {
    errors.push("name is required and must be a string.");
  }

  if (!Array.isArray(body.nodes)) {
    errors.push("nodes is required and must be an array.");
  }

  if (!Array.isArray(body.edges)) {
    errors.push("edges is required and must be an array.");
  }

  if (body.description !== undefined && typeof body.description !== "string") {
    errors.push("description must be a string.");
  }

  //如果返回的空数组 说明参数合法
  return errors;
}

router.get("/", async (_req, res) => {
  try {
    const workflows = await listWorkflows();

    res.json({
      workflows,
    });
  } catch (error: any) {
    console.error("[workflows] list error:", error);

    res.status(500).json({
      error: error?.message || "Failed to list workflows.",
    });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const workflow = await getWorkflowById(req.params.id);

    if (!workflow) {
      return res.status(404).json({
        error: "Workflow not found.",
      });
    }

    res.json({
      workflow,
    });
  } catch (error: any) {
    console.error("[workflows] get error:", error);

    res.status(500).json({
      error: error?.message || "Failed to get workflow.",
    });
  }
});

//创建新的workflow
router.post("/", async (req, res) => {
  try {
    const errors = validateWorkflowPayload(req.body);

    if (errors.length > 0) {
      return res.status(400).json({
        error: "Invalid workflow payload.",
        details: errors,
      });
    }

    const workflow = await createWorkflow({
      name: req.body.name,
      description: req.body.description || "",
      nodes: req.body.nodes,
      edges: req.body.edges,
    });

    res.status(201).json({
      workflow,
    });
  } catch (error: any) {
    console.error("[workflows] create error:", error);

    res.status(500).json({
      error: error?.message || "Failed to create workflow.",
    });
  }
});

router.put("/:id", async (req, res) => {
  try {
    const errors = validateWorkflowPayload(req.body);

    if (errors.length > 0) {
      return res.status(400).json({
        error: "Invalid workflow payload.",
        details: errors,
      });
    }

    const workflow = await updateWorkflow(req.params.id, {
      name: req.body.name,
      description: req.body.description || "",
      nodes: req.body.nodes,
      edges: req.body.edges,
    });

    if (!workflow) {
      return res.status(404).json({
        error: "Workflow not found.",
      });
    }

    res.json({
      workflow,
    });
  } catch (error: any) {
    console.error("[workflows] update error:", error);

    res.status(500).json({
      error: error?.message || "Failed to update workflow.",
    });
  }
});

router.delete("/:id", async (req, res) => {
  try {
    const deleted = await deleteWorkflow(req.params.id);

    if (!deleted) {
      return res.status(404).json({
        error: "Workflow not found.",
      });
    }

    res.json({
      ok: true,
    });
  } catch (error: any) {
    console.error("[workflows] delete error:", error);

    res.status(500).json({
      error: error?.message || "Failed to delete workflow.",
    });
  }
});

export default router;
