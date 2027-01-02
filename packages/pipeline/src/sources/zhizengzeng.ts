import { load } from "cheerio";
import type { RawOffering } from "@aipb/shared";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source } from "./types";
const id = "zhizengzeng",
  sourceUrl = "https://doc.zhizengzeng.com/doc-3979947";
export function parseZzz(html: string, fees: string): RawOffering[] {
  const $ = load(html);
  const formula = load(fees)("body")
    .text()
    .replace(/\s/g, "")
    .match(/\$[\d.]+\*([\d.]+)\*1\.05=/);
  const rate = Number(formula?.[1]);
  if (!(rate > 5 && rate < 10) || !$("body").text().includes("国外模型比官方多5%"))
    throw new PipelineError("E2001", "智增增计费公式变化", { sourceId: id });
  const rows: RawOffering[] = [];
  // 仅收录明确按美元固定计价的海外文本模型，不推定国内模型折扣。
  for (const table of $("table").toArray()) {
    const heads = $(table)
      .find("thead th")
      .toArray()
      .map((x) => $(x).text().trim());
    const i = heads.indexOf("提问价格(官方)"),
      o = heads.indexOf("回答价格(官方)");
    if (i < 1 || o < 1) continue;
    for (const tr of $(table).find("tbody tr").toArray()) {
      if ($(tr).find("del,s,strike").length) continue;
      const cols = $(tr)
        .children("td")
        .toArray()
        .map((e) => $(e).text().trim());
      const modelName = cols[0] ?? "",
        vendorHint = inferVendorHint(modelName);
      if (
        !vendorHint ||
        !["anthropic", "openai", "google", "x-ai"].includes(vendorHint) ||
        !/^[\w.-]+$/.test(modelName) ||
        /image|audio|tts|realtime|embedding|preview-all|vision|dall-e/i.test(modelName)
      )
        continue;
      const price = (v: string) => {
        const m = v
          .replace(/\s/g, "")
          .match(/^(?:\$(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)美元)\/1?Mtokens$/);
        return m ? Number((Number(m[1] ?? m[2]) * rate * 1.05).toFixed(8)) : 0;
      };
      const input = price(cols[i] ?? ""),
        output = price(cols[o] ?? "");
      if (input && output)
        rows.push({
          platform: id,
          modelName,
          vendorHint,
          input,
          output,
          currency: "CNY",
          unit: "per_1m",
          sourceUrl,
          notes: "开发版按美元标价 × " + rate + " × 1.05 估算人民币费用，含 5% 加价",
        });
    }
  }
  if (!rows.length) throw new PipelineError("E2001", "智增增无可比较报价", { sourceId: id });
  return rows;
}
export const zhizengzengSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 65000,
  async fetch(ctx) {
    const [html, fees] = await Promise.all([
      ctx.http.getText(sourceUrl, { timeoutMs: 45000 }),
      ctx.http.getText("https://doc.zhizengzeng.com/doc-4445433", { timeoutMs: 45000 }),
    ]);
    return parseZzz(html, fees);
  },
};
