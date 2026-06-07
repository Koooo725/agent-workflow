import type { RuntimeTool, ToolExecutionResult } from "./types.ts";

interface GeocodingResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  timezone?: string;
}

interface OpenMeteoGeocodingResponse {
  results?: GeocodingResult[];
}

interface OpenMeteoForecastResponse {
  latitude: number;
  longitude: number;
  timezone?: string;
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
  };
}

function getWeatherDescription(code: number | undefined) {
  if (code === undefined) return "未知天气";
  if (code === 0) return "晴朗";
  if ([1, 2, 3].includes(code)) return "多云";
  if ([45, 48].includes(code)) return "有雾";
  if ([51, 53, 55, 56, 57].includes(code)) return "毛毛雨";
  if ([61, 63, 65, 66, 67].includes(code)) return "降雨";
  if ([71, 73, 75, 77].includes(code)) return "降雪";
  if ([80, 81, 82].includes(code)) return "阵雨";
  if ([85, 86].includes(code)) return "阵雪";
  if ([95, 96, 99].includes(code)) return "雷暴";

  return `天气代码 ${code}`;
}

function normalizeForecastDays(value: unknown) {
  const n = Number(value);

  if (!Number.isFinite(n)) return 2;
  if (n < 1) return 1;
  if (n > 7) return 7;

  return Math.floor(n);
}

async function geocodeCity(city: string): Promise<GeocodingResult> {
  const params = new URLSearchParams({
    name: city,
    count: "1",
    language: "zh",
    format: "json",
  });

  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`,
  );

  if (!res.ok) {
    throw new Error(`城市地理编码失败：${res.status}`);
  }

  const data = (await res.json()) as OpenMeteoGeocodingResponse;
  const location = data.results?.[0];

  if (!location) {
    throw new Error(`未找到城市：${city}`);
  }

  return location;
}

async function fetchForecast(params: {
  latitude: number;
  longitude: number;
  forecastDays: number;
}): Promise<OpenMeteoForecastResponse> {
  const search = new URLSearchParams({
    latitude: String(params.latitude),
    longitude: String(params.longitude),
    daily: [
      "weather_code",
      "temperature_2m_max",
      "temperature_2m_min",
      "precipitation_probability_max",
      "wind_speed_10m_max",
    ].join(","),
    timezone: "auto",
    forecast_days: String(params.forecastDays),
  });

  const res = await fetch(
    `https://api.open-meteo.com/v1/forecast?${search.toString()}`,
  );

  if (!res.ok) {
    throw new Error(`天气查询失败：${res.status}`);
  }

  return (await res.json()) as OpenMeteoForecastResponse;
}

export const weatherTool: RuntimeTool = {
  definition: {
    name: "weather",
    title: "天气查询",
    label: "天气查询",
    description: "根据城市和查询天数获取天气信息",
    category: "数据查询",
    parameters: {
      city: {
        type: "string",
        required: true,
        description: "城市名称，例如 西安、上海、北京",
      },
      forecastDays: {
        type: "number",
        required: false,
        defaultValue: 2,
        description: "查询未来几天的天气。今天为 1，明天为 2",
      },
    },
    outputSchema: {
      city: "string",
      forecastDays: "number",
      days: "array",
    },
    recommendedConditionFields: [
      {
        label: "降水概率",
        path: "days.0.precipitationProbability",
        type: "number",
        suggestedOperators: ["gt", "gte", "lt", "lte"],
        description: "第一天的降水概率",
      },
      {
        label: "最高温度",
        path: "days.0.temperatureMax",
        type: "number",
        suggestedOperators: ["gt", "gte", "lt", "lte"],
        description: "第一天最高气温",
      },
      {
        label: "最低温度",
        path: "days.0.temperatureMin",
        type: "number",
        suggestedOperators: ["gt", "gte", "lt", "lte"],
        description: "第一天最低气温",
      },
      {
        label: "天气描述",
        path: "days.0.weather",
        type: "string",
        suggestedOperators: ["equals", "contains"],
        description: "第一天天气描述，例如 毛毛雨、晴朗、多云",
      },
    ],
  },

  execute: async (args): Promise<ToolExecutionResult> => {
    const city = String(args.city ?? "").trim();
    const forecastDays = normalizeForecastDays(args.forecastDays);
    const location = await geocodeCity(city);

    const forecast = await fetchForecast({
      latitude: location.latitude,
      longitude: location.longitude,
      forecastDays,
    });

    const daily = forecast.daily ?? {};
    const days = (daily.time ?? []).map((date, index) => {
      const weatherCode = daily.weather_code?.[index];

      return {
        date,
        weatherCode,
        weather: getWeatherDescription(weatherCode),
        temperatureMax: daily.temperature_2m_max?.[index],
        temperatureMin: daily.temperature_2m_min?.[index],
        precipitationProbability: daily.precipitation_probability_max?.[index],
        windSpeedMax: daily.wind_speed_10m_max?.[index],
      };
    });

    const firstDay = days[0];
    const text = firstDay
      ? `${location.name} ${firstDay.date} 天气：${firstDay.weather}，气温 ${firstDay.temperatureMin}°C - ${firstDay.temperatureMax}°C，最高降水概率 ${firstDay.precipitationProbability ?? "未知"}%，最大风速 ${firstDay.windSpeedMax ?? "未知"} km/h。`
      : `${location.name} 天气查询完成。`;

    return {
      text,
      data: {
        city: location.name,
        country: location.country,
        admin1: location.admin1,
        latitude: location.latitude,
        longitude: location.longitude,
        timezone: forecast.timezone,
        forecastDays,
        days,
      },
      meta: {
        toolName: "weather",
        provider: "open-meteo",
      },
      raw: {
        location,
        forecast,
      },
    };
  },
};
