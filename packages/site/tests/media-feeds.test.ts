import type { ChangeEvent } from "@aipb/shared";
import { describe, expect, it } from "vitest";
import { rssXml } from "../src/lib/endpoints";
import { mediaEventHref } from "../src/lib/media";
import { rssDescription, rssTitle, type RssContext } from "../src/lib/rss";
import { homeEvents, recentEvents } from "../src/lib/site-model";
import { toEventView, toMediaEventView } from "../src/lib/views";
import { fixtureModel, NOW } from "./helpers";

const model = fixtureModel();
const H3 = "official:minimax/minimax-h3";

const mediaEvent: ChangeEvent = {
  id: `2026-10-18-${H3}-1`,
  type: "price_down",
  offeringId: H3,
  vendor: "minimax",
  modelSlug: "minimax/minimax-h3",
  displayName: "MiniMax-H3",
  platform: "official",
  currency: "USD",
  fields: [
    { field: "output", old: 0.1, new: 0.08, pct: -0.2 },
    { field: "input", old: 0.05, new: 0.04, pct: -0.2 },
  ],
  confirmedFromQuarantine: false,
  detectedAt: "2026-10-18T00:02:10Z",
};

const ctx = (locale: "zh" | "en", unit: "per_second" | "per_image" | null): RssContext => ({
  locale,
  site: "https://alice.github.io",
  base: "/x/",
  generatedAt: "2026-10-18T00:04:12Z",
  platformName: () => (locale === "zh" ? "官方" : "Official"),
  currentPrices: () => ({ input: 0.04, output: 0.08 }),
  media: () => (unit ? { unit, path: "/x/?kind=video&q=MiniMax-H3" } : null),
});

describe("首页今日变动包含视频/图像", () => {
  it("合并两条线并按时间倒序，按对象区分来源", () => {
    const home = homeEvents(model);
    expect(home.events).toHaveLength(model.events.length + model.media.events.length);
    const times = home.events.map((e) => e.detectedAt);
    expect(times).toEqual(times.toSorted().toReversed());
    const h3 = home.events.find((e) => e.offeringId === H3 && e.type === "price_down");
    expect(h3 && home.isMedia(h3)).toBe(true);
    expect(home.events.filter(home.isMedia)).toHaveLength(model.media.events.length);
    const { items } = recentEvents(home.events, NOW, 24, 50);
    expect(items.some((e) => e.offeringId === H3)).toBe(true);
  });

  it("视频/图像事件带单位，链接到价格榜标签", () => {
    const h3 = model.media.events.find((e) => e.offeringId === H3 && e.type === "price_down");
    if (!h3) throw new Error("fixture 缺少 H3 降价事件");
    const view = toMediaEventView(model, h3, "zh", "/x/");
    expect(view.unit).toBe("per_second");
    expect(view.href).toBe("/x/?kind=video&q=MiniMax-H3");
    expect(view.current).toBeNull();
    const image = model.media.events.find(
      (e) => e.type === "new_model" && e.offeringId.includes("flux"),
    );
    if (!image) throw new Error("fixture 缺少图像新模型事件");
    const imageView = toMediaEventView(model, image, "en", "/");
    expect(imageView.unit).toBe("per_image");
    expect(imageView.href).toContain("kind=image");
    expect(imageView.current).toEqual({ input: null, output: 0.04 });
    expect(toEventView(model, model.events[0] ?? h3, "zh").unit).toBeUndefined();
  });
});

describe("RSS 包含视频/图像", () => {
  it("标题和描述用按秒 / 按张的单位，不写「每百万 token」", () => {
    expect(rssTitle(mediaEvent, ctx("zh", "per_second"))).toBe(
      "🔻 MiniMax-H3（官方）生成价 $0.1/秒 → $0.08/秒（-20%），输入参考图 $0.05/张 → $0.04/张（-20%）",
    );
    const desc = rssDescription(mediaEvent, ctx("en", "per_second"));
    expect(desc).toContain("Output $0.100/s → $0.0800/s");
    expect(desc).not.toMatch(/1M|百万/);
    const fresh = { ...mediaEvent, type: "new_model" as const, fields: [] };
    expect(rssTitle(fresh, ctx("zh", "per_image"))).toBe("🆕 新模型：MiniMax-H3（官方）$0.08/张");
    // 文本事件不受影响
    expect(rssDescription(mediaEvent, ctx("zh", null))).toContain("每百万 token");
  });

  it("总订阅源里有视频/图像条目，链接指向价格榜标签", () => {
    const xml = rssXml(model, "zh", "https://a.io", "/x/");
    expect(xml).toContain("MiniMax-H3");
    expect(xml).toContain("https://a.io/x/?kind=video&amp;q=MiniMax-H3");
    expect(xml).toContain("/秒");
    expect(xml).toContain("https://a.io/x/models/");
  });
});

describe("已下架的视频/图像不在价格榜上", () => {
  const removed: ChangeEvent = { ...mediaEvent, type: "removed", fields: [] };

  it("链接到变动日志而不是空的搜索结果", () => {
    expect(mediaEventHref("/x/", "zh", removed, "per_second")).toBe("/x/changes/");
    expect(mediaEventHref("/x/", "en", removed, "per_image")).toBe("/x/en/changes/");
    expect(mediaEventHref("/x/", "zh", mediaEvent, "per_second")).toBe(
      "/x/?kind=video&q=MiniMax-H3",
    );
  });

  it("首页卡片和 RSS 都用这个链接", () => {
    const withRemoved = {
      ...model,
      media: { ...model.media, events: [...model.media.events, removed] },
    };
    expect(toMediaEventView(withRemoved, removed, "zh", "/x/").href).toBe("/x/changes/");
    const xml = rssXml(withRemoved, "zh", "https://a.io", "/x/");
    expect(xml).toContain("<link>https://a.io/x/changes/</link>");
  });
});
