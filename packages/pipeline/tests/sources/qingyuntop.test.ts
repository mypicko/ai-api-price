import { describe, expect, it } from "vitest";
import { parseQingyuntop } from "../../src/sources/qingyuntop";

const status = {
  success: true,
  data: { quota_display_type: "CNY", quota_per_unit: 500000, usd_exchange_rate: 1 },
};
const base = {
  model_name: "gpt-5.5",
  tags: "多模态理解,推理",
  quota_type: 0,
  model_ratio: 2.5,
  completion_ratio: 6,
  cache_ratio: 0.1,
  supported_endpoint_types: ["openai"],
  enable_groups: ["OpenAI官转", "AZ渠道OpenAI", "auto"],
};
const prices = (...data: unknown[]) => ({
  success: true,
  group_ratio: { OpenAI官转: 6.5, AZ渠道OpenAI: 4, 国内模型: 0.7, auto: 0, 限时特价: 0.36 },
  data,
});
describe("青云 TOP API 国际站", () => {
  it("选择该模型可用分组的最低倍率，按元/百万计算", () => {
    const [row] = parseQingyuntop(prices(base), status);
    expect(row).toMatchObject({
      platform: "qingyuntop",
      vendorHint: "openai",
      modelName: "gpt-5.5",
      currency: "CNY",
      unit: "per_1m",
      input: 20,
      output: 120,
      cacheRead: 2,
    });
    expect(row?.notes).toContain("AZ渠道OpenAI");
  });
  it("单档表达式优先于旧倍率", () => {
    const glm = {
      ...base,
      model_name: "glm-5.2",
      enable_groups: ["国内模型"],
      billing_mode: "tiered_expr",
      ordinary_pricing: true,
      billing_expr: 'tier("standard", p * 8 + c * 28 + cr * 2)',
    };
    expect(parseQingyuntop(prices(glm), status)[0]).toMatchObject({
      input: 5.6,
      output: 19.6,
      cacheRead: 1.4,
    });
  });
  it("接口未返回 ordinary_pricing 字段时仍按单档表达式解析", () => {
    const glm = {
      ...base,
      model_name: "glm-5.2",
      enable_groups: ["国内模型"],
      billing_mode: "tiered_expr",
      billing_expr: 'tier("standard", p * 8 + c * 28 + cr * 2)',
    };
    expect(parseQingyuntop(prices(glm), status)[0]).toMatchObject({
      input: 5.6,
      output: 19.6,
      cacheRead: 1.4,
    });
  });
  it("显式标记 ordinary_pricing 为 false 的模型被跳过", () => {
    const rejected = {
      ...base,
      model_name: "glm-5.3",
      enable_groups: ["国内模型"],
      billing_mode: "tiered_expr",
      ordinary_pricing: false,
      billing_expr: 'tier("standard", p * 8 + c * 28)',
    };
    const rows = parseQingyuntop(prices(base, rejected), status);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.modelName).toBe("gpt-5.5");
  });
  it("不混入按次、未知分组、媒体、无法解析的分段报价及待核实模型", () => {
    const rows = [
      { quota_type: 1 },
      { enable_groups: ["auto", "unknown"] },
      { model_name: "gpt-image-2" },
      {
        billing_mode: "tiered_expr",
        ordinary_pricing: true,
        billing_expr: 'len <= 200000 ? tier("base", p * 1 + c * 2) : 0',
      },
      { tags: "文本与对话,待核实" },
    ];
    expect(() => parseQingyuntop(prices(...rows.map((x) => ({ ...base, ...x }))), status)).toThrow(
      /没有可比/,
    );
  });
  it("币种变化时拒绝沿用旧换算", () => {
    expect(() =>
      parseQingyuntop(prices(base), {
        ...status,
        data: { ...status.data, quota_display_type: "USD" },
      }),
    ).toThrow(/计价单位/);
  });
});
