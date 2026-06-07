export type DeepSeekModel = "deepseek-v4-flash" | "deepseek-v4-pro";
export type DeepSeekReasoningEffort = "high" | "max";
export type LLMResponseFormat = "text" | "json_object";

export interface CallLLMParams {
  systemPrompt: string;
  userPrompt: string;
  temperature: number;
  model: DeepSeekModel;
  thinkingEnabled: boolean;
  reasoningEffort: DeepSeekReasoningEffort;
  maxTokens: number;
  responseFormat: LLMResponseFormat;
  agentMaxSteps: number;
}

export interface CallLLMResult {
  text: string;
  model?: string;
  usage?: unknown;
  reasoningContent?: string | null;
  finishReason?: string | null;
}

export interface RequestOptions {
  signal?: AbortSignal;
}
function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("Request aborted");
  }
}

//生产环境时在env中配置API_BASE_URL，开发环境时默认使用localhost:3001
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3001";

//非流式输出
export async function callLLM(
  params: CallLLMParams,
  options: RequestOptions = {},
): Promise<CallLLMResult> {
  throwIfAborted(options.signal);

  const res = await fetch(`${API_BASE_URL}/llm`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
    signal: options.signal,
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || data?.detail || "LLM request failed");
  }

  return {
    //兜底
    text: data.text ?? data.output ?? "",
    model: data.model,
    usage: data.usage,
    reasoningContent: data.reasoningContent ?? null,
    finishReason: data.finishReason ?? null,
  };
}

//流式输出时
export interface CallLLMStreamHandlers {
  onToken?: (token: string) => void;
  onReasoningToken?: (token: string) => void;
  onUsage?: (usage: unknown) => void;
}

export async function callLLMStream(
  params: CallLLMParams,
  handlers: CallLLMStreamHandlers = {}, //流式过程中触发的回调函数
  options: RequestOptions = {},
): Promise<CallLLMResult> {
  throwIfAborted(options.signal);
  const res = await fetch(`${API_BASE_URL}/llm/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
    signal: options.signal,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || data?.detail || "LLM stream request failed");
  }

  //res.body是浏览器提供的readablestream 如果不存在说明浏览器不支持流式输出
  if (!res.body) {
    throw new Error("ReadableStream is not supported in this browser.");
  }

  //从响应流中一块一块的读取二进制数据 reader.read()方法
  const reader = res.body.getReader();
  //网络流里读出来的数据是二进制数据，需要使用textdecoder解码成文本
  const decoder = new TextDecoder("utf-8");

  let buffer = ""; //暂存还没有解析完的 SSE 文本。
  let text = ""; //用于累积最终正文。
  let reasoningContent = ""; //累计推理内容
  let usage: unknown = undefined; //保存token用量信息
  let model: string | undefined = undefined;
  let finishReason: string | null = null;

  //解析一个sse事件块
  const handleEventBlock = (block: string) => {
    throwIfAborted(options.signal);
    //按行拆分事件块
    const lines = block.split("\n").map((line) => line.trimEnd());

    //sse默认事件名是message
    let eventName = "message";
    const dataLines: string[] = [];

    //获取每个事件的名字和数据 并整合
    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      }

      if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trimStart());
      }
    }

    const rawData = dataLines.join("\n");

    //如果没有数据 不处理
    if (!rawData || rawData === "[DONE]") {
      return;
    }

    //这里把JSON字符串转换成对象
    const payload = JSON.parse(rawData);

    //处理delta事件
    if (eventName === "delta") {
      const token = payload.textDelta || "";
      const reasoningToken = payload.reasoningDelta || "";

      if (token) {
        text += token;
        handlers.onToken?.(token);
      }

      if (reasoningToken) {
        reasoningContent += reasoningToken;
        handlers.onReasoningToken?.(reasoningToken);
      }

      if (payload.model) {
        model = payload.model;
      }
    }

    if (eventName === "usage") {
      usage = payload.usage;
      handlers.onUsage?.(usage);
    }

    if (eventName === "done") {
      finishReason = payload.finishReason ?? null;
    }

    if (eventName === "error") {
      throw new Error(payload.error || "LLM stream failed");
    }
  };

  while (true) {
    throwIfAborted(options.signal);
    //读取一段流
    const { value, done } = await reader.read();

    if (done) break;

    //解码成字符串stream: true表示流式解码，防止中文字符在二进制分块中被截断导致乱码
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split("\n\n");
    //被 \n\n 分隔出来的前面几块，一定是完整 SSE 事件；最后一块因为后面没有确认性的 \n\n，所以先暂存到 buffer，等下一次数据来了再拼接。
    buffer = blocks.pop() ?? "";

    for (const block of blocks) {
      if (block.trim()) {
        handleEventBlock(block);
      }
    }
  }

  if (buffer.trim()) {
    handleEventBlock(buffer);
  }

  return {
    text,
    model,
    usage,
    reasoningContent: reasoningContent || null,
    finishReason,
  };
}

//调用Agent
export interface LLMToolCallRecord {
  id: string;
  round?: number;
  name: string;
  arguments: Record<string, unknown>;
  result?: unknown;
}

export interface CallLLMResult {
  text: string;
  model?: string;
  usage?: unknown;
  reasoningContent?: string | null;
  finishReason?: string | null;
  toolCalls?: LLMToolCallRecord[];
  stopReason?: string;
}

export async function callAgentLLM(
  params: CallLLMParams,
  options: RequestOptions = {},
): Promise<CallLLMResult> {
  throwIfAborted(options.signal);

  const res = await fetch(`${API_BASE_URL}/llm/agent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
    signal: options.signal,
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || data?.detail || "LLM agent request failed");
  }

  return {
    text: data.text ?? data.output ?? "",
    model: data.model,
    usage: data.usage,
    reasoningContent: data.reasoningContent ?? null,
    finishReason: data.finishReason ?? null,
    toolCalls: data.toolCalls ?? [],
    stopReason: data.stopReason ?? null,
  };
}
