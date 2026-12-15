import { describe, expect, it } from "vitest";
import { messages } from "../src/lib/i18n";
import { sitemapPaths } from "../src/lib/endpoints";
import {
  compareVersion,
  familyOf,
  formatRatio,
  mergeVersusHistory,
  pairsFor,
  popularPairs,
  siteVersus,
  urlKey,
  usageCost,
  USAGE_EXAMPLES,
  versionOf,
  versusPairs,
  versusPath,
  versusPool,
  versusVerdict,
  type VersusModel,
} from "../src/lib/versus";
import { buildSiteModel } from "../src/lib/site-model";
import { fixtureData, fixtureModel, NOW, withOfferings } from "./helpers";

const keys = (pool: readonly VersusModel[]) => pool.map((m) => m.info.slug);

describe("模型两两对比（DEV §3.34）", () => {
  it("网址片段只留小写字母、数字、点和连字符", () => {
    expect(urlKey("GPT-5.1 Mini")).toBe("gpt-5.1-mini");
    expect(urlKey("qwen3:max//preview")).toBe("qwen3-max-preview");
    expect(urlKey("-a--b-")).toBe("a-b");
  });

  it("系列名去掉版本号，版本号按数字逐位比较", () => {
    expect(familyOf("claude-opus-4.5")).toBe("claude-opus");
    expect(familyOf("claude-opus-5.5")).toBe("claude-opus");
    expect(familyOf("glm-4-250414")).toBe("glm");
    expect(versionOf("qwen3.8-27b")).toEqual([3.8, 27]);
    expect(compareVersion([5.5], [4.5])).toBeGreaterThan(0);
    expect(compareVersion([4], [4, 1])).toBeLessThan(0);
    expect(compareVersion([3, 1], [3, 1])).toBe(0);
  });

  it("热门池：只收有官方付费价的通用模型，同系列只留最新版，按厂商轮流取", () => {
    const model = withOfferings([
      { vendor: "anthropic", model: "claude-opus-9", input: 5, output: 25 },
      { vendor: "anthropic", model: "claude-opus-8", input: 5, output: 25 },
      { vendor: "openai", model: "only-free", isFree: true, input: 0, output: 0 },
    ]);
    const pool = versusPool(model);
    const slugs = keys(pool);
    expect(slugs).toContain("anthropic/claude-opus-9");
    expect(slugs).not.toContain("anthropic/claude-opus-8");
    expect(slugs).not.toContain("openai/only-free");
    // 字节的报价都过期了；智谱 glm-4-flash 只有免费价
    expect(pool.some((m) => m.info.vendor === "bytedance")).toBe(false);
    expect(slugs).not.toContain("zhipu/glm-4-flash");
    // 第一轮每个厂商各出一个
    const vendors = new Set(pool.map((m) => m.info.vendor));
    const firstRound = pool.slice(0, vendors.size).map((m) => m.info.vendor);
    expect(new Set(firstRound).size).toBe(vendors.size);
    expect(pool.map((m) => m.rank)).toEqual(pool.map((_, i) => i));
  });

  it("池子大小有上限，key 唯一（重名时加厂商前缀）", () => {
    const model = withOfferings([
      { vendor: "openai", model: "same-name", input: 1, output: 2 },
      { vendor: "mistral", model: "same-name", input: 1, output: 2 },
    ]);
    const pool = versusPool(model, 100);
    const pool3 = versusPool(model, 3);
    expect(pool3).toHaveLength(3);
    const ks = pool.map((m) => m.key);
    expect(new Set(ks).size).toBe(ks.length);
    expect(ks).toEqual(expect.arrayContaining(["openai-same-name", "mistral-same-name"]));
  });

  it("每对只生成一页：n 个模型 n(n-1)/2 对，路径按 key 字母序，正反顺序同一路径", () => {
    const pool = versusPool(fixtureModel());
    const pairs = versusPairs(pool);
    expect(pairs).toHaveLength((pool.length * (pool.length - 1)) / 2);
    expect(new Set(pairs.map((p) => p.path)).size).toBe(pairs.length);
    for (const p of pairs) {
      expect(p.a.key < p.b.key).toBe(true);
      expect(p.path).toBe(`vs/${p.a.key}-vs-${p.b.key}/`);
      expect(versusPath(p.b, p.a)).toBe(p.path);
      expect(p.path).toMatch(/^vs\/[a-z0-9.-]+-vs-[a-z0-9.-]+\/$/);
    }
  });

  it("结论：便宜的一方和倍数；差距不到 10% 算差不多", () => {
    const pool = versusPool(fixtureModel());
    const [x, y] = pool.toSorted((a, b) => (a.best.blended?.usd ?? 0) - (b.best.blended?.usd ?? 0));
    if (!x || !y) throw new Error("fixture");
    const v = versusVerdict(y, x);
    const ratio = (y.best.blended?.usd ?? 0) / (x.best.blended?.usd ?? 1);
    if (ratio >= 1.1) {
      expect(v.cheaper?.info.slug).toBe(x.info.slug);
      expect(v.pricier?.info.slug).toBe(y.info.slug);
    }
    expect(v.ratio).toBeCloseTo(ratio);
    const tie = versusVerdict(x, x);
    expect(tie.cheaper).toBeNull();
    expect(tie.ratio).toBe(1);
    expect(formatRatio(1.234)).toBe("1.2");
    expect(formatRatio(12.6)).toBe("13");
  });

  it("月成本 = 输入量 × 输入价 + 输出量 × 输出价（每百万 tokens）", () => {
    const model = withOfferings([{ vendor: "openai", model: "cost-x", input: 2, output: 8 }]);
    const m = versusPool(model, 100).find((p) => p.info.slug === "openai/cost-x");
    if (!m) throw new Error("missing");
    const chat = USAGE_EXAMPLES.find((u) => u.id === "chat");
    if (!chat) throw new Error("missing");
    expect(usageCost(m.best, chat, "USD")).toBeCloseTo(10 * 2 + 3 * 8);
    const cny = usageCost(m.best, chat, "CNY");
    expect(cny).toBeCloseTo(44 * model.usdCny);
  });

  it("去哪买：按混合价从低到高，同价时官方排前面，不含免费报价", () => {
    const model = withOfferings([
      { vendor: "openai", model: "tie-x", platform: "openrouter", input: 1, output: 4 },
      { vendor: "openai", model: "tie-x", platform: "official", input: 1, output: 4 },
      { vendor: "openai", model: "tie-x", platform: "azure", input: 0.9, output: 3.6 },
      { vendor: "openai", model: "tie-x", platform: "groq", isFree: true, input: 0, output: 0 },
    ]);
    const m = versusPool(model, 100).find((p) => p.info.slug === "openai/tie-x");
    expect(m?.cheapest.map((o) => o.platform)).toEqual(["azure", "official", "openrouter"]);
    expect(m?.official?.platform).toBe("official");
  });

  it("相关对比按对手排名排序，可排除当前页；热门对比优先跨厂商", () => {
    const { pool, pairs } = siteVersus(fixtureModel());
    const first = pool[0];
    if (!first) throw new Error("fixture");
    const related = pairsFor(pairs, first.info.slug, 5);
    expect(related.length).toBeLessThanOrEqual(5);
    expect(related.every((p) => p.a === first || p.b === first)).toBe(true);
    const other = related.map((p) => (p.a === first ? p.b : p.a).rank);
    expect(other).toEqual(other.toSorted((a, b) => a - b));
    const excluded = pairsFor(pairs, first.info.slug, 5, related[0]?.path);
    expect(excluded.map((p) => p.path)).not.toContain(related[0]?.path);
    const popular = popularPairs(pairs);
    const cross = popular.map((p) => p.a.info.vendor !== p.b.info.vendor);
    expect(cross).toEqual(cross.toSorted((a, b) => Number(b) - Number(a)));
  });

  it("siteVersus 同一份数据只算一次；全部对比页和入口页进 sitemap", () => {
    const model = fixtureModel();
    expect(siteVersus(model)).toBe(siteVersus(model));
    const paths = sitemapPaths(model);
    expect(paths).toContain("vs/");
    for (const p of siteVersus(model).pairs) expect(paths).toContain(p.path);
  });

  it("生成过的对比页：掉出热门池后两个模型都还能比就保留，否则记为 retired；记录按 path 合并", () => {
    const model = fixtureModel();
    const { pool, pairs } = siteVersus(model);
    const [x, y] = pool;
    if (!x || !y) throw new Error("fixture");
    const removed = model.models.find((m) => m.status === "removed")?.slug ?? "nobody/gone";
    // 模拟以前：池子里还有一个现在被挤出去的模型（这里换个 key 当作以前的网址）
    const history = [
      {
        path: "vs/old-a-vs-old-b/",
        a: x.info.slug,
        aKey: "old-a",
        b: y.info.slug,
        bKey: "old-b",
        firstSeen: "2026-12-01",
      },
      {
        path: "vs/gone-vs-old-a/",
        a: removed,
        aKey: "gone",
        b: x.info.slug,
        bKey: "old-a",
        firstSeen: "2026-12-01",
      },
      ...mergeVersusHistory([], pairs.slice(0, 1), "2026-12-01"),
    ];
    const next = siteVersus(buildSiteModel({ ...fixtureData(), versusHistory: history }, NOW));
    const kept = next.byPath.get("vs/old-a-vs-old-b/");
    expect(kept?.a.info.slug).toBe(x.info.slug);
    expect(kept?.a.key).toBe("old-a");
    expect(next.retired).toEqual(["vs/gone-vs-old-a/"]);
    // 当前池子里的对比不重复
    expect(next.pairs).toHaveLength(pairs.length + 1);
    expect(
      sitemapPaths(buildSiteModel({ ...fixtureData(), versusHistory: history }, NOW)),
    ).not.toContain("vs/gone-vs-old-a/");

    const merged = mergeVersusHistory(history, pairs, "2026-12-15");
    expect(merged.map((r) => r.path)).toEqual(merged.map((r) => r.path).toSorted());
    expect(merged.find((r) => r.path === "vs/old-a-vs-old-b/")?.firstSeen).toBe("2026-12-01");
    expect(merged).toHaveLength(pairs.length + 2);
    expect(merged.find((r) => r.path === pairs[1]?.path)?.firstSeen).toBe("2026-12-15");
  });

  it("文案中英文齐全（三种用量）", () => {
    for (const locale of ["zh", "en"] as const) {
      const m: Record<string, string> = messages(locale);
      for (const u of USAGE_EXAMPLES) expect(m[`vs.usage.${u.id}`]).toBeTruthy();
      for (const k of ["vs.title", "vs.hubTitle", "vs.verdictCheaper", "vs.verdictTie"])
        expect(m[k], `${locale} ${k}`).toBeTruthy();
    }
  });
});
