import type { MediaRow } from "./media";
import { breakEven, DEFAULT_ASSUMPTIONS, type PlanRow } from "./plans";
type Unit = "usd" | "cny";
export function estimate(
  row: MediaRow,
  label: string,
  unit: Unit,
  seconds: number,
  count: number,
  limit: number,
  minimum: number,
  discount: number,
  audio: number,
) {
  if (
    ![seconds, count, limit, minimum].every(Number.isSafeInteger) ||
    seconds < 1 ||
    count < 1 ||
    limit < 0 ||
    minimum < 0 ||
    !(discount >= 0 && discount < 100 && audio >= 0 && Number.isFinite(audio))
  )
    return null;
  const rate = row.tiers.length
    ? row.tiers.find((t) => t.label.toLowerCase() === label.toLowerCase())?.[unit]
    : label === ""
      ? row[unit][0]
      : null;
  if (rate == null) return null;
  if (limit && minimum > limit) return null;
  const segments = limit ? Math.ceil(seconds / limit) : 1;
  const billed =
    (segments - 1) * Math.max(limit, minimum) + Math.max(seconds - (segments - 1) * limit, minimum);
  const each = billed * (rate * (1 - discount / 100) + audio);
  return Number.isFinite(each * count)
    ? { rate, billed, segments, each, total: each * count }
    : null;
}
export function recommend(
  rows: readonly PlanRow[],
  unit: Unit,
  budget: number,
  region: string,
  tool: string,
  model: string,
  daily: number,
) {
  const pool = rows
    .filter(
      (r) =>
        r.monthly[unit] <= budget &&
        (!region || region === r.region) &&
        (r.tools.toLowerCase().includes(tool.trim().toLowerCase()) ||
          (tool.trim().toLowerCase() === "claude code" && r.claudeCodeDoc)) &&
        (!model || r.model?.slug === model),
    )
    .toSorted((a, b) => a.monthly[unit] - b.monthly[unit]);
  const picks: { row: PlanRow; reason: "price" | "credit" | "fit" | "alternative" }[] = [];
  function add(row: PlanRow | undefined, reason: (typeof picks)[number]["reason"]) {
    if (row && !picks.some((p) => p.row === row)) picks.push({ row, reason });
  }
  const threshold = (r: PlanRow) => breakEven(r, DEFAULT_ASSUMPTIONS)?.perDay ?? Infinity;
  add(
    pool.filter((r) => threshold(r) <= daily).toSorted((a, b) => threshold(a) - threshold(b))[0],
    "fit",
  );
  add(pool[0], "price");
  add(
    pool
      .filter((r) => r.creditsUsd !== null)
      .toSorted((a, b) => (b.creditsUsd ?? 0) - (a.creditsUsd ?? 0))[0],
    "credit",
  );
  for (const row of pool) {
    if (picks.length === 3) break;
    add(row, "alternative");
  }
  return picks;
}
