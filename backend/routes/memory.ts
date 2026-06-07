import { Router } from "express";
import {
  clearWorkflowMemory,
  createMemoryItem,
  deleteMemoryItem,
  listMemoryItems,
  updateMemoryItem,
  type MemoryRole,
} from "../services/memory.ts";

const router = Router();
const allowedRoles = new Set(["user", "assistant", "system"]);
//判断当前字符串是否是uuid格式
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}
//解析布尔值，将"true"和"false"字符串转换为布尔值
function parseBoolean(value: unknown) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return false;
}
//解析limit
function parseLimit(value: unknown) {
  const limit = Number(value ?? 50);

  if (!Number.isFinite(limit)) {
    return 50;
  }

  return limit;
}
//检验和转换tags
function normalizeTags(value: unknown) {
  //请求体里面没有tags字段，返回undefined
  if (value === undefined) return undefined;
  //tags不是数组 返回null
  if (!Array.isArray(value)) {
    return null;
  }
  //将tags转换成字符串数组
  return value.map((item) => String(item));
}

router.get("/", async (req, res) => {
  try {
    const workflowId = req.query.workflowId;

    if (!isUuid(workflowId)) {
      return res.status(400).json({
        error: "workflowId query is required and must be a UUID.",
      });
    }

    const memory = await listMemoryItems({
      workflowId,
      enabledOnly: parseBoolean(req.query.enabledOnly),
      limit: parseLimit(req.query.limit),
    });

    res.json({
      memory,
    });
  } catch (error: any) {
    console.error("[memory] list error:", error);

    res.status(500).json({
      error: error?.message || "Failed to list memory.",
    });
  }
});

router.post("/", async (req, res) => {
  try {
    const {
      workflowId,
      role,
      content,
      source = "manual",
      enabled = true,
      importance = 1,
      tags = [],
    } = req.body;

    if (!isUuid(workflowId)) {
      return res.status(400).json({
        error: "workflowId is required and must be a UUID.",
      });
    }

    if (!allowedRoles.has(role)) {
      return res.status(400).json({
        error: "role must be user, assistant, or system.",
      });
    }

    if (typeof content !== "string" || !content.trim()) {
      return res.status(400).json({
        error: "content is required and must be a non-empty string.",
      });
    }

    if (typeof source !== "string") {
      return res.status(400).json({
        error: "source must be a string.",
      });
    }

    if (typeof enabled !== "boolean") {
      return res.status(400).json({
        error: "enabled must be a boolean.",
      });
    }

    if (!Number.isFinite(Number(importance))) {
      return res.status(400).json({
        error: "importance must be a number.",
      });
    }

    const normalizedTags = normalizeTags(tags);

    if (normalizedTags === null) {
      return res.status(400).json({
        error: "tags must be an array.",
      });
    }

    const memoryItem = await createMemoryItem({
      workflowId,
      role: role as MemoryRole,
      content: content.trim(),
      source,
      enabled,
      importance: Number(importance),
      tags: normalizedTags,
    });

    res.status(201).json({
      memoryItem,
    });
  } catch (error: any) {
    console.error("[memory] create error:", error);

    res.status(500).json({
      error: error?.message || "Failed to create memory.",
    });
  }
});
//更新一条memory
router.patch("/:id", async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({
        error: "id must be a UUID.",
      });
    }

    const { content, enabled, importance, tags } = req.body;
    const normalizedTags = normalizeTags(tags);

    if (
      content !== undefined &&
      (typeof content !== "string" || !content.trim())
    ) {
      return res.status(400).json({
        error: "content must be a non-empty string.",
      });
    }

    if (enabled !== undefined && typeof enabled !== "boolean") {
      return res.status(400).json({
        error: "enabled must be a boolean.",
      });
    }

    if (importance !== undefined && !Number.isFinite(Number(importance))) {
      return res.status(400).json({
        error: "importance must be a number.",
      });
    }

    if (normalizedTags === null) {
      return res.status(400).json({
        error: "tags must be an array.",
      });
    }

    const memoryItem = await updateMemoryItem(req.params.id, {
      content: content === undefined ? undefined : content.trim(),
      enabled,
      importance: importance === undefined ? undefined : Number(importance),
      tags: normalizedTags,
    });

    if (!memoryItem) {
      return res.status(404).json({
        error: "Memory item not found.",
      });
    }

    res.json({
      memoryItem,
    });
  } catch (error: any) {
    console.error("[memory] update error:", error);

    res.status(500).json({
      error: error?.message || "Failed to update memory.",
    });
  }
});
//删除一条memory
router.delete("/:id", async (req, res) => {
  try {
    if (!isUuid(req.params.id)) {
      return res.status(400).json({
        error: "id must be a UUID.",
      });
    }

    const deleted = await deleteMemoryItem(req.params.id);

    if (!deleted) {
      return res.status(404).json({
        error: "Memory item not found.",
      });
    }

    res.json({
      ok: true,
    });
  } catch (error: any) {
    console.error("[memory] delete error:", error);

    res.status(500).json({
      error: error?.message || "Failed to delete memory.",
    });
  }
});
//清空某个workflow的所有memory
router.delete("/", async (req, res) => {
  try {
    const workflowId = req.query.workflowId;

    if (!isUuid(workflowId)) {
      return res.status(400).json({
        error: "workflowId query is required and must be a UUID.",
      });
    }

    const deletedCount = await clearWorkflowMemory(workflowId);

    res.json({
      ok: true,
      deletedCount,
    });
  } catch (error: any) {
    console.error("[memory] clear error:", error);

    res.status(500).json({
      error: error?.message || "Failed to clear memory.",
    });
  }
});

export default router;
