import "dotenv/config";

//ds Provider 配置文件
//ds 默认模型
export const DEEPSEEK_CONFIG = {
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: "https://api.deepseek.com",
  defaultModel: "deepseek-v4-flash",
  //使用as const 将类型变成readonly类型
} as const;

//ds 支持的模型
export const SUPPORTED_DEEPSEEK_MODELS = [
  "deepseek-v4-flash",
  "deepseek-v4-pro",
] as const;

//这里的typeof是读取SUPPORTED_DEEPSEEK_MODELS的类型，
//SUPPORTED_DEEPSEEK_MODELS是一个const数组，所以typeof SUPPORTED_DEEPSEEK_MODELS是一个readonly类型
//对数组类型使用[number]，表示去数组元素的联合类型
export type DeepSeekModel = (typeof SUPPORTED_DEEPSEEK_MODELS)[number];

//类型守卫函数，判断未知输入是否为合法的ds模型名，进行类型收窄
export function isSupportedDeepSeekModel(
  //unkown表示这个值可能是任何类型，比any更安全
  model: unknown,
  //ts的类型谓词，如果这个函数返回true就认为model是ds的模型类型
): model is DeepSeekModel {
  return (
    typeof model === "string" &&
    SUPPORTED_DEEPSEEK_MODELS.includes(model as DeepSeekModel)
  );
}
