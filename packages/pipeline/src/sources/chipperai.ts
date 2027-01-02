import type { RawOffering } from "@aipb/shared";
import { z } from "zod";
import { PipelineError } from "../core/errors";
import { inferVendorHint } from "./reseller-model";
import type { Source } from "./types";

const id = "chipperai";
const row = z.object({
  id: z.string().min(1).max(100),
  category: z.literal("chat"),
  billing_mode: z.literal("token"),
  quoted_groups: z.array(z.string()),
  default_rmb_in_1m: z.number().positive(),
  default_rmb_out_1m: z.number().positive(),
});
export function parseChipper(data: unknown): RawOffering[] {
  const result = z.object({ models: z.array(z.unknown()) }).safeParse(data);
  const rows: RawOffering[] = [];
  for (const item of result.data?.models ?? []) {
    const r = row.safeParse(item).data;
    if (!r || !r.quoted_groups.includes("default")) continue;
    const vendorHint = inferVendorHint(r.id);
    if (!vendorHint) continue;
    rows.push({
      platform: id,
      vendorHint,
      modelName: r.id,
      currency: "CNY",
      unit: "per_1m",
      input: r.default_rmb_in_1m,
      output: r.default_rmb_out_1m,
      sourceUrl: "https://chipperai.com/zh/models/",
      notes: "默认分组人民币价，不含 VIP 优惠",
    });
  }
  if (!rows.length)
    throw new PipelineError("E2001", "ChipperAI 默认分组无有效报价", { sourceId: id });
  return rows;
}
export const chipperaiSource: Source = {
  id,
  platform: id,
  kind: "api",
  timeoutMs: 65000,
  async fetch(ctx) {
    return parseChipper(
      await ctx.http.getJson("https://chipperai.com/zh/pricing-feed.json", { timeoutMs: 45000 }),
    );
  },
};
