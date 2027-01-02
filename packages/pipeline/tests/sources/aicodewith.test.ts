import { expect, it } from "vitest";
import { parseAIcodewith } from "../../src/sources/aicodewith";

const row = (slug: string, price = "¥28.8/M tokens / ¥144/M tokens") =>
  `<div><span>名称</span><span>返现</span><span>${price}</span><span>1M</span>
  <span>61% OFF</span><span><a href="/zh/${slug}">去用</a></span></div>`;

it("提取每百万人民币双价，不重复扣减折扣或消费返现", () => {
  const html = row("claude-opus-5-6");
  expect(
    parseAIcodewith(html + html + row("deepseek-flash") + row("gpt-6-sol", "¥1/张")),
  ).toMatchObject([
    {
      modelName: "claude-opus-5.6",
      vendorHint: "anthropic",
      platform: "aicodewith",
      currency: "CNY",
      unit: "per_1m",
      input: 28.8,
      output: 144,
    },
  ]);
});
it("缺少报价或同一型号价格冲突时拒绝发布", () => {
  expect(() => parseAIcodewith(row("gpt-6-sol", "$1/M tokens / $2/M tokens"))).toThrow();
  expect(() =>
    parseAIcodewith(row("gpt-6-sol") + row("gpt-6-sol", "¥1/M tokens / ¥2/M tokens")),
  ).toThrow();
});
