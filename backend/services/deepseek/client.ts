import OpenAI from "openai";
import {
  DEEPSEEK_CONFIG,
  isSupportedDeepSeekModel,
} from "../../config/deepseek.ts";
import type {
  DeepSeekAgentOutput,
  DeepSeekChatInput,
  DeepSeekChatOutput,
  DeepSeekStreamEvent,
  DeepSeekToolCallRecord,
} from "./types.ts";
import { executeToolByName, getToolDefinitions } from "../tools/registry.ts";
import { arrayBuffer } from "node:stream/consumers";
import { get } from "node:http";

function normalizeAgentMaxSteps(value: unknown) {
  const n = Number(value);

  if (!Number.isFinite(n)) return 5;
  if (n < 1) return 1;
  if (n > 10) return 10;

  return Math.floor(n);
}

function safeParseToolArgument(raw:string|undefined):Record<string,unknown>{
  if(!raw) return {}

  try{
    const parsed = JSON.parse(raw);

    if(parsed && typeof parsed === "object"&&!Array.isArray(parsed)){
      return parsed as Record<string,unknown>;
    }

    return {}
  }catch{
    return {}
  }
}

function getAbortMessage(signal?:AbortSignal){
  if(!signal?.aborted){
    return null
  }

  const reason = signal.reason

  if(typeof reason ==='string'){
    return reason
  }

  if(reason instanceof Error){
    return reason.message
  }

  return "Agent execution aborted."
}

function throwIfAborted(signal?:AbortSignal){
  const message =getAbortMessage(signal)

  if(message){
    throw Object.assign(new Error(message),{
      status:499,
      code:"ABORTED",
    })
  }
}

export async function* deepseekChatStream(
  input: DeepSeekChatInput,
): AsyncGenerator<DeepSeekStreamEvent> {
  if (!isSupportedDeepSeekModel(input.model)) {
    throw Object.assign(new Error(`Unsupported model: ${input.model}`), {
      status: 400,
    });
  }

  if (!input.userPrompt || typeof input.userPrompt !== "string") {
    throw Object.assign(
      new Error("userPrompt is required and must be a string."),
      {
        status: 400,
      },
    );
  }

  const stream = await client.chat.completions.create({
    model: input.model,
    messages: [
      {
        role: "system",
        content: input.systemPrompt || "You are a helpful assistant.",
      },
      {
        role: "user",
        content: input.userPrompt,
      },
    ],
    temperature: normalizeTemperature(input.temperature),
    max_tokens: normalizeMaxTokens(input.maxTokens),
    reasoning_effort: input.reasoningEffort,
    response_format: {
      type: input.responseFormat || "text",
    },
    stream: true,
    stream_options: {
      include_usage: true,
    },
    extra_body: {
      thinking: {
        type: input.thinkingEnabled ? "enabled" : "disabled",
      },
    },
  } as any);

  for await (const chunk of stream as any) {
    const choice = chunk.choices?.[0];
    const delta = choice?.delta || {};

    const textDelta = delta.content || "";
    const reasoningDelta = delta.reasoning_content || "";

    //如果有文本或者推理内容，yield一个事件（先把这一段数据交给调用方，然后函数继续等待下一段流式数据）
    if (textDelta || reasoningDelta) {
      yield {
        type: "delta",
        textDelta,
        reasoningDelta,
        model: chunk.model,
      };
    }

    if (chunk.usage) {
      yield {
        type: "usage",
        usage: chunk.usage,
      };
    }

    if (choice?.finish_reason) {
      yield {
        type: "done",
        finishReason: choice.finish_reason,
      };
    }
  }
}

const client = new OpenAI({
  apiKey: DEEPSEEK_CONFIG.apiKey,
  baseURL: DEEPSEEK_CONFIG.baseURL,
});

function assertDeepSeekConfig() {
  if (!DEEPSEEK_CONFIG.apiKey) {
    throw Object.assign(new Error("Missing DEEPSEEK_API_KEY"), {
      status: 401,
    });
  }
}

function normalizeTemperature(value: unknown) {
  const n = Number(value);

  if (!Number.isFinite(n)) return 0.7;
  if (n < 0) return 0;
  if (n > 2) return 2;

  return n;
}

function normalizeMaxTokens(value: unknown) {
  const n = Number(value);

  if (!Number.isFinite(n)) return 1024;
  if (n < 1) return 1;

  return Math.floor(n);
}

export async function deepseekChat(
  input: DeepSeekChatInput,
): Promise<DeepSeekChatOutput> {
  assertDeepSeekConfig();

  if (!isSupportedDeepSeekModel(input.model)) {
    throw Object.assign(new Error(`Unsupported model: ${input.model}`), {
      status: 400,
    });
  }

  if (!input.userPrompt || typeof input.userPrompt !== "string") {
    throw Object.assign(
      new Error("userPrompt is required and must be a string."),
      {
        status: 400,
      },
    );
  }

  const response = await client.chat.completions.create({
    model: input.model,
    messages: [
      {
        role: "system",
        content: input.systemPrompt || "You are a helpful assistant.",
      },
      {
        role: "user",
        content: input.userPrompt,
      },
    ],
    temperature: normalizeTemperature(input.temperature),
    max_tokens: normalizeMaxTokens(input.maxTokens),
    reasoning_effort: input.reasoningEffort,
    response_format: {
      type: input.responseFormat || "text",
    },
    // 当前 OpenAI SDK 类型可能没及时包含 DeepSeek 的 thinking 字段，
    // 所以用 extra_body 更稳。
    extra_body: {
      thinking: {
        type: input.thinkingEnabled ? "enabled" : "disabled",
      },
    },
  } as any);

  const choice = response.choices[0];
  const message = choice?.message as any;

  return {
    text: message?.content ?? "",
    model: response.model,
    usage: response.usage as any,
    reasoningContent: message?.reasoning_content ?? null,
    finishReason: choice?.finish_reason ?? null,
  };
}

//将LLM Node传来的JSON 转化成对象
function safeParseToolArguments(
  raw: string | undefined,
): Record<string, unknown> {
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw);

    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, unknown>;
    }

    return {};
  } catch {
    return {};
  }
}

//实现带Tool calling能力的DS调用流程
export async function deepseekAgentChat(
  input: DeepSeekChatInput,
  options:{
    signal?:AbortSignal
  }={}
): Promise<DeepSeekAgentOutput> {
  //检查配置
  assertDeepSeekConfig();

  if (!isSupportedDeepSeekModel(input.model)) {
    throw Object.assign(new Error(`Unsupported model: ${input.model}`), {
      status: 400,
    });
  }

  if (!input.userPrompt || typeof input.userPrompt !== "string") {
    throw Object.assign(
      new Error("userPrompt is required and must be a string."),
      {
        status: 400,
      },
    );
  }

  //最多允许调用几轮工具
  const maxSteps=normalizeAgentMaxSteps(input.agentMaxSteps) as number
  //获取工具数组
  const tools = getToolDefinitions();
  //记录本次调用了什么tool 参数结果
  const toolCalls: DeepSeekToolCallRecord[] = [];

  //初始化message 作为对话上下文传给llm
  const messages: any[] = [
    {
      role: "system",
      content: input.systemPrompt || "You are a helpful assistant.",
    },
    {
      role: "user",
      content: input.userPrompt,
    },
  ];

  //保存最后一轮的模型信息
  let lastModel: string | undefined;
  let lastUsage: any = undefined;
  let lastFinishReason: string | null = null;
  let lastReasoningContent: string | null = null;


  for (let round = 1; round <= maxSteps; round += 1) {
    //开始前先检查时候取消
    throwIfAborted(options.signal);

    const response = await client.chat.completions.create(
      {
        model: input.model,
        messages,
        tools,
        tool_choice: "auto",
        temperature: normalizeTemperature(input.temperature),
        max_tokens: normalizeMaxTokens(input.maxTokens),
        response_format: {
          type: input.responseFormat || "text",
        },

        // Agent Loop MVP：强制关闭 thinking，避免多轮 reasoning_content 回传复杂化。
        extra_body: {
          thinking: {
            type: "disabled",
          },
        },
      } as any,
      {
        signal: options.signal,
      } as any,
    );

    //防止用户在请求返回之后取消
    throwIfAborted(options.signal);

    const choice = response.choices[0];
    const assistantMessage = choice?.message as any;
    const responseToolCalls = assistantMessage?.tool_calls || [];

    lastModel = response.model;
    lastUsage = response.usage as any;
    lastFinishReason = choice?.finish_reason ?? null;
    lastReasoningContent = assistantMessage?.reasoning_content ?? null;

    // 没有 tool_calls，说明模型已经给出最终回答
    if (!responseToolCalls.length) {
      return {
        text: assistantMessage?.content ?? "",
        model: response.model,
        usage: response.usage as any,
        reasoningContent: assistantMessage?.reasoning_content ?? null,
        finishReason: choice?.finish_reason ?? null,
        toolCalls,
        stopReason: "final_answer",
      };
    }

    const assistantHistoryMessage: any = {
      role: "assistant",
      content: assistantMessage?.content ?? "",
      tool_calls: responseToolCalls,
    };

    if (typeof assistantMessage?.reasoning_content === "string") {
      assistantHistoryMessage.reasoning_content =
        assistantMessage.reasoning_content;
    }

    messages.push(assistantHistoryMessage);

    //遍历每一个toolcall 创建toolcall记录
    for (const toolCall of responseToolCalls) {
      throwIfAborted(options.signal);

      const name = String(toolCall.function?.name || "");
      const args = safeParseToolArguments(toolCall.function?.arguments);

      const record: DeepSeekToolCallRecord = {
        id: toolCall.id,
        round,
        name,
        arguments: args,
      };

      try {
        //执行toolcall
        const result = await executeToolByName(name, args);

        record.result = result;

        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result),
        });
      } catch (error: any) {
        const errorResult = {
          text: error?.message || "Tool execution failed.",
          data: null,
          error: true,
        };

        record.result = errorResult;

        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(errorResult),
        });
      }

      toolCalls.push(record);
    }
  }

   // 达到 maxSteps 后，再让模型基于已有工具结果收束成最终回答
   throwIfAborted(options.signal);

   messages.push({
     role: "system",
     content:
       "你已经达到最大工具调用轮数。请不要继续调用工具，请基于已有信息生成最终回答。",
   });

   const finalResponse = await client.chat.completions.create(
    {
      model: input.model,
      messages,
      tools,
      tool_choice: "none",
      temperature: normalizeTemperature(input.temperature),
      max_tokens: normalizeMaxTokens(input.maxTokens),
      response_format: {
        type: input.responseFormat || "text",
      },
      reasoning_effort: input.reasoningEffort,
      extra_body: {
        thinking: {
          type: "disabled",
        },
      },
    } as any,
    {
      signal: options.signal,
    } as any,

    
  );
  const finalChoice = finalResponse.choices[0];
  const finalMessage = finalChoice?.message as any;
  
  return {
    text: finalMessage?.content ?? "",
    model: finalResponse.model || lastModel,
    usage: finalResponse.usage || lastUsage,
    reasoningContent:
      finalMessage?.reasoning_content ?? lastReasoningContent ?? null,
    finishReason: finalChoice?.finish_reason ?? lastFinishReason ?? null,
    toolCalls,
    stopReason: "max_steps",
  };

  




  // //第一次调用 让LLM 决定要不要调用工具
  // const firstResponse = await client.chat.completions.create({
  //   model: input.model,
  //   messages,
  //   //tools工具数组传给LLM
  //   tools,
  //   //让llm自动决定是否需要调用工具
  //   tool_choice: "auto",
  //   temperature: normalizeTemperature(input.temperature),
  //   max_tokens: normalizeMaxTokens(input.maxTokens),
  //   response_format: {
  //     type: input.responseFormat || "text",
  //   },
  //   reasoning_effort: input.reasoningEffort,

  //   // Day 7 MVP：Tool Calling 先强制关闭 thinking，避免 reasoning_content 多轮回传复杂度。
  //   extra_body: {
  //     thinking: {
  //       type: "disabled",
  //     },
  //   },
  // } as any);

  // const firstChoice = firstResponse.choices[0];
  // const assistantMessage = firstChoice?.message as any;
  // const responseToolCalls = assistantMessage?.tool_calls || [];

  // //如果没有LLM 调用工具 则直接返回结果
  // if (!responseToolCalls.length) {
  //   return {
  //     text: assistantMessage?.content ?? "",
  //     model: firstResponse.model,
  //     usage: firstResponse.usage as any,
  //     reasoningContent: assistantMessage?.reasoning_content ?? null,
  //     finishReason: firstChoice?.finish_reason ?? null,
  //     toolCalls,
  //   };
  // }

  // //如果有Tool  请求 则push进message中，作为上下文传给第二次LLM执行
  // const assistantHistoryMessage: any = {
  //   role: "assistant",
  //   content: assistantMessage?.content ?? "",
  //   tool_calls: responseToolCalls,
  // };

  // if (typeof assistantMessage?.reasoning_content === "string") {
  //   assistantHistoryMessage.reasoning_content =
  //     assistantMessage.reasoning_content;
  // }

  // messages.push(assistantHistoryMessage);

  // //调用模型请求的工具调用
  // for (const toolCall of responseToolCalls) {
  //   const name = toolCall.function?.name;
  //   const args = safeParseToolArguments(toolCall.function?.arguments);

  //   //创建工具调用记录，后面会加上执行的结果
  //   const record: DeepSeekToolCallRecord = {
  //     id: toolCall.id,
  //     name,
  //     arguments: args,
  //   };

  //   try {
  //     const result = await executeToolByName(name, args);

  //     record.result = result;

  //     //把执行结果push进message中，作为上下文传给第二次LLM执行
  //     messages.push({
  //       role: "tool",
  //       tool_call_id: toolCall.id,
  //       content: JSON.stringify(result),
  //     });
  //   } catch (error: any) {
  //     const errorResult = {
  //       text: error?.message || "Tool execution failed.",
  //       data: null,
  //       error: true,
  //     };

  //     record.result = errorResult;

  //     messages.push({
  //       role: "tool",
  //       tool_call_id: toolCall.id,
  //       content: JSON.stringify(errorResult),
  //     });
  //   }

  //   //保存工具调用记录
  //   toolCalls.push(record);
  // }

  // //最后一次请求LLM 让其基于工具结构生成最终结果
  // const finalResponse = await client.chat.completions.create({
  //   model: input.model,
  //   messages,
  //   tools,
  //   tool_choice: "none",
  //   temperature: normalizeTemperature(input.temperature),
  //   max_tokens: normalizeMaxTokens(input.maxTokens),
  //   response_format: {
  //     type: input.responseFormat || "text",
  //   },
  //   reasoning_effort: input.reasoningEffort,
  //   extra_body: {
  //     thinking: {
  //       type: "disabled",
  //     },
  //   },
  // } as any);

  // const finalChoice = finalResponse.choices[0];
  // const finalMessage = finalChoice?.message as any;

  // return {
  //   text: finalMessage?.content ?? "",
  //   model: finalResponse.model,
  //   usage: finalResponse.usage as any,
  //   reasoningContent: finalMessage?.reasoning_content ?? null,
  //   finishReason: finalChoice?.finish_reason ?? null,
  //   toolCalls,
  // };
}

