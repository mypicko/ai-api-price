/**
 * 编程套餐独立页（/plans/）顶部的「要点」：最便宜的套餐、国内 / 海外各自最便宜的、最容易回本的。
 * 只读 toPlanRows 的结果，纯函数，构建时调用。
 */
import { DEFAULT_ASSUMPTIONS, breakEven, type PlanRow, type UsageAssumptions } from "./plans";

export interface PlanPick {
  readonly row: PlanRow;
  /** 回本次数（每月），算不出时为 null */
  readonly perMonth: number | null;
}

export interface PlanSummary {
  readonly providers: number;
  readonly plans: number;
  readonly cheapest: PlanPick | null;
  readonly cheapestCn: PlanPick | null;
  readonly cheapestIntl: PlanPick | null;
  /** 每月用最少的次数就能比按量付费划算的套餐 */
  readonly easiestBreakEven: PlanPick | null;
}

function pick(row: PlanRow | undefined, a: UsageAssumptions): PlanPick | null {
  return row ? { row, perMonth: breakEven(row, a)?.perMonth ?? null } : null;
}

function cheapestOf(rows: readonly PlanRow[]): PlanRow | undefined {
  return rows.toSorted((x, y) => x.monthly.usd - y.monthly.usd || x.id.localeCompare(y.id))[0];
}

export function planSummary(
  rows: readonly PlanRow[],
  a: UsageAssumptions = DEFAULT_ASSUMPTIONS,
): PlanSummary {
  const withBreakEven = rows
    .map((row) => ({ row, perMonth: breakEven(row, a)?.perMonth }))
    .filter((x): x is { row: PlanRow; perMonth: number } => x.perMonth !== undefined)
    .toSorted((x, y) => x.perMonth - y.perMonth || x.row.monthly.usd - y.row.monthly.usd);
  return {
    providers: new Set(rows.map((r) => r.providerId)).size,
    plans: rows.length,
    cheapest: pick(cheapestOf(rows), a),
    cheapestCn: pick(cheapestOf(rows.filter((r) => r.region === "cn")), a),
    cheapestIntl: pick(cheapestOf(rows.filter((r) => r.region === "intl")), a),
    easiestBreakEven: withBreakEven[0] ?? null,
  };
}
