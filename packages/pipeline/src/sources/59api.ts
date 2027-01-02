// 59API 中文定价表为服务端直出 HTML，按页面展示的人民币/百万 tokens 采集。
import { load } from "cheerio";
import { PipelineError } from "../core/errors";
import type { Source, SourceItem } from "./types";

const id = "59api";
const origin = "https://59api.com";
const sourceUrl = origin + "/pricing?lang=zh";

const PROVIDER_VENDORS: Readonly<Record<string, string>> = {
  anthropic: "anthropic",
  deepseek: "deepseek",
  google: "google",
  kimi: "moonshot",
  minimax: "minimax",
  openai: "openai",
  qwen: "alibaba",
  tencent: "tencent",
  xai: "x-ai",
  zhipu: "zhipu",
};

function parseYuan(value: string): number | null {
  const m = /^¥\s*([\d,]+(?:\.\d+)?)$/.exec(value.replace(/\s+/g, ""));
  if (!m?.[1]) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parse59Api(html: string): SourceItem[] {
  const $ = load(html);
  const rows: SourceItem[] = [];
  let foundTable = false;

  for (const table of $("table").toArray()) {
    const heads = $(table)
      .find("tr")
      .first()
      .find("th")
      .toArray()
      .map((x) => $(x).text().trim());
    const modelIdx = heads.indexOf("模型"),
      vendorIdx = heads.indexOf("供应商"),
      inputIdx = heads.indexOf("输入"),
      outputIdx = heads.indexOf("输出"),
      cacheWriteIdx = heads.indexOf("缓存写"),
      cacheReadIdx = heads.indexOf("缓存读");
    if (
      modelIdx < 0 ||
      vendorIdx < 0 ||
      inputIdx < 0 ||
      outputIdx < 0 ||
      cacheWriteIdx < 0 ||
      cacheReadIdx < 0
    )
      continue;
    foundTable = true;

    for (const tr of $(table).find("tr").toArray()) {
      const cells = $(tr).children("td").toArray();
      if (cells.length <= Math.max(modelIdx, vendorIdx, inputIdx, outputIdx, cacheWriteIdx, cacheReadIdx))
        continue;
      const modelCell = $(cells[modelIdx]);
      const modelName = modelCell.find(".small.muted").first().text().trim();
      const provider = $(cells[vendorIdx]).text().trim().toLowerCase();
      const vendorHint = PROVIDER_VENDORS[provider];
      if (!modelName || !vendorHint || !/^[\w.-]+$/.test(modelName)) continue;

      const input = parseYuan($(cells[inputIdx]).text()),
        output = parseYuan($(cells[outputIdx]).text()),
        cacheWriteRaw = parseYuan($(cells[cacheWriteIdx]).text()),
        cacheReadRaw = parseYuan($(cells[cacheReadIdx]).text());
      if (!input || !output || cacheWriteRaw === null || cacheReadRaw === null) continue;

      rows.push({
        platform: id,
        modelName,
        vendorHint,
        input,
        output,
        cacheRead: cacheReadRaw > 0 ? cacheReadRaw : null,
        cacheWrite: cacheWriteRaw > 0 ? cacheWriteRaw : null,
        currency: "CNY",
        unit: "per_1m",
        sourceUrl,
        notes: "59API 中文定价表展示价",
      });
    }
  }

  if (!foundTable || !rows.length)
    throw new PipelineError("E2001", "59API 中文定价表结构变化或缺少报价", { sourceId: id });
  return rows;
}

export const api59Source: Source = {
  id,
  platform: id,
  kind: "html",
  timeoutMs: 60000,
  async fetch(ctx) {
    const html = await ctx.http.getText(sourceUrl, { timeoutMs: 45000 });
    return parse59Api(html);
  },
};
