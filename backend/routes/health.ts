import { Router } from "express";
import { checkDatabaseConnection } from "../db/pool.ts";
import { DEEPSEEK_CONFIG } from "../config/deepseek.ts";

const router = Router();

router.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "agent-workflow-api",
    deepseekConfigured: Boolean(DEEPSEEK_CONFIG.apiKey),
  });
});

router.get("/db", async (_req, res) => {
  try {
    const result = await checkDatabaseConnection();

    res.json({
      ok: true,
      database: "connected",
      now: result.now,
    });
  } catch (error: any) {
    res.status(500).json({
      ok: false,
      database: "disconnected",
      error: error?.message || "Database connection failed.",
    });
  }
});

export default router;
