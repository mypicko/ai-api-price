// 官方公开 Markdown 价目表。文本按线路独立展示，图像共用同一价格。
import { PipelineError } from "../core/errors";
import type { Source, SourceItem } from "./types";
import { inferVendorHint } from "./reseller-model";

const sourceUrl = "https://airoute.pro/pricing";
const routes = ["Eco", "Core", "Prime"] as const;
function invalid(reason: string): never {
  throw new PipelineError("E2001", "AIRoute：" + reason, { sourceId: "airoute" });
}

export function parseAiroute(markdown: string): SourceItem[] {
  if (!/USD per 1M tokens/i.test(markdown)) invalid("未确认美元/百万 Token 单位");
  const rows: SourceItem[] = [];
  const seen = new Set<string>();
  let header: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith("|")) {
      header = [];
      continue;
    }
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((s) => s.trim());
    if (cells[1] === "Model ID") {
      header = cells;
      continue;
    }
    const modelName = cells[1]?.match(/^`([a-zA-Z0-9._-]+)`$/)?.[1];
    if (!modelName || !header.length) continue;
    const vendorHint = inferVendorHint(modelName);
    if (!vendorHint || vendorHint !== cells[2]?.toLowerCase()) continue;
    const base = {
      modelName,
      vendorHint,
      currency: "USD" as const,
      sourceUrl,
      displayName: cells[0] ?? modelName,
    };
    const cell = (column: string) => cells[header.indexOf(column)] ?? "";
    if (header.includes("Billing Mode")) {
      // 不把 per_token 的示例估价当成固定单张价格。
      if (cell("Billing Mode") !== "per_image") continue;
      const price = cell("Live Rate (All Routes)").match(/^\$(\d+(?:\.\d+)?)\s*\/\s*img(?:\s|$)/);
      if (!price || Number(price[1]) <= 0) invalid("单张计费格式变化");
      rows.push({
        ...base,
        media: { kind: "image", unit: "per_image" },
        input: null,
        output: Number(price[1]),
      });
      continue;
    }
    if (!header.includes("Official List")) continue;
    for (const route of routes) {
      if (cell(route) === "N/A") continue;
      const pair = cell(route).match(/^\$(\d+(?:\.\d+)?)\s*\/\s*\$(\d+(?:\.\d+)?)$/);
      if (!pair || Number(pair[1]) <= 0 || Number(pair[2]) <= 0)
        invalid(route + " 线路价格格式变化");
      seen.add(route);
      rows.push({
        ...base,
        platform: "airoute-" + route.toLowerCase(),
        unit: "per_1m",
        input: Number(pair[1]),
        output: Number(pair[2]),
      });
    }
  }
  if (seen.size !== routes.length || !rows.some((r) => "media" in r))
    invalid("缺少线路或图像报价表");
  return rows;
}

export const airouteSource: Source = {
  id: "airoute",
  platform: "airoute-image",
  kind: "api",
  timeoutMs: 60000,
  async fetch(ctx) {
    return parseAiroute(await ctx.http.getText(sourceUrl + ".md", { timeoutMs: 30000 }));
  },
};
