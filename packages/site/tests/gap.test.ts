import { describe, expect, it } from "vitest";
import { cnIntlRows } from "../src/lib/cn-intl";
import { allGaps, gapFor } from "../src/lib/gap";
import { buildSiteModel } from "../src/lib/site-model";
import { fixtureData, fixtureModel, NOW } from "./helpers";

const model = fixtureModel();

describe("gap：国内外价差", () => {
  it("夹具里同时有国内人民币官方价和 OpenRouter 价的模型都会算出价差", () => {
    const slugs = allGaps(model)
      .map((g) => g.modelSlug)
      .toSorted();
    expect(slugs).toEqual(["alibaba/qwen3-max", "deepseek/deepseek-chat", "moonshot/kimi-k2"]);
  });

  it("价差 = (国内 − OpenRouter) / OpenRouter，按混合价（美元）比较", () => {
    const gap = gapFor(model, "deepseek/deepseek-chat");
    if (!gap) throw new Error("fixture");
    const a = gap.domestic.blended?.usd ?? 0;
    const b = gap.openrouter.blended?.usd ?? 0;
    expect(gap.pct).toBeCloseTo((a - b) / b, 10);
    expect(gap.domestic.currency).toBe("CNY");
    expect(gap.openrouter.platform).toBe("openrouter");
  });

  it("国内站优先；国际厂商（美元官方价）不算国内价；缺一边时为 null", () => {
    const official = model.offeringsById.get("official:deepseek/deepseek-chat");
    if (!official) throw new Error("fixture");
    const cn = { ...official, id: "official-cn:deepseek/deepseek-chat", platform: "official-cn" };
    const offeringsById = new Map(model.offeringsById);
    offeringsById.set(cn.id, cn);
    expect(gapFor({ ...model, offeringsById }, "deepseek/deepseek-chat")?.domestic.platform).toBe(
      "official-cn",
    );
    expect(gapFor(model, "openai/gpt-5")).toBeNull();
    expect(gapFor(model, "nope/nope")).toBeNull();
  });

  it("OpenRouter 价比同模型其它平台中位数低 3 倍以上时视为异常，不算价差", () => {
    const data = fixtureData();
    const latest = data.latest;
    if (!latest) throw new Error("fixture");
    const or = latest.offerings.find((o) => o.id === "openrouter:deepseek/deepseek-chat");
    if (!or) throw new Error("fixture");
    // 对照报价：官方、硅基流动、再加一个平台
    const peer = { ...or, id: "together:deepseek/deepseek-chat", platform: "together" };
    const cheap = { ...or, input: 0.01 };
    const offerings = latest.offerings.filter((o) => o.id !== or.id).concat([peer, cheap]);
    const outlierModel = buildSiteModel({ ...data, latest: { ...latest, offerings } }, NOW);
    expect(gapFor(outlierModel, "deepseek/deepseek-chat")).toBeNull();
    expect(allGaps(outlierModel).map((g) => g.modelSlug)).not.toContain("deepseek/deepseek-chat");
  });

  it("按价差绝对值降序", () => {
    const pcts = allGaps(model).map((g) => Math.abs(g.pct));
    expect(pcts).toEqual(pcts.toSorted((a, b) => b - a));
  });

  describe("只比较同一版本", () => {
    /** 官方模型名不带版本号、版本写在展示名里（DeepSeek 的做法） */
    function withVersions(domesticName: string, openrouter: readonly [string, string, number][]) {
      const data = fixtureData();
      const latest = data.latest;
      const official = latest?.offerings.find((o) => o.id === "official:deepseek/deepseek-chat");
      const or = latest?.offerings.find((o) => o.id === "openrouter:deepseek/deepseek-chat");
      if (!latest || !official || !or) throw new Error("fixture");
      const slug = (m: string) => ({ model: m, modelSlug: `deepseek/${m}` });
      const added = [
        {
          ...official,
          ...slug("deepseek-v4-pro"),
          id: "official:deepseek/deepseek-v4-pro",
          displayName: domesticName,
          input: 9,
          output: 27,
        },
        ...openrouter.map(([m, displayName, input]) => ({
          ...or,
          ...slug(m),
          id: `openrouter:deepseek/${m}`,
          displayName,
          input,
          output: input * 3,
        })),
      ];
      const offerings = [...latest.offerings, ...added];
      return buildSiteModel({ ...data, latest: { ...latest, offerings } }, NOW);
    }
    const OLD = ["deepseek-v4-pro", "DeepSeek V4 Pro 0423", 0.8] as const;
    const NEW = ["deepseek-v4-pro-0813", "DeepSeek V4 Pro 0813", 1.32] as const;
    const SLUG = "deepseek/deepseek-v4-pro";
    /** 官方价归到带版本的页面（version-pages.ts），价差也显示在那一页 */
    const PAGE = "deepseek/deepseek-v4-pro-0813";

    it("官方是 0813 时，取 OpenRouter 的 0813，不取同名的 0423", () => {
      const m = withVersions("DeepSeek-V4-Pro-0813", [[...OLD], [...NEW]]);
      const gap = gapFor(m, PAGE);
      expect(gap?.openrouter.id).toBe("openrouter:deepseek/deepseek-v4-pro-0813");
      expect(allGaps(m).find((g) => g.modelSlug === PAGE)?.pct).toBe(gap?.pct);
      const row = cnIntlRows(m).find((r) => r.modelSlug === PAGE);
      expect(row?.openrouter?.id).toBe("openrouter:deepseek/deepseek-v4-pro-0813");
      expect(row?.openrouterPct).toBe(gap?.pct);
    });

    it("OpenRouter 没有同版本时不比较", () => {
      const m = withVersions("DeepSeek-V4-Pro-0813", [[...OLD]]);
      for (const slug of [SLUG, PAGE]) {
        expect(gapFor(m, slug)).toBeNull();
        expect(cnIntlRows(m).map((r) => r.modelSlug)).not.toContain(slug);
      }
    });

    it("官方没写版本、OpenRouter 标了 slug 里没有的版本：无法确认同版本，不比较", () => {
      expect(gapFor(withVersions("DeepSeek-V4-Pro", [[...OLD]]), SLUG)).toBeNull();
    });

    it("官方模型名是滚动别名时，按展示名里的完整型号匹配", () => {
      const m = withVersions("DeepSeek-V4.1-Flash-1214", [
        ["deepseek-v4.1-flash-1214", "DeepSeek V4.1 Flash 1214", 1.32],
      ]);
      const page = "deepseek/deepseek-v4.1-flash-1214";
      expect(gapFor(m, page)?.openrouter.modelSlug).toBe(page);
    });

    it("两边都没有版本后缀时按 slug 匹配", () => {
      const m = withVersions("DeepSeek-V4-Pro", [["deepseek-v4-pro", "DeepSeek V4 Pro", 1.3]]);
      expect(gapFor(m, SLUG)?.openrouter.modelSlug).toBe(SLUG);
    });
  });
});
