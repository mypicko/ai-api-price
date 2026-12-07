import { describe, expect, it } from "vitest";
import {
  gptImageFamily,
  gptImageOutputTokens,
  gptImageTiers,
} from "../../src/sources/openai-image-tokens";

describe("gptImageFamily", () => {
  it("识别 gpt-image-2 / 2.5 / 2.6 及其带日期的快照", () => {
    expect(gptImageFamily("gpt-image-2")).toBe("gpt-image-2");
    expect(gptImageFamily("gpt-image-2-2026-04-21")).toBe("gpt-image-2");
    expect(gptImageFamily("gpt-image-2.5-flare")).toBe("gpt-image-2.5");
    expect(gptImageFamily("gpt-image-2.5-sunburst-2026-09-08")).toBe("gpt-image-2.5");
    expect(gptImageFamily("gpt-image-2.6-sunburst")).toBe("gpt-image-2.6");
    expect(gptImageFamily("GPT-Image-2.6-Flare")).toBe("gpt-image-2.6");
  });

  it("旧型号和未知新型号不换算", () => {
    expect(gptImageFamily("gpt-image-1")).toBeNull();
    expect(gptImageFamily("gpt-image-1.5")).toBeNull();
    expect(gptImageFamily("gpt-image-2.7-flare")).toBeNull();
    expect(gptImageFamily("chatgpt-image-latest")).toBeNull();
  });
});

describe("gptImageOutputTokens（与 OpenAI 官方计算器逐项一致）", () => {
  it("gpt-image-2.6 正方形：low 824（官方页面默认显示值）", () => {
    const tokens = (quality: "low" | "medium" | "high" | "xhigh" | "max") =>
      gptImageOutputTokens({ family: "gpt-image-2.6", quality, width: 1024, height: 1024 });
    expect(tokens("low")).toBe(824);
    expect(tokens("medium")).toBe(1449);
    expect(tokens("high")).toBe(1756);
    expect(tokens("xhigh")).toBe(3122);
    expect(tokens("max")).toBe(7024);
  });

  it("横竖图：短边档数按宽高比缩小", () => {
    const low26 = { family: "gpt-image-2.6" as const, quality: "low" as const };
    expect(gptImageOutputTokens({ ...low26, width: 1536, height: 1024 })).toBe(664);
    expect(gptImageOutputTokens({ ...low26, width: 1024, height: 1536 })).toBe(664);
    const g2 = (quality: "low" | "high", width: number, height: number) =>
      gptImageOutputTokens({ family: "gpt-image-2", quality, width, height });
    expect(g2("low", 1024, 1024)).toBe(196);
    expect(g2("high", 1024, 1024)).toBe(7024);
    expect(g2("high", 1024, 1536)).toBe(5488);
    // 2.5 不乘质量系数
    expect(
      gptImageOutputTokens({ family: "gpt-image-2.5", quality: "low", width: 1024, height: 1024 }),
    ).toBe(196);
  });

  it("短边档数正好是 x.5 时取偶数（与计算器一致）", () => {
    const low25 = (width: number, height: number) =>
      gptImageOutputTokens({ family: "gpt-image-2.5", quality: "low", width, height });
    // 16 / 6.4 = 2.5 → 2
    expect(low25(6400, 1000)).toBe(68);
    // 16 / (1600 / 350) = 3.5 → 4
    expect(low25(1600, 350)).toBe(41);
    // 16 / 3 = 5.33 → 5
    expect(low25(1024, 3072)).toBe(103);
  });

  it("gpt-image-2 不支持的质量档抛错", () => {
    expect(() =>
      gptImageOutputTokens({ family: "gpt-image-2", quality: "max", width: 1024, height: 1024 }),
    ).toThrow(/max/);
  });
});

describe("gptImageTiers", () => {
  it("gpt-image-2.6：5 档质量 × 3 个常用尺寸，按价格升序", () => {
    const tiers = gptImageTiers("gpt-image-2.6", 30e-6);
    expect(tiers).toHaveLength(15);
    expect(tiers[0]).toEqual({ label: "low 1024x1536", output: 0.01992 });
    expect(tiers).toContainEqual({ label: "low 1024x1024", output: 0.02472 });
    expect(tiers).toContainEqual({ label: "medium 1024x1024", output: 0.04347 });
    expect(tiers.at(-1)).toEqual({ label: "max 1024x1024", output: 0.21072 });
    const prices = tiers.map((t) => t.output ?? 0);
    expect(prices).toEqual(prices.toSorted((a, b) => a - b));
  });

  it("gpt-image-2 只有 low / medium / high", () => {
    const tiers = gptImageTiers("gpt-image-2", 30e-6);
    expect(tiers).toHaveLength(9);
    expect(tiers.some((t) => t.label.startsWith("max"))).toBe(false);
    expect(tiers).toContainEqual({ label: "high 1024x1536", output: 0.16464 });
  });
});
