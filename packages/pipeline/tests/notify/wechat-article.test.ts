import type { ChangeEvent } from "@aipb/shared";
import { describe, expect, it } from "vitest";
import {
  buildWechatArticle,
  MAX_DIGEST_LENGTH,
  MAX_TITLE_LENGTH,
  type ArticleContext,
} from "../../src/notify/wechat-article";
import type { DailyReport } from "../../src/notify/types";
import { MAX_OTHER_ROWS } from "../../src/notify/wechat-sections";
import { NOW_ISO } from "../helpers";

function event(overrides: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    id: "2026-10-31-official:deepseek/deepseek-chat-1",
    type: "price_down",
    offeringId: "official:deepseek/deepseek-chat",
    vendor: "deepseek",
    modelSlug: "deepseek/deepseek-chat",
    displayName: "DeepSeek V3",
    platform: "official",
    currency: "CNY",
    fields: [{ field: "output", old: 8, new: 4, pct: -0.5 }],
    confirmedFromQuarantine: false,
    detectedAt: NOW_ISO,
    ...overrides,
  };
}

function report(changes: readonly ChangeEvent[]): DailyReport {
  return {
    date: "2026-10-31",
    run: { id: "1", startedAt: NOW_ISO, finishedAt: NOW_ISO, durationMs: 1, result: "success" },
    sources: [],
    changes,
    quarantined: [],
    errors: [],
    siteUrl: "https://example.com/ai-api-price",
  };
}

const ctx: ArticleContext = {
  usdCny: 7,
  vendorName: (id) => ({ deepseek: "DeepSeek", moonshot: "月之暗面 Kimi" })[id] ?? id,
  platformName: (id) => ({ official: "官方", together: "Together AI" })[id] ?? id,
  priceOf: (offeringId) =>
    offeringId === "official:moonshot/kimi-k3.1-pro"
      ? { input: 2, output: 10, currency: "USD" }
      : null,
};

const newKimi = event({
  id: "2026-10-31-official:moonshot/kimi-k3.1-pro-1",
  type: "new_model",
  offeringId: "official:moonshot/kimi-k3.1-pro",
  vendor: "moonshot",
  modelSlug: "moonshot/kimi-k3.1-pro",
  displayName: "Kimi K3.1 Pro",
  currency: "USD",
  fields: [],
});

describe("buildWechatArticle：公众号日报文章", () => {
  it("没有值得发的变动（只有上下文变化、重新上架、第三方下架）时返回 null", () => {
    const noise = [
      event({ type: "context_change" }),
      event({ type: "restored" }),
      event({ type: "removed", platform: "together", offeringId: "together:x/y" }),
    ];
    expect(buildWechatArticle(report(noise), ctx)).toBeNull();
  });

  it("标题和封面大字写第一件事，封面底行写第二件，摘要留空", () => {
    const small = event({ fields: [{ field: "output", old: 8, new: 6, pct: -0.25 }] });
    const article = buildWechatArticle(report([small, newKimi]), ctx);
    // 名字里已经有厂商名中的「Kimi」，不再写成「月之暗面 Kimi Kimi K3.1 Pro」
    expect(article?.title).toBe("Kimi K3.1 Pro 上线｜AI 价格日报 10/31");
    expect(article?.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    // 摘要留空；封面大字写第一件、底行写第二件
    expect(article?.digest).toBe("");
    expect(article?.cover?.headline).toBe("Kimi K3.1 Pro 上线");
    expect(article?.cover?.sub).toBe("DeepSeek V3 官方降价 25%");
    expect(article?.digest.length).toBeLessThanOrEqual(MAX_DIGEST_LENGTH);
  });

  it("官方涨降价一半以上算大新闻，排在新模型前面；正好一半说「一半」，正好翻倍说「翻倍」", () => {
    const half = buildWechatArticle(report([event(), newKimi]), ctx);
    expect(half?.title).toBe("DeepSeek V3 降价 50%｜AI 价格日报 10/31");
    expect(half?.cover?.headline).toBe("DeepSeek V3 官方降价一半");
    expect(half?.cover?.sub).toBe("Kimi K3.1 Pro 上线");
    const doubled = event({
      type: "price_up",
      fields: [{ field: "output", old: 4, new: 8, pct: 1 }],
    });
    const up = buildWechatArticle(report([doubled, newKimi]), ctx);
    expect(up?.title).toBe("DeepSeek V3 价格翻倍｜AI 价格日报 10/31");
    expect(up?.cover?.headline).toBe("DeepSeek V3 官方价格翻倍");
  });

  it("同一次调价的别名合成一张卡，卡片里列出其它名字", () => {
    const alias = event({
      id: "a2",
      offeringId: "official:deepseek/deepseek-chat-latest",
      displayName: "deepseek-chat-latest",
    });
    const html = buildWechatArticle(report([alias, event()]), ctx)?.html ?? "";
    expect(html).toMatch(/官方降价<\/span><span[^>]*>1</);
    expect(html).toContain("同样调价的还有 deepseek-chat-latest");
  });

  it("没有新模型时标题用降幅最大的官方降价", () => {
    const article = buildWechatArticle(report([event()]), ctx);
    expect(article?.title).toBe("DeepSeek V3 降价 50%｜AI 价格日报 10/31");
  });

  it("标题放不下时先缩短、去掉日期后缀，再去掉涨跌幅，不把名字截成半截", () => {
    // 带厂商名的写法 35 字放不下，换成不带厂商名的，日期后缀也放不下就去掉
    const mid = event({ displayName: "GPT-5.6 Lunas Ultra" });
    expect(buildWechatArticle(report([mid]), ctx)?.title).toBe("GPT-5.6 Lunas Ultra 降价 50%");
    const long = event({ displayName: "deepseek-reasoner-ultra-2026" });
    const title = buildWechatArticle(report([long]), ctx)?.title ?? "";
    expect(title).toBe("deepseek-reasoner-ultra-2026 降价");
    expect(title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
  });

  it("名字怎么都放不下时改用厂商名", () => {
    const longDrop = event({ displayName: "deepseek-reasoner-ultra-max-2026-12-01" });
    expect(buildWechatArticle(report([longDrop]), ctx)?.title).toBe(
      "DeepSeek 降价 50%｜AI 价格日报 10/31",
    );
  });

  it("厂商名也放不下时用通用说法", () => {
    const longVendor = event({
      displayName: "north-mini-code-1.0-ultra-max-2026",
      vendor: "a-very-long-vendor-name-incorporated",
    });
    const title = buildWechatArticle(report([longVendor]), ctx)?.title ?? "";
    expect(title).toBe("模型降价｜AI 价格日报 10/31");
    expect(title).not.toContain("…");
  });

  it("正文：新模型补上当天价格，价格变动写出新旧价和涨跌幅，阅读原文指向网站", () => {
    const article = buildWechatArticle(report([event(), newKimi]), ctx);
    expect(article?.html).toContain("Kimi K3.1 Pro");
    expect(article?.html).toContain("14 元");
    expect(article?.html).toContain("8 元");
    expect(article?.html).toContain("4 元");
    expect(article?.html).toContain("-50%");
    // 公众号专用落地页：内容同 /changes/，路径单独统计公众号带来的访问
    expect(article?.contentSourceUrl).toBe("https://example.com/ai-api-price/changes/wechat/");
    // 公众号正文不允许脚本，外链也点不了
    expect(article?.html).not.toMatch(/<script|<a\s/i);
  });

  it("第三方平台的变动放在「其他平台」里一行一条，按幅度排序，超出上限的写「另有 N 条」", () => {
    const many = Array.from({ length: MAX_OTHER_ROWS + 2 }, (_, i) =>
      event({
        id: `e${i}`,
        offeringId: `together:x/m${i}`,
        platform: "together",
        displayName: `第三方${i}号`,
        fields: [{ field: "input", old: 1, new: 1 - (i + 1) / 100, pct: -(i + 1) / 100 }],
      }),
    );
    const html = buildWechatArticle(
      report([...many, event({ displayName: "官方模型" })]),
      ctx,
    )?.html;
    if (!html) throw new Error("article");
    const biggest = `第三方${MAX_OTHER_ROWS + 1}号`;
    expect(html.indexOf("官方降价")).toBeLessThan(html.indexOf(">第三方平台<"));
    expect(html.indexOf(">第三方平台<")).toBeLessThan(html.indexOf(biggest));
    expect(html.indexOf(biggest)).toBeLessThan(html.indexOf(`第三方${MAX_OTHER_ROWS}号`));
    expect(html).toContain("Together AI");
    expect(html).not.toContain("第三方0号");
    expect(html).toContain("另有 2 条");
  });

  it("只有第三方平台的变动时不发（留给周报）", () => {
    const other = event({ platform: "together", offeringId: "together:x/y" });
    const added = { ...newKimi, platform: "together", offeringId: "together:moonshot/kimi" };
    expect(buildWechatArticle(report([other, added]), ctx)).toBeNull();
  });

  it("第三方降价后比官方价还便宜时写明平台；正文那一行标出便宜多少", () => {
    const glm = event({
      offeringId: "together:zhipu/glm-5.2",
      modelSlug: "zhipu/glm-5.2",
      vendor: "zhipu",
      displayName: "GLM 5.2",
      platform: "together",
      fields: [{ field: "input", old: 7, new: 2, pct: -0.71 }],
    });
    const article = buildWechatArticle(report([event(), glm]), {
      ...ctx,
      priceOf: (id) => (id === glm.offeringId ? { input: 2, output: 6, currency: "CNY" } : null),
      officialPriceOf: (slug) =>
        slug === "zhipu/glm-5.2" ? { input: 4, output: 16, currency: "CNY" } : null,
    });
    // 混合价 (3×2+6)/4 = 3，官方 (3×4+16)/4 = 7，便宜 57%：写在封面底行，正文那一行也标出来
    expect(article?.cover?.sub).toBe("GLM 5.2 在 Together AI 比官方便宜 57%");
    const row = article?.html.slice(article.html.indexOf(">GLM 5.2<")) ?? "";
    expect(row).toContain("比官方便宜 57%");
    // 标题仍然用官方变动
    expect(article?.title).toContain("DeepSeek V3");
  });

  it("不收录 OpenRouter 聚合价（取最便宜服务商、天天波动），只有它时返回 null", () => {
    const or = event({
      displayName: "GLM 5.3",
      platform: "openrouter",
      offeringId: "openrouter:zhipu/glm-5.3",
    });
    expect(buildWechatArticle(report([or]), ctx)).toBeNull();
    expect(buildWechatArticle(report([or, event()]), ctx)?.html).not.toContain("GLM 5.3");
  });

  it("同一个新模型在国内站、国际站同时上线只写一张卡；价格相同只写一行", () => {
    const cn = {
      ...newKimi,
      id: "cn-kimi",
      platform: "official-cn",
      offeringId: "official-cn:moonshot/kimi-k3.1-pro",
    };
    const article = buildWechatArticle(report([newKimi, cn]), {
      ...ctx,
      priceOf: () => ({ input: 2, output: 10, currency: "USD" }),
    });
    const html = article?.html ?? "";
    const section = html.slice(html.indexOf(">新模型<"));
    expect(section.match(/Kimi K3\.1 Pro/g)).toHaveLength(1);
    expect(section).toContain("官方、official-cn");
    expect(section.match(/70 元/g)).toHaveLength(1);
  });

  it("同一个新模型各平台价格不同时，按价格分行并注明平台", () => {
    const cn = {
      ...newKimi,
      id: "cn-kimi",
      platform: "official-cn",
      offeringId: "official-cn:moonshot/kimi-k3.1-pro",
    };
    const html =
      buildWechatArticle(report([newKimi, cn]), {
        ...ctx,
        priceOf: (id) =>
          id.startsWith("official-cn")
            ? { input: 3, output: 12, currency: "USD" }
            : { input: 2, output: 10, currency: "USD" },
      })?.html ?? "";
    const section = html.slice(html.indexOf(">新模型<"));
    expect(section.indexOf("官方")).toBeLessThan(section.indexOf("70 元"));
    expect(section.indexOf("official-cn")).toBeLessThan(section.indexOf("84 元"));
  });

  it("正文不重复标题：没有导语和日期行，标题那件事所在的小节排第一", () => {
    const other = event({
      id: "o",
      offeringId: "together:x/y",
      platform: "together",
      displayName: "第三方模型",
    });
    const small = event({ fields: [{ field: "output", old: 8, new: 6, pct: -0.25 }] });
    const html = buildWechatArticle(report([small, other, newKimi]), ctx)?.html ?? "";
    expect(html).not.toContain("10 月 31 日");
    expect(html).not.toContain("今日看点");
    expect(html).not.toMatch(/另外，|<strong>[^<]*官方降价/);
    // 标题是 Kimi 上线 → 「新模型」排第一；单位说明挪到文末
    expect(html.indexOf(">新模型<")).toBeLessThan(html.indexOf(">官方降价<"));
    expect(html.indexOf(">官方降价<")).toBeLessThan(html.indexOf(">第三方平台<"));
    expect(html.indexOf("文本模型的价格")).toBeGreaterThan(html.indexOf(">第三方平台<"));
  });

  it("标题是第三方比官方便宜时，第三方平台一节排到最前", () => {
    const glm = event({
      id: "g",
      offeringId: "together:zhipu/glm-5.2",
      modelSlug: "zhipu/glm-5.2",
      displayName: "GLM 5.2",
      platform: "together",
      fields: [{ field: "input", old: 7, new: 2, pct: -0.71 }],
    });
    const removed = event({ id: "r", type: "removed", displayName: "旧模型" });
    const article = buildWechatArticle(report([removed, glm]), {
      ...ctx,
      priceOf: () => ({ input: 2, output: 6, currency: "CNY" }),
      officialPriceOf: () => ({ input: 4, output: 16, currency: "CNY" }),
    });
    expect(article?.title).toContain("GLM 5.2 在 Together AI 降价 71%");
    const html = article?.html ?? "";
    expect(html.indexOf(">第三方平台<")).toBeLessThan(html.indexOf(">官方下架<"));
  });

  it("价格一律按人民币显示：美元价按汇率换算，开头注明汇率", () => {
    const html = buildWechatArticle(report([event(), newKimi]), ctx)?.html ?? "";
    expect(html).not.toContain("$");
    expect(html).toContain("14 元");
    expect(html).toContain("70 元");
    expect(html).toContain("1 美元 ≈ 7.00 元");
  });

  it("美元价格变动的新旧价都换算成人民币", () => {
    const usd = event({
      currency: "USD",
      fields: [{ field: "input", old: 1, new: 0.5, pct: -0.5 }],
    });
    const html = buildWechatArticle(report([usd]), ctx)?.html ?? "";
    expect(html).toContain("7 元");
    expect(html).toContain("3.5 元");
    expect(html).toContain("-50%");
  });

  it("没有汇率时按原币种显示，不写汇率说明", () => {
    const html = buildWechatArticle(report([newKimi]), { ...ctx, usdCny: null })?.html ?? "";
    expect(html).toContain("$2.00");
    expect(html).not.toContain("美元 ≈");
  });

  it("模型名等文字会转义", () => {
    const html = buildWechatArticle(report([event({ displayName: "<b>X</b>" })]), ctx)?.html;
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
  });
});
