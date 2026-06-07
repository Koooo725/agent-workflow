import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import llmRouter from "./routes/llm.ts";
import toolsRouter from "./routes/tools.ts";
import healthRouter from "./routes/health.ts";
import workflowRouter from "./routes/workflow.ts";
import workflowRunsRouter from "./routes/workflowRuns.ts";
import memoryRouter from "./routes/memory.ts";

dotenv.config();

if (!process.env.DEEPSEEK_API_KEY) {
  console.warn("[backend] WARNING: DEEPSEEK_API_KEY is not set in .env");
}

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// app.get("/health", (_req, res) => {
//   res.json({
//     ok: true,
//     service: "agent-workflow-api",
//     deepseekConfigured: Boolean(DEEPSEEK_CONFIG.apiKey),
//   });
// });

app.use("/health", healthRouter);
app.use("/llm", llmRouter);
app.use("/tools", toolsRouter);
app.use("/workflows", workflowRouter);
app.use("/workflow-runs", workflowRunsRouter);
app.use("/memory", memoryRouter);

const port = Number(process.env.PORT || 3001);

app.listen(port, () => {
  console.log(`API server is running on http://localhost:${port}`);
  console.log("Routes: GET /health, POST /llm,POST/tools/execute,/workflows");
});
