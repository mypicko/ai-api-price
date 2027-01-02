import { expect, it } from "vitest";
import { parseModelsLab } from "../../src/sources/modelslab";
import { parseShinLinkAI } from "../../src/sources/shinlinkai";

it("玺芮算力读取公开折后人民币报价，跳过免费模型和未知厂商", () => {
  const data = {
    ok: true,
    data: {
      currency: "CNY",
      models: {
        "deepseek-v4-flash": {
          now_in: "2",
          now_out: "8",
          cache_read_now: "0.2",
          cache_write_now: "0",
          listed: true,
        },
        "qwen3-vl-plus": {
          now_in: 4,
          now_out: 12,
          cache_read_now: "0.4",
          cache_write_now: "4",
          listed: true,
        },
        "asr-zh": { now_in: "0", now_out: "0" },
        "mimo-v2.6-pro": { now_in: "3", now_out: "6" },
        hidden: { now_in: "3", now_out: "6", listed: false },
      },
    },
  };
  expect(parseShinLinkAI(data)).toMatchObject([
    {
      platform: "shinlinkai",
      modelName: "deepseek-v4-flash",
      vendorHint: "deepseek",
      input: 2,
      output: 8,
      cacheRead: 0.2,
      cacheWrite: null,
      currency: "CNY",
      sourceUrl: "https://shinlinkai.com/api/pricing",
    },
    {
      modelName: "qwen3-vl-plus",
      vendorHint: "alibaba",
      input: 4,
      output: 12,
      cacheRead: 0.4,
      cacheWrite: 4,
    },
  ]);
  expect(() => parseShinLinkAI({ ...data, data: { ...data.data, currency: "USD" } })).toThrow();
});

it("ModelsLab 使用 base_model 识别厂商并保留分档后缀，跳过无报价行", () => {
  const feed = {
    models: [
      {
        model_id: "anthropic-claude-opus-4.6",
        base_model: "anthropic/claude-opus-4.6",
        provider: "open_router",
        pricing: {
          currency: "USD",
          unit: "1M tokens",
          price_type: "per_million_tokens",
          token_prices: { input: "6.25", output: "31.25" },
        },
      },
      {
        model_id: "gpt5.1",
        base_model: "gpt-5.1",
        provider: "openai",
        pricing: {
          currency: "USD",
          unit: "1M tokens",
          price_type: "per_million_tokens",
          token_prices: { input: "1.5625", output: "12.50" },
        },
      },
      {
        model_id: "meta-llama-Llama-4-Scout",
        base_model: "meta-llama/Llama-4-Scout",
        provider: "meta",
        pricing: {
          currency: "USD",
          unit: "1M tokens",
          price_type: "per_million_tokens",
          token_prices: { input: "0.225", output: "0.7375" },
        },
      },
      {
        model_id: "recursive-flint-latest-free",
        provider: "open_router",
        pricing: {
          currency: "USD",
          unit: "1M tokens",
          price_type: "per_million_tokens",
          token_prices: null,
        },
      },
      {
        model_id: "euro-model",
        base_model: "openai/gpt-euro",
        provider: "openai",
        pricing: {
          currency: "EUR",
          unit: "1M tokens",
          price_type: "per_million_tokens",
          token_prices: { input: "1", output: "2" },
        },
      },
    ],
  };
  expect(parseModelsLab(feed)).toMatchObject([
    {
      platform: "modelslab",
      modelName: "claude-opus-4.6",
      vendorHint: "anthropic",
      input: 6.25,
      output: 31.25,
      currency: "USD",
      sourceUrl: "https://modelslab.com/models-feed?category=llm&per_page=500",
    },
    { modelName: "gpt-5.1", vendorHint: "openai", input: 1.5625, output: 12.5 },
    { modelName: "Llama-4-Scout", vendorHint: "meta", input: 0.225, output: 0.7375 },
  ]);
  expect(() => parseModelsLab({ models: "bad" })).toThrow();
});
