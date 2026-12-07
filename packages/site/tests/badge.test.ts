import { describe, expect, it } from "vitest";
import { badgePath, badgeResponse, badgeSvg, modelBadge, textWidth } from "../src/lib/badge";
import { findModel } from "../src/lib/site-model";
import { fixtureModel, withOfferings } from "./helpers";

describe("价格徽章（DEV §3.35）", () => {
  it("文字宽度：全角按字号，窄字符更窄", () => {
    expect(textWidth("中文")).toBe(22);
    expect(textWidth("ii")).toBeLessThan(textWidth("mm"));
  });

  it("SVG：转义特殊字符，宽度 = 两段之和，带无障碍标题", () => {
    const svg = badgeSvg({ label: "A<b>&c", value: "$1 / $2", color: "#123456" });
    expect(svg).toContain("A&lt;b&gt;&amp;c");
    expect(svg).not.toContain("<b>");
    expect(svg).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="\d+" height="20" role="img"/,
    );
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain("<title>A&lt;b&gt;&amp;c: $1 / $2</title>");
  });

  it("过长的模型名截断", () => {
    const svg = badgeSvg({ label: "x".repeat(80), value: "v", color: "#000" });
    expect(svg).toContain(`${"x".repeat(39)}…`);
  });

  it("最低在售付费价：美元英文 /1M，人民币中文 /百万", () => {
    const model = withOfferings([
      { vendor: "openai", model: "badge-x", input: 1.25, output: 10 },
      { vendor: "openai", model: "badge-x", platform: "openrouter", input: 2, output: 12 },
    ]);
    const info = findModel(model, "openai/badge-x");
    if (!info) throw new Error("missing");
    expect(modelBadge(info, "USD", "en")).toEqual({
      label: "badge-x",
      value: "$1.25 / $10.00 /1M",
      color: "#2563eb",
    });
    expect(modelBadge(info, "CNY", "zh").value).toMatch(/^¥[\d.]+ \/ ¥[\d.]+ \/百万$/);
  });

  it("只有免费报价显示免费；没有在售报价显示暂无", () => {
    const model = withOfferings([
      { vendor: "openai", model: "free-x", isFree: true, input: 0, output: 0 },
      { vendor: "openai", model: "gone-x", input: 1, output: 1, stale: true },
    ]);
    const free = findModel(model, "openai/free-x");
    const gone = findModel(model, "openai/gone-x");
    if (!free || !gone) throw new Error("missing");
    expect(modelBadge(free, "CNY", "zh").value).toBe("免费");
    expect(modelBadge(free, "USD", "en").value).toBe("free");
    expect(modelBadge(gone, "USD", "en").value).toBe("n/a");
    expect(modelBadge(gone, "CNY", "zh").value).toBe("暂无报价");
  });

  it("路径：人民币版在 badge/cny/ 下；响应是 SVG", async () => {
    expect(badgePath("openai/gpt-5", "USD")).toBe("badge/openai/gpt-5.svg");
    expect(badgePath("openai/gpt-5", "CNY")).toBe("badge/cny/openai/gpt-5.svg");
    const info = fixtureModel().models[0];
    if (!info) throw new Error("fixture");
    const res = badgeResponse(info, "CNY");
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
    expect(await res.text()).toMatch(/^<svg /);
  });
});
