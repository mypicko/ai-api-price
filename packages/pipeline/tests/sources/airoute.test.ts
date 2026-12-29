import { describe, it, expect } from "vitest";
import { parseAiroute } from "../../src/sources/airoute";

const price = [
  "# AIRoute Live API Pricing (USD per 1M tokens)",
  "| Model | Model ID | Vendor | Official List | Eco | Core | Prime |",
  "|---|---|---|---|---|---|---|",
  "| Fable | `claude-fable-5-2` | Anthropic | $8 / $40 | N/A | $2.80 / $14.00 | N/A |",
  "| Astra | `gpt-6.3-astra` | OpenAI | $8 / $40 | $0.8 / $4 | $1.60 / $8 | $6.40 / $32 |",
  "",
  "| Model | Model ID | Vendor | Billing Mode | Live Rate (All Routes) | Channel |",
  "| Flare | `gpt-image-2.6-flare` | OpenAI | per_image | $0.015 / img (≈ ¥0.10) | Dedicated |",
  "| Nano | `gemini-nano-banana-3` | Google | per_token | ~$0.034 / 1K img | Standard |",
].join("\n");

describe("AIRoute", () => {
  it("独立保留可用线路，排除官方参考价与按 token 估算的图片单价", () => {
    const rows = parseAiroute(price);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({
      vendorHint: "anthropic",
      platform: "airoute-core",
      input: 2.8,
      output: 14,
    });
    expect(rows[1]).toMatchObject({ platform: "airoute-eco", input: 0.8, output: 4 });
    expect(rows[2]).toMatchObject({ platform: "airoute-core", input: 1.6, output: 8 });
    expect(rows[3]).toMatchObject({ platform: "airoute-prime", input: 6.4, output: 32 });
    expect(rows[4]).toMatchObject({
      media: { kind: "image", unit: "per_image" },
      input: null,
      output: 0.015,
    });
  });
  it("拒绝错误单位、缺失线路和损坏的价格", () => {
    expect(() => parseAiroute(price.replace("1M", "1K"))).toThrow(/单位/);
    expect(() => parseAiroute(price.replace("$6.40 / $32", "N/A"))).toThrow(/缺少/);
    expect(() => parseAiroute(price.replace("$0.8 / $4", "$0.8"))).toThrow(/Eco/);
    expect(() => parseAiroute(price.replace("$0.015", "unknown"))).toThrow(/单张/);
  });
});
