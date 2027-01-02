import type { RawOffering } from "@aipb/shared";
import { load } from "cheerio";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source } from "./types";

const id = "aicodewith";
const sourceUrl = "https://aicodewith.ai/zh/pricing";

export function parseAIcodewith(html: string): RawOffering[] {
  const $ = load(html);
  const rows = new Map<string, RawOffering>();
  // 只读取可见人民币双价行。消费返现和相对原价的折扣都不再扣减。
  for (const link of $('a[href^="/zh/"]').toArray()) {
    const slug = $(link)
      .attr("href")
      ?.match(/^\/zh\/([a-z0-9.-]+)$/)?.[1];
    if (!slug || slug === "deepseek-flash" || slug === "claude-4.6-sonnet-medium") continue;
    const modelName = slug.replace(/^claude-(\w+)-(\d)-(\d)(?=-|$)/, "claude-$1-$2.$3");
    const vendorHint = inferVendorHint(modelName);
    if (!vendorHint) continue;
    const cells = $(link).closest("div").children("span");
    if (cells.length !== 6) continue;
    const pair = cells
      .eq(2)
      .text()
      .trim()
      .match(/^¥(\d+(?:\.\d+)?)\/M tokens\s*\/\s*¥(\d+(?:\.\d+)?)\/M tokens$/);
    if (!pair) continue;
    const input = Number(pair[1]);
    const output = Number(pair[2]);
    if (!(input > 0 && output > 0)) continue;
    const prior = rows.get(modelName);
    if (prior && (prior.input !== input || prior.output !== output))
      throw new PipelineError("E2001", "AI Code With 同一型号报价冲突", { sourceId: id });
    rows.set(modelName, {
      modelName,
      vendorHint,
      platform: id,
      currency: "CNY",
      unit: "per_1m",
      input,
      output,
      sourceUrl,
    });
  }
  if (!rows.size)
    throw new PipelineError("E2001", "AI Code With 无可比较的人民币报价", { sourceId: id });
  return [...rows.values()];
}

export const aicodewithSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    return parseAIcodewith(await ctx.http.getText(sourceUrl, { timeoutMs: 30000 }));
  },
};
