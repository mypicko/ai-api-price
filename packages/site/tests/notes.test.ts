import { describe, expect, it } from "vitest";
import { localizeNote } from "../src/lib/notes";

describe("报价备注的英文显示", () => {
  it("中文页原样显示，空备注返回 null", () => {
    expect(localizeNote("经 OpenRouter 的服务商报价", "zh")).toBe("经 OpenRouter 的服务商报价");
    expect(localizeNote(null, "en")).toBeNull();
    expect(localizeNote("", "zh")).toBeNull();
  });

  it("英文备注在英文页原样显示", () => {
    expect(localizeNote("Batch API only", "en")).toBe("Batch API only");
  });

  it("管线生成的常见备注翻成英文，括号里的补充说明逐段翻译", () => {
    expect(localizeNote("经 OpenRouter 的服务商报价（fp8）", "en")).toBe(
      "Provider price via OpenRouter (fp8)",
    );
    expect(
      localizeNote("DeepInfra 官方接口（fp8，官方折扣 51%，另有 Flex 档 0.8×，响应较慢）", "en"),
    ).toBe(
      "DeepInfra official API (fp8, official discount 51%, Flex tier also available at 0.8×, slower)",
    );
    expect(localizeNote("Novita AI 官方接口", "en")).toBe("Novita AI official API");
    expect(localizeNote("部分价格限时8折，表中为原价", "en")).toBe(
      "Some prices 20% off for a limited time; table shows list prices",
    );
  });

  it("带数字和时段的备注保留数值", () => {
    expect(localizeNote("缓存写入（TTL 1h）$6.00 / MTok，默认 TTL 5min", "en")).toBe(
      "Cache write (1h TTL) $6.00 / MTok; default TTL 5 min",
    );
    expect(localizeNote("2026-12-31 前限时按目录价的 50% 结算，表中为目录价", "en")).toBe(
      "Billed at 50% of list price until 2026-12-31; table shows list prices",
    );
    expect(
      localizeNote("表中为 0点～2点/8点～24点 的价格；2点～8点：输入 ¥1.5、输出 ¥4.5", "en"),
    ).toBe("Table shows the 0:00–2:00 / 8:00–24:00 price; 2:00–8:00: input ¥1.5, output ¥4.5");
  });

  it("OpenRouter 分时段价", () => {
    expect(
      localizeNote("分时段计价，表中为高峰时段价格；空闲时段：输入 $0.66、输出 $1.98", "en"),
    ).toBe("Time-of-day pricing; table shows peak price; off-peak: input $0.66, output $1.98");
  });

  it("翻译不了的中文备注在英文页不显示，绝不露出中文", () => {
    expect(localizeNote("某个新的说明", "en")).toBeNull();
    expect(localizeNote("DeepInfra 官方接口（某个新补充）", "en")).toBeNull();
  });
});

it("青云国际站在英文页标明最低倍率及地区限制", () => {
  expect(localizeNote("青云国际站最低倍率分组「限时特价」×0.36，不向中国大陆提供服务", "en")).toBe(
    "Lowest group multiplier (Limited-time offer, 0.36×). Unavailable in mainland China.",
  );
});
