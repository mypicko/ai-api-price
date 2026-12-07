import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ChangeEvent, MediaOffering, Offering } from "@aipb/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { DailyReport } from "../../src/notify/types";
import { buildWechatArticle, type ArticleContext } from "../../src/notify/wechat-article";
import { toMediaPrice } from "../../src/notify/wechat-context";
import { COVER_HEIGHT, COVER_WIDTH, renderCover } from "../../src/notify/wechat-cover";
import { buildDigest, buildTitle, type Highlight } from "../../src/notify/wechat-highlights";
import { savingsTip, TIPS } from "../../src/notify/wechat-tip";
import { reportForDate } from "../../src/tools/wechat-preview";
import { NOW_ISO } from "../helpers";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

function event(overrides: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    id: "2026-12-07-official:openai/gpt-image-2-1",
    type: "new_model",
    offeringId: "official:openai/gpt-image-2",
    vendor: "openai",
    modelSlug: "openai/gpt-image-2",
    displayName: "gpt-image-2",
    platform: "official",
    currency: "USD",
    fields: [],
    confirmedFromQuarantine: false,
    detectedAt: NOW_ISO,
    ...overrides,
  };
}

function report(changes: readonly ChangeEvent[], media: readonly ChangeEvent[]): DailyReport {
  return {
    date: "2026-12-07",
    run: { id: "1", startedAt: NOW_ISO, finishedAt: NOW_ISO, durationMs: 1, result: "success" },
    sources: [],
    changes,
    mediaChanges: media,
    quarantined: [],
    errors: [],
    siteUrl: "https://example.com",
  };
}

function mediaOffering(overrides: Partial<MediaOffering> = {}): MediaOffering {
  return {
    id: "official:openai/gpt-image-2",
    vendor: "openai",
    model: "gpt-image-2",
    modelSlug: "openai/gpt-image-2",
    displayName: "gpt-image-2",
    platform: "official",
    source: "litellm",
    currency: "USD",
    kind: "image",
    unit: "per_image",
    input: null,
    output: 0.005,
    tiers: [
      { label: "low", output: 0.005 },
      { label: "high", output: 0.2 },
    ],
    modalities: ["text"],
    isFree: false,
    stale: false,
    status: "active",
    missingDays: 0,
    sourceUrl: "https://example.com/x",
    notes: null,
    firstSeenAt: "2026-12-07",
    fetchedAt: NOW_ISO,
    publishedAt: NOW_ISO,
    ...overrides,
  };
}

const media = [
  mediaOffering(),
  mediaOffering({ id: "official:openai/gpt-image-2b", displayName: "gpt-image-2b" }),
];

const ctx: ArticleContext = {
  usdCny: 7,
  vendorName: (id) => ({ openai: "OpenAI", deepseek: "DeepSeek" })[id] ?? id,
  platformName: (id) => ({ official: "官方" })[id] ?? id,
  priceOf: () => null,
  mediaPriceOf: (id) => {
    const m = media.find((x) => x.id === id);
    return m ? toMediaPrice(m) : null;
  },
};

const newImages = [
  event(),
  event({
    id: "2026-12-07-official:openai/gpt-image-2b-1",
    offeringId: "official:openai/gpt-image-2b",
    displayName: "gpt-image-2b",
  }),
];

describe("公众号日报：图像 / 视频", () => {
  it("官方视频/图像新模型进正文和标题，价格按张换算成人民币；同厂商同价的合成一张卡", () => {
    const article = buildWechatArticle(report([], newImages), ctx);
    expect(article?.title).toBe("OpenAI 一口气上了 2 款图像模型，最便宜 3.5 分一张");
    const section = article?.html.slice(article.html.indexOf(">图像和视频<")) ?? "";
    expect(section).toContain("gpt-image-2 等 2 款");
    expect(section).toContain("默认</span> 3.5 分一张");
    expect(section).toContain("最贵 1.4 元一张");
    expect(section).toContain("gpt-image-2b");
    // 封面只放品牌和日期，不重复标题
    expect(article?.cover).toEqual({
      kicker: "AI 模型 API 价格日报",
      headline: "12 月 7 日",
      sub: "每天更新的模型价格",
    });
  });

  it("视频/图像变价带单位；OpenRouter 的视频/图像变动不收录", () => {
    const drop = event({
      type: "price_down",
      fields: [{ field: "output", old: 0.01, new: 0.005, pct: -0.5 }],
    });
    const or = event({ platform: "openrouter", offeringId: "openrouter:openai/gpt-image-2" });
    const html = buildWechatArticle(report([], [drop, or]), ctx)?.html ?? "";
    expect(html).toContain("7 分一张");
    expect(html).toContain("<strong>3.5 分一张</strong>");
    expect(buildWechatArticle(report([], [or]), ctx)).toBeNull();
  });

  it("官方下架把文本和视频/图像合在一起列", () => {
    const text = event({
      type: "removed",
      offeringId: "official:deepseek/old",
      vendor: "deepseek",
      displayName: "老模型",
    });
    const image = event({ type: "removed", displayName: "旧图像模型" });
    const html = buildWechatArticle(report([text], [image]), ctx)?.html ?? "";
    const section = html.slice(html.indexOf("官方下架"));
    expect(section).toContain("老模型 · DeepSeek");
    expect(section).toContain("旧图像模型 · OpenAI");
  });
});

describe("看点：标题和摘要", () => {
  const h = (short: string, titles: readonly string[]): Highlight => ({
    score: 1,
    section: "new",
    titles,
    short,
  });

  it("标题按「写法 × 后缀」找第一个放得下的；都放不下时截断最短的写法", () => {
    expect(buildTitle("2026-12-07", h("x", ["短标题"]))).toBe("短标题｜AI 价格日报 12/7");
    expect(buildTitle("2026-12-07", h("x", ["一".repeat(20)]))).toBe(
      `${"一".repeat(20)}｜价格日报 12/7`,
    );
    expect(buildTitle("2026-12-07", h("x", ["一".repeat(40)]))).toHaveLength(32);
    expect(buildTitle("2026-12-07", undefined)).toBe("今日 AI 模型价格变动｜AI 价格日报 12/7");
  });

  it("摘要：写第二、三件事；放不下就少写一件，不够两件时补 fallback", () => {
    expect(buildDigest([h("一".repeat(30), []), h("第二条", [])], "兜底。")).toBe(
      `${"一".repeat(30)}。第二条。`,
    );
    // 50 + 「第二条。」放不下，只写第一条
    expect(buildDigest([h("一".repeat(50), []), h("第二条", [])], "兜底。")).toBe(
      `${"一".repeat(50)}。`,
    );
    expect(buildDigest([h("第二件", [])], "兜底。")).toBe("第二件。兜底。");
    expect(buildDigest([h("一".repeat(60), [])], "兜底。")).toHaveLength(54);
    expect(buildDigest([], "兜底。")).toBe("兜底。");
  });
});

function offering(overrides: Partial<Offering>): Offering {
  return {
    id: "official-cn:deepseek/deepseek-chat",
    vendor: "deepseek",
    model: "deepseek-chat",
    modelSlug: "deepseek/deepseek-chat",
    displayName: "DeepSeek V3",
    platform: "official-cn",
    source: "deepseek",
    currency: "CNY",
    input: 2,
    output: 8,
    cacheRead: null,
    cacheWrite: null,
    contextWindow: 128000,
    maxOutput: null,
    modalities: ["text"],
    isFree: false,
    stale: false,
    status: "active",
    missingDays: 0,
    sourceUrl: "https://example.com/p",
    notes: null,
    firstSeenAt: "2026-10-01",
    fetchedAt: NOW_ISO,
    publishedAt: NOW_ISO,
    ...overrides,
  } as Offering;
}

describe("今日省钱建议", () => {
  const tipCtx: ArticleContext = {
    ...ctx,
    offerings: [
      offering({}),
      offering({
        id: "official:x/qwen-coder",
        model: "qwen-coder",
        displayName: "Qwen Coder",
        vendor: "alibaba",
        platform: "official",
        currency: "USD",
        input: 0.1,
        output: 0.4,
      }),
    ],
    mediaOfferings: media,
  };

  it("按日期轮换国内大模型 / 编程 / 生成图片三个场景", () => {
    const day = (n: number) => new Date(Date.UTC(2026, 11, 7 + n)).toISOString().slice(0, 10);
    const tips = [0, 1, 2].map((n) => savingsTip(day(n), tipCtx) ?? "");
    expect(new Set(tips).size).toBe(TIPS.length);
    expect(tips.some((t) => t.includes("DeepSeek V3"))).toBe(true);
    expect(tips.some((t) => t.includes("Qwen Coder"))).toBe(true);
    expect(tips.some((t) => t.includes("默认档 3.5 分一张"))).toBe(true);
  });

  it("轮到的场景没有数据时换下一个；全都没有时不写", () => {
    const onlyImages = { ...ctx, offerings: [], mediaOfferings: media };
    for (let n = 0; n < 3; n += 1)
      expect(savingsTip(`2026-12-0${n + 1}`, onlyImages)).toContain("gpt-image-2");
    expect(savingsTip("2026-12-07", { ...ctx, offerings: [], mediaOfferings: [] })).toBeNull();
  });

  it("日报末尾带省钱建议", () => {
    const html = buildWechatArticle(report([], newImages), tipCtx)?.html ?? "";
    expect(html.indexOf("顺便说一句")).toBeGreaterThan(html.indexOf(">图像和视频<"));
  });
});

describe("封面与本地数据", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it("生成 900×383 的 PNG 封面", async () => {
    const png = await renderCover(
      { kicker: "AI 价格日报 · 12/7", headline: "OpenAI 上线 8 款图像模型", sub: "图像/视频 8" },
      { rootDir: ROOT, siteUrl: "https://promptso.top" },
    );
    const view = new DataView(png.buffer);
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect(view.getUint32(16)).toBe(COVER_WIDTH);
    expect(view.getUint32(20)).toBe(COVER_HEIGHT);
  }, 30_000);

  it("reportForDate 同时读当天的视频/图像变动", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "wechat-daily-"));
    dirs.push(dir);
    const file = (events: readonly ChangeEvent[]) =>
      JSON.stringify({ schemaVersion: 1, month: "2026-12", events });
    await mkdir(path.join(dir, "changes"), { recursive: true });
    await mkdir(path.join(dir, "media", "changes"), { recursive: true });
    await writeFile(path.join(dir, "changes", "2026-12.json"), file([]));
    await writeFile(
      path.join(dir, "media", "changes", "2026-12.json"),
      file([event(), event({ id: "2026-12-06-official:openai/old-1" })]),
    );
    const r = await reportForDate({
      dataDir: dir,
      siteUrl: "https://example.com",
      date: "2026-12-07",
    });
    expect(r.mediaChanges?.map((e) => e.id)).toEqual(["2026-12-07-official:openai/gpt-image-2-1"]);
  });
});
