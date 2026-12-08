import type { ChangeEvent, Offering } from "@aipb/shared";
import { describe, expect, it } from "vitest";
import { MAX_TITLE_LENGTH, type ArticleContext } from "../../src/notify/wechat-article";
import {
  buildWeeklyArticle,
  cheapestCn,
  mergeWeekChanges,
  weekRange,
} from "../../src/notify/wechat-weekly";

const ev = (
  date: string,
  type: ChangeEvent["type"],
  offeringId: string,
  fields: ChangeEvent["fields"] = [],
  extra: Partial<ChangeEvent> = {},
): ChangeEvent => {
  const [platform = "official", rest = ""] = offeringId.split(":");
  const [vendor = "x", model = "m"] = rest.split("/");
  return {
    id: `${date}-${offeringId}-1`,
    type,
    offeringId,
    vendor,
    modelSlug: `${vendor}/${model}`,
    displayName: model,
    platform,
    currency: "CNY",
    fields,
    confirmedFromQuarantine: false,
    detectedAt: `${date}T04:00:00Z`,
    ...extra,
  } as ChangeEvent;
};
const f = (field: "input" | "output", old: number, nw: number) => ({
  field,
  old,
  new: nw,
  pct: (nw - old) / old,
});

const offering = (
  id: string,
  input: number,
  output: number,
  extra: Partial<Offering> = {},
): Offering => {
  const [platform = "official-cn", rest = ""] = id.split(":");
  const [vendor = "x", model = "m"] = rest.split("/");
  return {
    id,
    vendor,
    model,
    modelSlug: `${vendor}/${model}`,
    displayName: model,
    platform,
    source: "s",
    currency: "CNY",
    input,
    output,
    tiers: null,
    contextWindow: null,
    maxOutput: null,
    modalities: ["text"],
    isFree: false,
    stale: false,
    status: "active",
    missingDays: 0,
    sourceUrl: "https://example.com",
    ...extra,
  } as unknown as Offering;
};

const ctx: ArticleContext = {
  usdCny: 7.2,
  vendorName: (id) =>
    (({ deepseek: "DeepSeek", qwen: "通义千问" }) as Record<string, string>)[id] ?? id,
  platformName: (id) =>
    (({ official: "官方", "official-cn": "官方（国内站）" }) as Record<string, string>)[id] ?? id,
  priceOf: () => ({ input: 1, output: 2, currency: "CNY" }),
};

describe("公众号周报（DEV §3.31）", () => {
  it("周一运行时统计上周一到上周日", () => {
    expect(weekRange("2026-11-23")).toEqual({ start: "2026-11-16", end: "2026-11-22" });
    expect(weekRange("2026-11-30")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
  });

  it("同一报价一周内多次变价，合并成「周初价 → 周末价」；来回变动抵消的不算", () => {
    const merged = mergeWeekChanges([
      ev("2026-11-17", "price_down", "official:deepseek/v4", [f("input", 4, 2)]),
      ev("2026-11-19", "price_down", "official:deepseek/v4", [f("input", 2, 1)]),
      ev("2026-11-18", "price_up", "official:qwen/a", [f("output", 2, 4)]),
      ev("2026-11-20", "price_down", "official:qwen/a", [f("output", 4, 2)]),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ type: "price_down", offeringId: "official:deepseek/v4" });
    expect(merged[0]?.fields).toEqual([{ field: "input", old: 4, new: 1, pct: -0.75 }]);
  });

  it("国内最便宜排行：只看国内站官方、在售、文本、非免费的人民币报价，按 3:1 混合价排序", () => {
    const list = cheapestCn(
      [
        offering("official-cn:qwen/cheap", 0.5, 1),
        offering("official-cn:deepseek/mid", 1, 2),
        offering("official-cn:qwen/free", 0, 0, { isFree: true }),
        offering("official-cn:qwen/gone", 0.1, 0.1, { status: "removed" } as Partial<Offering>),
        offering("official-cn:qwen/image", 0.1, 0.1, { modalities: ["image"] }),
        offering("official:qwen/intl", 0.1, 0.1),
        offering("siliconflow-cn:qwen/sf", 0.1, 0.1),
      ],
      10,
    );
    expect(list.map((o: Offering) => o.id)).toEqual([
      "official-cn:qwen/cheap",
      "official-cn:deepseek/mid",
    ]);
  });

  it("排行去掉 OCR / 翻译等专用模型，带日期快照与主版本同价时只留主版本", () => {
    const list = cheapestCn([
      offering("official-cn:qwen/qwen-flash", 0.15, 1.5, { displayName: "Qwen Flash" }),
      offering("official-cn:qwen/qwen-flash-2025-07-28", 0.15, 1.5, {
        displayName: "Qwen Flash (2025-07-28)",
      }),
      offering("official-cn:qwen/qwen-flash-latest", 0.15, 1.5, {
        displayName: "qwen-flash-latest",
      }),
      offering("official-cn:qwen/qwen-vl-ocr", 0.1, 0.1, { displayName: "Qwen-VL OCR" }),
      offering("official-cn:tencent/hy-mt2-lite", 0.1, 0.1, { displayName: "Hy-MT2-Lite" }),
    ]);
    expect(list.map((o: Offering) => o.displayName)).toEqual(["Qwen Flash"]);
  });

  const week = { start: "2026-11-16", end: "2026-11-22", siteUrl: "https://promptso.top" };

  it("生成文章：标题写这周最大的事、周报和日期在后；摘要留空，没有统计卡；封面带看点", () => {
    const article = buildWeeklyArticle(
      {
        ...week,
        events: [
          ev("2026-11-17", "new_model", "official:deepseek/v5"),
          ev("2026-11-18", "price_down", "official-cn:qwen/a", [f("input", 4, 3)]),
          ev("2026-11-19", "price_up", "official:qwen/b", [f("output", 2, 2.2)]),
        ],
        offerings: [offering("official-cn:qwen/cheap", 0.5, 1)],
      },
      ctx,
    );
    expect(article?.title).toBe("DeepSeek v5 上线｜价格周报 11/16-11/22");
    expect(article?.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(article?.digest).toBe("");
    expect(article?.cover).toEqual({
      kicker: "AI 价格周报 · 11/16-11/22",
      headline: "DeepSeek v5 上线",
      sub: "通义千问 a 官方降价 25%",
    });
    const html = article?.html ?? "";
    for (const text of [">新模型<", ">官方降价<", ">官方涨价<", "国内最便宜", "v5", "cheap"])
      expect(html).toContain(text);
    expect(html).not.toMatch(/本周新模型|新模型 1，|AI 模型 API 价格周报/);
    // 单位说明在文末
    expect(html.indexOf("文本模型的价格")).toBeGreaterThan(html.indexOf("国内最便宜"));
    expect(article?.contentSourceUrl).toBe("https://promptso.top/changes/wechat/");
  });

  it("标题先缩短后缀、再去掉日期，只留「AI 价格周报」；官方翻倍排在新模型前面", () => {
    const article = buildWeeklyArticle(
      {
        ...week,
        events: [
          ev("2026-11-17", "new_model", "official:deepseek/v5"),
          ev("2026-11-18", "price_up", "official:gemini/gemini-4-argon", [f("input", 2, 4)], {
            displayName: "Gemini 4 Argon",
          }),
        ],
        offerings: [],
      },
      ctx,
    );
    expect(article?.title).toBe("Gemini 4 Argon 价格翻倍｜AI 价格周报");
  });

  it("官方和第三方分开：第三方单独一节、排在排行后面；同一次调价的别名合成一张卡", () => {
    const html =
      buildWeeklyArticle(
        {
          ...week,
          events: [
            ev("2026-11-18", "price_up", "official:openai/gpt-5.6", [f("input", 2, 3)]),
            ev("2026-11-18", "price_up", "official:openai/gpt-5.6-sol", [f("input", 2, 3)]),
            ev("2026-11-18", "price_down", "chutes:qwen/a", [f("input", 4, 2)]),
          ],
          offerings: [offering("official-cn:qwen/cheap", 0.5, 1)],
        },
        ctx,
      )?.html ?? "";
    expect(html).toMatch(/官方涨价<\/span><span[^>]*>1</);
    expect(html).toContain("同样调价的还有 gpt-5.6-sol");
    expect(html).not.toContain(">官方降价<");
    expect(html.indexOf(">第三方平台<")).toBeGreaterThan(html.indexOf("国内最便宜"));
  });

  it("视频/图像变动单独一节；排行的价格写成「元」，不加粗", () => {
    const html =
      buildWeeklyArticle(
        {
          ...week,
          events: [],
          mediaEvents: [ev("2026-11-18", "new_model", "official:openai/gpt-image-3")],
          offerings: [offering("official-cn:qwen/cheap", 0.5, 1)],
        },
        { ...ctx, mediaPriceOf: () => null },
      )?.html ?? "";
    expect(html).toContain(">图像和视频<");
    expect(html).toContain("gpt-image-3");
    expect(html).toContain("0.5 元");
    expect(html).not.toMatch(/¥|<strong>/);
  });

  it("一周没有任何变动也照常出周报（只有最便宜排行）；连排行都没有时返回 null", () => {
    const input = { start: "2026-11-16", end: "2026-11-22", events: [], siteUrl: "https://x.top" };
    const quiet = buildWeeklyArticle(
      { ...input, offerings: [offering("official-cn:qwen/a", 1, 2)] },
      ctx,
    );
    expect(quiet?.html).toContain("国内最便宜");
    expect(quiet?.html).toContain("这周各家的价格都没动");
    expect(quiet?.title).toBe("国内最便宜的大模型排行｜AI 价格周报 11/16-11/22");
    expect(buildWeeklyArticle({ ...input, offerings: [] }, ctx)).toBeNull();
  });
});
