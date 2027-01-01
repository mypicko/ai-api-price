import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { TrafficReport } from "./analytics";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const schema = z
  .object({
    start: day,
    end: day,
    platforms: z.record(
      z.string(),
      z.object({
        registrations: z.number().int().nonnegative().optional(),
        commissionCny: z.number().optional(),
      }),
    ),
  })
  .refine((d) => d.start <= d.end);

/**
 * 合并手工汇总的注册与佣金。后台默认统计最近 30 天（含今天），日期每天都会滚动，
 * 因此只要汇总区间与当前窗口有重叠且格式有效就保留，并在页面上标明汇总覆盖的日期区间。
 */
export function withConversions(report: TrafficReport, json: unknown): TrafficReport {
  const result = schema.safeParse(json);
  const from = report.daily[0]?.date;
  const to = report.daily.at(-1)?.date;
  if (!result.success || !from || !to) return report;
  const { start, end, platforms } = result.data;
  if (end < from || start > to) return report;
  return {
    ...report,
    conversions: new Map(Object.entries(platforms)),
    conversionsPeriod: { start, end },
  };
}
export async function loadConversions(root: string, report: TrafficReport) {
  try {
    return withConversions(
      report,
      JSON.parse(await readFile(path.join(root, ".admin-local", "conversions.json"), "utf8")),
    );
  } catch {
    return report;
  }
}
