import { expect, it } from "vitest";
import { parse88Api } from "../../src/sources/88api";

const status = {
  success: true,
  data: { quota_display_type: "CNY", quota_per_unit: 500000, usd_exchange_rate: 1 },
};
const flat = {
  model_name: "claude-fable-5",
  quota_type: 0,
  billing_mode: "tiered_expr",
  enable_groups: ["vip", "public", "auto", "hidden"],
  supported_endpoint_types: ["openai"],
  billing_expr: 'tier("base", p * 70 + c * 350 + cr * 7 + cc * 87.5 + cc1h * 140)',
};
const catalog = {
  success: true,
  group_ratio: { vip: 0.4, public: 0.2, auto: 0.1, hidden: 0.02 },
  usable_group: { vip: "", public: "", auto: "" },
  data: [flat],
};
it("88API 取最低可用分组，独立计算缓存读写", () => {
  expect(parse88Api(catalog, status)).toMatchObject([
    { currency: "CNY", unit: "per_1m", input: 14, output: 70, cacheRead: 1.4, cacheWrite: 17.5 },
  ]);
});
it.each([
  ["<", 272000],
  ["<=", 272001],
])("正确转换 %s 的上下文边界", (op, max) => {
  const data = [
    {
      ...flat,
      billing_expr: `len ${op} 272000 ? tier("short", p * 10 + c * 20) : tier("long", p * 30 + c * 40)`,
    },
  ];
  expect(parse88Api({ ...catalog, data }, status)).toMatchObject([
    {
      input: 2,
      tiers: [
        { maxInputTokens: max, output: 4 },
        { minInputTokens: max, output: 8 },
      ],
    },
  ]);
});
it("识别单张、按秒分辨率档，跳过额外计费及动态时段", () => {
  const video = {
    ...flat,
    model_name: "minimax-h3",
    supported_endpoint_types: ["openai-video"],
    billing_expr:
      'u("resolution") == "480p" ? tier("480p", u("seconds") * 0.1) : (u("resolution") == "720p" ? tier("720p", u("seconds") * 0.2) : tier("1080p", u("seconds") * 0.3))',
  };
  const image = {
    ...flat,
    model_name: "gpt-image-2",
    billing_expr: 'tier("image", fixed(0.25)) * image_count',
  };
  const data = [
    flat,
    image,
    video,
    { ...video, billing_expr: video.billing_expr + " + 1" },
    { ...flat, billing_expr: 'hour("UTC") > 7 ? ' + flat.billing_expr + " : " + flat.billing_expr },
  ];
  expect(parse88Api({ ...catalog, data }, status)).toMatchObject([
    {},
    { media: { unit: "per_image" }, output: 0.05 },
    {
      media: { unit: "per_second" },
      output: 0.02,
      tiers: [{ output: 0.02 }, { output: 0.04 }, { output: 0.06 }],
    },
  ]);
});
it("单位不符、无可比报价时报错", () => {
  expect(() =>
    parse88Api(catalog, { success: true, data: { ...status.data, usd_exchange_rate: 7 } }),
  ).toThrow();
  expect(() => parse88Api({ ...catalog, data: [] }, status)).toThrow();
});
