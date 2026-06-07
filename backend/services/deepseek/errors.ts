export interface NormalizedLLMError {
  status: number;
  code: string;
  message: string;
  detail?: string;
}

export function normalizeDeepSeekError(error: any): NormalizedLLMError {
  const status = error?.status || error?.response?.status || 500;

  const detail =
    error?.error?.message ||
    error?.response?.data?.error?.message ||
    error?.message ||
    "DeepSeek request failed.";

  if (status === 400) {
    return {
      status,
      code: "BAD_REQUEST",
      message: "请求格式错误，请检查 LLM 节点参数。",
      detail,
    };
  }

  if (status === 401) {
    return {
      status,
      code: "AUTH_FAILED",
      message: "DeepSeek API Key 无效或未配置。",
      detail,
    };
  }

  if (status === 402) {
    return {
      status,
      code: "INSUFFICIENT_BALANCE",
      message: "DeepSeek 账户余额不足，请充值后重试。",
      detail,
    };
  }

  if (status === 422) {
    return {
      status,
      code: "INVALID_PARAMETERS",
      message:
        "DeepSeek 请求参数不合法，请检查模型、thinking、maxTokens 等配置。",
      detail,
    };
  }

  if (status === 429) {
    return {
      status,
      code: "RATE_LIMITED",
      message: "DeepSeek 请求过快或并发过高，请稍后重试。",
      detail,
    };
  }

  if (status === 500) {
    return {
      status,
      code: "DEEPSEEK_SERVER_ERROR",
      message: "DeepSeek 服务内部错误，请稍后重试。",
      detail,
    };
  }

  if (status === 503) {
    return {
      status,
      code: "DEEPSEEK_OVERLOADED",
      message: "DeepSeek 服务繁忙，请稍后重试。",
      detail,
    };
  }

  return {
    status,
    code: "UNKNOWN_LLM_ERROR",
    message: "LLM 调用失败，请查看错误详情。",
    detail,
  };
}
