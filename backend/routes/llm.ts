import { Router } from "express";
import {
  DEEPSEEK_CONFIG,
  isSupportedDeepSeekModel,
} from "../config/deepseek.ts";
import {
  deepseekChat,
  deepseekChatStream,
  deepseekAgentChat,
} from "../services/deepseek/client.ts";
import { normalizeDeepSeekError } from "../services/deepseek/errors.ts";
import type { DeepSeekReasoningEffort } from "../services/deepseek/types.ts";

const router = Router();

function normalizeReasoningEffort(value: unknown): DeepSeekReasoningEffort {
  return value === "max" ? "max" : "high";
}

function normalizeResponseFormat(value: unknown): "text" | "json_object" {
  return value === "json_object" ? "json_object" : "text";
}

router.post("/", async (req, res) => {
  try {
    const {
      systemPrompt = "You are a helpful assistant.",
      userPrompt,
      model = DEEPSEEK_CONFIG.defaultModel,
      temperature = 0.7,
      thinkingEnabled = false,
      reasoningEffort = "high",
      maxTokens = 200,
      responseFormat = "text",
    } = req.body;

    if (!isSupportedDeepSeekModel(model)) {
      return res.status(400).json({
        error: `Unsupported model: ${model}`,
        code: "UNSUPPORTED_MODEL",
      });
    }

    const result = await deepseekChat({
      systemPrompt,
      userPrompt,
      model,
      temperature,
      thinkingEnabled: Boolean(thinkingEnabled),
      reasoningEffort: normalizeReasoningEffort(reasoningEffort),
      maxTokens,
      responseFormat: normalizeResponseFormat(responseFormat),
    });

    res.json({
      output: result.text,
      text: result.text,
      model: result.model,
      usage: result.usage,
      reasoningContent: result.reasoningContent,
      finishReason: result.finishReason,
    });
  } catch (error: any) {
    const normalizedError = normalizeDeepSeekError(error);

    console.error("LLM route error:", normalizedError);

    res.status(normalizedError.status).json({
      error: normalizedError.message,
      code: normalizedError.code,
      detail: normalizedError.detail,
    });
  }
});
router.post("/stream", async (req, res) => {
  try {
    const {
      systemPrompt = "You are a helpful assistant.",
      userPrompt,
      model = DEEPSEEK_CONFIG.defaultModel,
      temperature = 0.7,
      thinkingEnabled = false,
      reasoningEffort = "high",
      maxTokens = 1024,
      responseFormat = "text",
    } = req.body;

    if (!isSupportedDeepSeekModel(model)) {
      return res.status(400).json({
        error: `Unsupported model: ${model}`,
        code: "UNSUPPORTED_MODEL",
      });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (res.destroyed || res.writableEnded) return;

      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    // 先发一个连接成功事件，方便前端/终端确认 stream 已经打开
    writeEvent("open", {
      ok: true,
    });

    const stream = deepseekChatStream({
      systemPrompt,
      userPrompt,
      model,
      temperature,
      thinkingEnabled: Boolean(thinkingEnabled),
      reasoningEffort: normalizeReasoningEffort(reasoningEffort),
      maxTokens,
      responseFormat: normalizeResponseFormat(responseFormat),
    });

    for await (const event of stream) {
      if (res.destroyed || res.writableEnded) {
        break;
      }

      if (event.type === "delta") {
        writeEvent("delta", event);
      }

      if (event.type === "usage") {
        writeEvent("usage", event);
      }

      if (event.type === "done") {
        writeEvent("done", event);
      }
    }

    if (!res.destroyed && !res.writableEnded) {
      res.write("event: end\n");
      res.write("data: [DONE]\n\n");
      res.end();
    }
  } catch (error: any) {
    const normalizedError = normalizeDeepSeekError(error);

    if (!res.headersSent) {
      return res.status(normalizedError.status).json({
        error: normalizedError.message,
        code: normalizedError.code,
        detail: normalizedError.detail,
      });
    }

    if (!res.destroyed && !res.writableEnded) {
      res.write("event: error\n");
      res.write(
        `data: ${JSON.stringify({
          error: normalizedError.message,
          code: normalizedError.code,
          detail: normalizedError.detail,
        })}\n\n`,
      );
      res.end();
    }
  }
});

router.post("/agent", async (req, res) => {
  const abortController = new AbortController();

  const abortClientDisconnected = () => {
    if (!abortController.signal.aborted) {
      abortController.abort("client disconnected.");
    }
  };

  req.on("aborted", abortClientDisconnected);
  res.on("close", () => {
    if (!res.writableEnded) {
      abortClientDisconnected();
    }
  });

  try {
    const {
      systemPrompt = "You are a helpful assistant.",
      userPrompt,
      model = DEEPSEEK_CONFIG.defaultModel,
      temperature = 0.7,
      reasoningEffort = "high",
      maxTokens = 1024,
      responseFormat = "text",
      agentMaxSteps = 5,
    } = req.body;

    if (!isSupportedDeepSeekModel(model)) {
      return res.status(400).json({
        error: `Unsupported model: ${model}`,
        code: "UNSUPPORTED_MODEL",
      });
    }

    const result = await deepseekAgentChat(
      {
        systemPrompt,
        userPrompt,
        model,
        temperature,
        thinkingEnabled: false,
        reasoningEffort: normalizeReasoningEffort(reasoningEffort),
        maxTokens,
        responseFormat: normalizeResponseFormat(responseFormat),
        agentMaxSteps,
      },
      {
        signal: abortController.signal,
      },
    );

    res.json({
      output: result.text,
      text: result.text,
      model: result.model,
      usage: result.usage,
      reasoningContent: result.reasoningContent,
      finishReason: result.finishReason,
      toolCalls: result.toolCalls,
      stopReason: result.stopReason,
    });
  } catch (error: any) {
    const normalizedError = normalizeDeepSeekError(error);

    console.error("LLM agent route error:", normalizedError);

    res.status(normalizedError.status).json({
      error: normalizedError.message,
      code: normalizedError.code,
      detail: normalizedError.detail,
    });
  }
});

export default router;
