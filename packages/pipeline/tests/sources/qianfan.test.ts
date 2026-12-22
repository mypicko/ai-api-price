import { readFile } from "node:fs/promises";
import path from "node:path";
import { RawOfferingSchema } from "@aipb/shared";
import { describe, expect, it } from "vitest";
import { silentLogger } from "../../src/core/logger";
import { parseQianfanHtml, QIANFAN_URL, qianfanSource } from "../../src/sources/qianfan";
import { ALL_SOURCES } from "../../src/sources/registry";
import { sourcePriority } from "../../src/steps/normalize";
import { createFakeHttp, FIXTURES_DIR, noopBrowser, NOW, ROOT_DIR } from "../helpers";

/** 2026-11-20：单位是元/千tokens；2026-12-23：单位改为元/百万tokens，表格结构不变 */
const PER_1K_PAGE = "2026-11-20";
const PER_1M_PAGE = "2026-12-23";
const loadFixture = (date = PER_1M_PAGE): Promise<string> =>
  readFile(path.join(FIXTURES_DIR, `qianfan/${date}.html`), "utf8");
const byName = async (name: string, date = PER_1M_PAGE) =>
  parseQianfanHtml(await loadFixture(date)).find((o) => o.modelName === name);

/** 最小页面：h3 章节 + h4「按量后付费」+ 一张价格表 */
const page = (h3: string, rows: string) =>
  `<h3>${h3}</h3><h4>按量后付费</h4><table><tr><th>模型名称</th><th>版本名称</th><th>服务内容</th><th>子项</th><th>在线推理</th><th>批量推理</th><th>单位</th></tr>${rows}</table>`;

describe("source/qianfan（百度千帆国内站人民币价）", () => {
  it("只收百度自家 ERNIE 模型，不收千帆转售的 DeepSeek / GLM / Kimi 等", async () => {
    const offerings = parseQianfanHtml(await loadFixture());
    const names = offerings.map((o) => o.modelName);
    expect(names).toEqual(
      expect.arrayContaining(["ERNIE-5.5-Flash", "ERNIE-5.1", "ERNIE-Light-DT"]),
    );
    expect(names.every((n) => n.startsWith("ERNIE"))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
    for (const offering of offerings) {
      expect(offering).toMatchObject({
        vendorHint: "baidu",
        currency: "CNY",
        unit: "per_1m",
        sourceUrl: QIANFAN_URL,
      });
      expect(RawOfferingSchema.safeParse(offering).success).toBe(true);
    }
  });

  it("峰谷计价取高峰时段价格，空闲时段写进备注", async () => {
    const flash = await byName("ERNIE-5.5-Flash");
    expect(flash).toMatchObject({ unit: "per_1m", input: 2, output: 8, cacheRead: 0.2 });
    expect(flash?.notes).toContain("空闲时段");
  });

  it("按输入长度分档的价格生成阶梯价", async () => {
    const ernie51 = await byName("ERNIE-5.1");
    expect(ernie51).toMatchObject({ displayName: "ERNIE 5.1", input: 4, output: 18 });
    expect(ernie51?.tiers).toEqual([
      { minInputTokens: 0, maxInputTokens: 32000, input: 4, output: 18 },
      { minInputTokens: 32000, maxInputTokens: 128000, input: 6, output: 22 },
    ]);
    expect(await byName("ERNIE-Light-DT")).toMatchObject({ input: 8, output: 28, cacheRead: 0.8 });
  });

  it("单位是元/千tokens 的旧版页面仍能解析，活动价取原价并写进备注", async () => {
    const flash = await byName("ERNIE-5.5-Flash", PER_1K_PAGE);
    expect(flash).toMatchObject({
      unit: "per_1k",
      input: 0.002,
      output: 0.008,
      cacheRead: 0.0002,
    });
    expect(flash?.notes).toContain("活动价");
    expect(await byName("ERNIE-5.1", PER_1K_PAGE)).toMatchObject({ unit: "per_1k", input: 0.004 });
  });

  it("跳过无法识别的单位，以及与同一模型前面各行不一致的单位", () => {
    const row = (item: string, price: string, unit: string) =>
      `<tr><td>ERNIE-X</td><td>ERNIE-X</td><td>推理服务</td><td>${item}</td><td>${price}</td><td>-</td><td>${unit}</td></tr>`;
    const html = page(
      "文本生成",
      row("命中缓存", "3", "元/次") +
        row("输入", "2", "元/百万tokens") +
        row("输出", "0.008", "元/千tokens"),
    );
    const [offering] = parseQianfanHtml(html);
    expect(offering).toMatchObject({ unit: "per_1m", input: 2, output: null });
    expect(offering).not.toHaveProperty("cacheRead");
  });

  it("同一模型出现在多个章节时只取第一次出现的", () => {
    const row = (price: string) =>
      `<tr><td rowspan="2">ERNIE-X</td><td rowspan="2">ERNIE-X</td><td rowspan="2">推理服务</td><td>输入</td><td>${price}</td><td>-</td><td>元/千tokens</td></tr><tr><td>输出</td><td>0.01</td><td>-</td><td>元/千tokens</td></tr>`;
    const html = page("文本生成", row("0.001")) + page("深度思考", row("0.009"));
    expect(parseQianfanHtml(html)).toEqual([expect.objectContaining({ input: 0.001 })]);
  });

  it("注册为 official-cn 平台，优先级高于人工核对的 manual-cn", async () => {
    expect(ALL_SOURCES).toContain(qianfanSource);
    expect(qianfanSource.platform).toBe("official-cn");
    expect(sourcePriority("qianfan")).toBeGreaterThan(sourcePriority("manual-cn"));
    const ctx = {
      http: createFakeHttp({ [QIANFAN_URL]: await loadFixture() }),
      browser: noopBrowser,
      logger: silentLogger,
      now: NOW,
      rootDir: ROOT_DIR,
    };
    expect((await qianfanSource.fetch(ctx)).length).toBeGreaterThanOrEqual(3);
  });

  it("页面改版找不到价格表时报 E2001", () => {
    expect(() => parseQianfanHtml("<h3>文本生成</h3><p>改版了</p>")).toThrow(/E2001|qianfan/);
  });
});
