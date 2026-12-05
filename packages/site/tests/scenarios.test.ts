import { describe, expect, it } from "vitest";
import type { Offering } from "@aipb/shared";
import { messages } from "../src/lib/i18n";
import { buildSiteModel } from "../src/lib/site-model";
import { baseSlug, SCENARIOS, scenarioById, scenarioRows } from "../src/lib/scenarios";
import { fixtureData, fixtureModel, NOW } from "./helpers";

/** 在夹具上追加几条报价（以 openrouter:moonshot/kimi-k2 为模板） */
function withOfferings(extra: readonly Partial<Offering>[]) {
  const data = fixtureData();
  const latest = data.latest;
  if (!latest) throw new Error("fixture");
  const base = latest.offerings.find((o) => o.id === "openrouter:moonshot/kimi-k2");
  if (!base) throw new Error("fixture");
  const added = extra.map((e) => {
    const vendor = e.vendor ?? "openai";
    const name = e.model ?? "x";
    const platform = e.platform ?? "official";
    return {
      ...base,
      vendor,
      model: name,
      modelSlug: `${vendor}/${name}`,
      displayName: name,
      platform,
      id: `${platform}:${vendor}/${name}`,
      ...e,
    } as Offering;
  });
  return buildSiteModel(
    { ...data, latest: { ...latest, offerings: [...latest.offerings, ...added] } },
    NOW,
  );
}

const slugs = (rows: readonly { info: { slug: string } }[]) => rows.map((r) => r.info.slug);

describe("场景榜单（DEV §3.33）", () => {
  it("有 5 个场景，路径都在 best/ 下且不重复", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual([
      "chinese",
      "long-context",
      "vision",
      "coding",
      "free",
    ]);
    const paths = SCENARIOS.map((s) => s.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.every((p) => /^best\/[a-z-]+\/$/.test(p))).toBe(true);
    expect(scenarioById("vision")?.id).toBe("vision");
  });

  it("每个场景的标题、简称、导语中英文都有", () => {
    for (const locale of ["zh", "en"] as const) {
      const m: Record<string, string> = messages(locale);
      for (const s of SCENARIOS)
        for (const part of ["title", "short", "lead"])
          expect(m[`best.${s.msg}.${part}`], `${locale} ${s.id} ${part}`).toBeTruthy();
    }
  });

  it("国产大模型：只收国内厂商，按最低混合价升序，免费 / 过期 / 下架的报价不参与", () => {
    const rows = scenarioRows(fixtureModel(), "chinese");
    const model = fixtureModel();
    expect(rows.length).toBeGreaterThan(3);
    expect(rows.every((r) => model.vendors.get(r.info.vendor)?.region === "cn")).toBe(true);
    const prices = rows.map((r) => r.best.blended?.usd ?? 0);
    expect(prices).toEqual(prices.toSorted((a, b) => a - b));
    expect(rows.every((r) => !r.best.isFree && !r.best.stale && r.best.status === "active")).toBe(
      true,
    );
    // 智谱 glm-4-flash 只有免费价，字节的报价都过期了
    expect(slugs(rows)).not.toContain("zhipu/glm-4-flash");
    expect(rows.some((r) => r.info.vendor === "bytedance")).toBe(false);
  });

  it("同一模型多个平台时取最便宜的那家，并记下有几个平台", () => {
    const rows = scenarioRows(fixtureModel(), "chinese");
    const glm = rows.find((r) => r.info.slug === "zhipu/glm-4.6");
    expect(glm?.best.platform).toBe("official");
    expect(glm?.platformCount).toBe(2);
  });

  it("百万上下文：上下文 ≥ 100 万 tokens", () => {
    const rows = scenarioRows(fixtureModel(), "long-context");
    expect(slugs(rows)).toEqual(
      expect.arrayContaining([
        "alibaba/qwen-turbo",
        "google/gemini-2.5-flash",
        "anthropic/claude-sonnet-4.5",
      ]),
    );
    expect(rows.every((r) => (r.info.contextWindow ?? 0) >= 1_000_000)).toBe(true);
    expect(slugs(rows)).not.toContain("openai/gpt-5");
  });

  it("能看图：支持图片输入", () => {
    const model = withOfferings([
      { model: "vision-x", modalities: ["text", "image"], input: 0.1, output: 0.4 },
    ]);
    expect(slugs(scenarioRows(model, "vision"))).toEqual(["openai/vision-x"]);
  });

  it("编程专用：按模型名识别 coder / codex / codestral / devstral / -code", () => {
    const model = withOfferings([
      { vendor: "alibaba", model: "qwen3-coder-plus", currency: "CNY", input: 4, output: 16 },
      { vendor: "openai", model: "gpt-5-codex", input: 1.25, output: 10 },
      { vendor: "mistral", model: "devstral-2", input: 0.4, output: 2 },
      { vendor: "moonshot", model: "kimi-k2.7-code", input: 0.6, output: 3 },
      { vendor: "openai", model: "barcode-reader", input: 0.1, output: 0.1 },
    ]);
    expect(slugs(scenarioRows(model, "coding")).toSorted()).toEqual([
      "alibaba/qwen3-coder-plus",
      "mistral/devstral-2",
      "moonshot/kimi-k2.7-code",
      "openai/gpt-5-codex",
    ]);
  });

  it("排除没有官方报价的冷门模型，以及 LoRA、base、OCR、翻译、向量、语音、3B 以下等非通用模型", () => {
    const model = withOfferings([
      {
        vendor: "alibaba",
        model: "qwen3-coder-flash",
        platform: "siliconflow",
        currency: "CNY",
        input: 1,
        output: 4,
      },
      { vendor: "alibaba", model: "qwen2.5-coder-1.5b", currency: "CNY", input: 0.1, output: 0.1 },
      {
        vendor: "deepseek",
        model: "deepseek-coder-7b-base",
        currency: "CNY",
        input: 0.1,
        output: 0.1,
      },
      { vendor: "tencent", model: "hy-mt2-lite", currency: "CNY", input: 0.1, output: 0.1 },
      {
        vendor: "alibaba",
        model: "tongyi-xiaomi-analysis-flash",
        currency: "CNY",
        input: 0.1,
        output: 0.1,
      },
      { vendor: "zhipu", model: "glm-ocr", currency: "CNY", input: 0.1, output: 0.1 },
      { vendor: "google", model: "lyria-3-pro-preview", input: 0, output: 0, isFree: true },
    ]);
    const all = SCENARIOS.flatMap((s) => slugs(scenarioRows(model, s.id)));
    for (const slug of [
      "alibaba/qwen3-coder-flash",
      "alibaba/qwen2.5-coder-1.5b",
      "deepseek/deepseek-coder-7b-base",
      "tencent/hy-mt2-lite",
      "alibaba/tongyi-xiaomi-analysis-flash",
      "zhipu/glm-ocr",
      "google/lyria-3-pro-preview",
    ])
      expect(all).not.toContain(slug);
  });

  it("带日期的快照版、-latest 与主版本只留最便宜的一个", () => {
    const model = withOfferings([
      {
        vendor: "zhipu",
        model: "glm-9",
        currency: "CNY",
        input: 1,
        output: 1,
        contextWindow: 2_000_000,
      },
      {
        vendor: "zhipu",
        model: "glm-9-250414",
        currency: "CNY",
        input: 0.5,
        output: 0.5,
        contextWindow: 2_000_000,
      },
      {
        vendor: "zhipu",
        model: "glm-9-latest",
        currency: "CNY",
        input: 1,
        output: 1,
        contextWindow: 2_000_000,
      },
    ]);
    const glm = slugs(scenarioRows(model, "long-context")).filter((s) =>
      s.startsWith("zhipu/glm-9"),
    );
    expect(glm).toEqual(["zhipu/glm-9-250414"]);
    expect(baseSlug("mistral/codestral-2501")).toBe("mistral/codestral");
    expect(baseSlug("openai/gpt-5.1-codex-2025-11-13")).toBe("openai/gpt-5.1-codex");
    expect(baseSlug("alibaba/qwen3-coder-480b")).toBe("alibaba/qwen3-coder-480b");
  });

  it("免费可用：有免费报价的模型，官方免费排前面", () => {
    const rows = scenarioRows(fixtureModel(), "free");
    expect(slugs(rows)).toEqual(
      expect.arrayContaining(["google/gemini-2.0-flash-exp", "zhipu/glm-4-flash"]),
    );
    expect(rows.every((r) => r.best.isFree)).toBe(true);
    const official = rows.map(
      (r) => r.best.platform === "official" || r.best.platform === "official-cn",
    );
    expect(official).toEqual(official.toSorted((a, b) => Number(b) - Number(a)));
  });

  it("最多 20 条", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      vendor: "zhipu",
      model: `glm-z${i}`,
      currency: "CNY" as const,
      input: i + 1,
      output: i + 1,
    }));
    expect(scenarioRows(withOfferings(many), "chinese")).toHaveLength(20);
  });
});
