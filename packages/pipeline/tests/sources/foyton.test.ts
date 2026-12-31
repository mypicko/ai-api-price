import { expect, it } from "vitest";
import { parseFoyton } from "../../src/sources/foyton";

const status = { success: true, data: { quota_display_type: "USD", quota_per_unit: 500000 } };
const flat = {
  kind: "chat",
  quota_type: 0,
  model_name: "claude-opus-5-6",
  enable_groups: ["default", "vip"],
  display: {
    groups: {
      default: {
        discount: 0.9,
        original: { input: 4, output: 20 },
        final: { input: 3.6, output: 18, cache: 0.18, create_cache: 4.5 },
      },
    },
  },
};
const tier = { label: "standard", input: 5, output: 25, cache_write: 6.25 };
const dynamic = (tiers: unknown[], time = false) => ({
  ...flat,
  model_name: "claude-opus-5",
  display: { dynamic: { time_dependent: time, tiers } },
});

it("采用默认组折后价和唯一标准档，排除阶梯、分时、专享和媒体", () => {
  const data = [
    flat,
    dynamic([tier]),
    dynamic([tier, tier]),
    dynamic([tier], true),
    { ...flat, enable_groups: ["vip"] },
    { ...flat, kind: "video" },
    { ...flat, quota_type: 1 },
  ];
  expect(parseFoyton({ success: true, data }, status)).toMatchObject([
    {
      modelName: "claude-opus-5-6",
      input: 3.6,
      output: 18,
      cacheRead: 0.18,
      cacheWrite: 4.5,
      unit: "per_1m",
      currency: "USD",
    },
    { modelName: "claude-opus-5", input: 5, output: 25, cacheRead: null, cacheWrite: 6.25 },
  ]);
});
it("计价单位不符或无可用价格时报告失败", () => {
  expect(() =>
    parseFoyton(
      { success: true, data: [flat] },
      { success: true, data: { ...status.data, quota_display_type: "CNY" } },
    ),
  ).toThrow();
  expect(() => parseFoyton({ success: true, data: [] }, status)).toThrow();
});
