import { Router } from "express";
import { executeToolByName, getToolList } from "../services/tools/registry.ts";

const router = Router();

router.get("/", (_req, res) => {
  res.json({
    tools: getToolList(),
  });
});

router.post("/execute", async (req, res) => {
  try {
    const { toolName, args = {} } = req.body;

    if (!toolName || typeof toolName !== "string") {
      return res.status(400).json({
        error: "toolName is required and must be a string.",
      });
    }

    const result = await executeToolByName(toolName, args);

    res.json({
      text: result.text,
      data: result.data,
      meta: result.meta,
      raw: result.raw,
    });
  } catch (error: any) {
    const message = error?.message || "Tool execution failed.";

    if (
      message.startsWith("Tool 参数校验失败") ||
      message.startsWith("Unknown tool")
    ) {
      return res.status(400).json({
        error: message,
      });
    }

    res.status(500).json({
      error: message,
    });
  }
});

export default router;
