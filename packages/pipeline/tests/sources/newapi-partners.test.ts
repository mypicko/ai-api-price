import { expect, it } from "vitest";
import { parse59Api } from "../../src/sources/59api";
import { parseApiNebula } from "../../src/sources/apinebula";
import { parseKuaiPao } from "../../src/sources/kuaipao";

const nebulaStatus = {
  success: true,
  data: { quota_display_type: "CNY", quota_per_unit: 500000, display_in_currency: true },
};
const kpStatus = {
  success: true,
  data: {
    quota_display_type: "CUSTOM",
    quota_per_unit: 500000,
    custom_currency_exchange_rate: 0.4,
    display_in_currency: true,
  },
};

it("59API 读取中文表格，跳过未知供应商并保留零缓存为空", () => {
  const html = `<table>
    <tr><th>模型</th><th>供应商</th><th class="r">输入</th><th class="r">输出</th><th class="r">缓存写</th><th class="r">缓存读</th></tr>
    <tr><td>Claude Sonnet 5.5<div class="small muted">claude-sonnet-5-5</div></td><td><span class="pill mut">anthropic</span></td><td>¥8.00</td><td>¥40.00</td><td>¥10.00</td><td>¥0.70</td></tr>
    <tr><td>DeepSeek V4 Flash<div class="small muted">deepseek-v4-flash</div></td><td><span class="pill mut">deepseek</span></td><td>¥2.00</td><td>¥8.00</td><td>¥0.00</td><td>¥0.05</td></tr>
    <tr><td>Unknown<div class="small muted">unknown-model</div></td><td><span class="pill mut">surplus</span></td><td>¥3.00</td><td>¥16.00</td><td>¥0.00</td><td>¥0.00</td></tr>
  </table>`;
  expect(parse59Api(html)).toMatchObject([
    {
      platform: "59api",
      vendorHint: "anthropic",
      input: 8,
      output: 40,
      cacheWrite: 10,
      cacheRead: 0.7,
      currency: "CNY",
    },
    {
      vendorHint: "deepseek",
      input: 2,
      output: 8,
      cacheWrite: null,
      cacheRead: 0.05,
    },
  ]);
  expect(() => parse59Api("<table><tr><th>模型</th></tr></table>")).toThrow();
});

it("APINebula 按最低分组与页面折扣换算，过滤图片与固定计费", () => {
  const pricing = {
    success: true,
    group_ratio: { A: 0.5, B: 1, CLAUDE: 1.5, CODEX: 0.39 },
    usable_group: { A: "A", B: "B", CLAUDE: "CLAUDE", CODEX: "CODEX" },
    vendors: [{ id: 3, name: "Anthropic" }],
    data: [
      {
        model_name: "claude-sonnet-4-6",
        quota_type: 0,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", p * 3 + c * 15 + cr * 0.3 + cc * 3.75)',
        enable_groups: ["A", "B"],
        supported_endpoint_types: ["anthropic", "openai"],
        vendor_id: 3,
      },
      {
        model_name: "gpt-6.3-astra",
        quota_type: 0,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", p * 8 + c * 40 + cr * 0.4 + cc * 20)',
        enable_groups: ["CODEX"],
        supported_endpoint_types: ["openai"],
        vendor_id: 1,
        model_discount: 0.8,
      },
      {
        model_name: "claude-fable-5-2",
        quota_type: 0,
        billing_mode: null,
        enable_groups: ["CLAUDE"],
        supported_endpoint_types: ["anthropic"],
        vendor_id: 3,
        model_ratio: 4,
        completion_ratio: 5,
        cache_ratio: 0.025,
        create_cache_ratio: 1.25,
      },
      {
        model_name: "gpt-image-2.6",
        quota_type: 0,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", p * 2 + c * 2)',
        enable_groups: ["A"],
        supported_endpoint_types: ["openai"],
      },
      {
        model_name: "claude-sonnet-5",
        quota_type: 1,
        billing_mode: null,
        enable_groups: ["CLAUDE"],
        supported_endpoint_types: ["anthropic"],
        model_price: 1,
      },
    ],
  };
  expect(parseApiNebula(pricing, nebulaStatus)).toMatchObject([
    {
      modelName: "claude-sonnet-4-6",
      input: 1.5,
      output: 7.5,
      cacheRead: 0.15,
      cacheWrite: 1.875,
    },
    {
      modelName: "gpt-6.3-astra",
      input: 2.496,
      output: 12.48,
      cacheRead: 0.1248,
      cacheWrite: 6.24,
    },
    {
      modelName: "claude-fable-5-2",
      input: 12,
      output: 60,
      cacheRead: 0.3,
      cacheWrite: 15,
    },
  ]);
  expect(() => parseApiNebula(pricing, { ...nebulaStatus, data: {} })).toThrow();
});

it("快跑API 按最低分组乘结算系数，支持多行两档表达式和路径模型名", () => {
  const pricing = {
    success: true,
    group_ratio: { krio_claude: 0.75, "china_特价": 1, China: 1.8, default: 0.5 },
    usable_group: { krio_claude: "", "china_特价": "", China: "", default: "" },
    vendors: [
      { id: 10, name: "Anthropic" },
      { id: 4, name: "DeepSeek" },
      { id: 8, name: "MiniMax" },
      { id: 16, name: "腾讯" },
    ],
    data: [
      {
        model_name: "claude-fable-5",
        quota_type: 0,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("base", p * 10 + c * 50 + cr * 1 + cc * 12.5)',
        enable_groups: ["krio_claude"],
        supported_endpoint_types: ["anthropic"],
        vendor_id: 10,
      },
      {
        model_name: "deepseek-v4-pro",
        quota_type: 0,
        billing_mode: null,
        enable_groups: ["China", "china_特价"],
        supported_endpoint_types: ["openai"],
        vendor_id: 4,
        model_ratio: 4.4,
        completion_ratio: 1.954545454545,
        cache_ratio: 0.079545454545,
        create_cache_ratio: 0,
      },
      {
        model_name: "gpt-6.2-sol",
        quota_type: 0,
        billing_mode: "tiered_expr",
        billing_expr:
          'len <= 272000\n  ? tier("standard", p * 2 + c * 10 + cr * 0.1 + cc * 2.5)\n  : tier("long_context", p * 4 + c * 15 + cr * 0.2 + cc * 5)',
        enable_groups: ["default"],
        supported_endpoint_types: ["openai"],
      },
      {
        model_name: "MiniMax/MiniMax-M3",
        quota_type: 0,
        billing_mode: null,
        enable_groups: ["default"],
        supported_endpoint_types: ["openai"],
        vendor_id: 8,
        model_ratio: 1,
        completion_ratio: 4,
      },
      {
        model_name: "hy3",
        quota_type: 0,
        billing_mode: null,
        enable_groups: ["default"],
        supported_endpoint_types: ["openai"],
        vendor_id: 16,
        model_ratio: 1,
        completion_ratio: 2,
      },
      {
        model_name: "qwen-audio-3.1-tts-plus",
        quota_type: 0,
        billing_mode: "tiered_expr",
        billing_expr: 'tier("按秒", p * 140)',
        enable_groups: ["default"],
        supported_endpoint_types: ["openai"],
      },
    ],
  };
  expect(parseKuaiPao(pricing, kpStatus)).toMatchObject([
    {
      modelName: "claude-fable-5",
      vendorHint: "anthropic",
      input: 3,
      output: 15,
      cacheRead: 0.3,
      cacheWrite: 3.75,
    },
    {
      modelName: "deepseek-v4-pro",
      input: 3.52,
      output: 6.88,
      cacheRead: 0.28,
      cacheWrite: null,
    },
    {
      modelName: "gpt-6.2-sol",
      input: 0.4,
      output: 2,
      tiers: [
        { minInputTokens: 0, maxInputTokens: 272001 },
        { minInputTokens: 272001, maxInputTokens: null },
      ],
    },
    { modelName: "MiniMax-M3", vendorHint: "minimax" },
    { modelName: "hy3", vendorHint: "tencent" },
  ]);
  expect(parseKuaiPao(pricing, kpStatus)).toHaveLength(5);
  expect(() => parseKuaiPao(pricing, { ...kpStatus, data: { ...kpStatus.data, quota_display_type: "CNY" } })).toThrow();
});
