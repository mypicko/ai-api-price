import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { TrafficReport } from "./analytics";
const schema = z.object({
  start: z.string(),
  end: z.string(),
  platforms: z.record(
    z.string(),
    z.object({
      registrations: z.number().int().nonnegative().optional(),
      commissionCny: z.number().optional(),
    }),
  ),
});
export function withConversions(report: TrafficReport, json: unknown): TrafficReport {
  const result = schema.safeParse(json);
  if (
    !result.success ||
    result.data.start !== report.daily[0]?.date ||
    result.data.end !== report.daily.at(-1)?.date
  )
    return report;
  return { ...report, conversions: new Map(Object.entries(result.data.platforms)) };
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
