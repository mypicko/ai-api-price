/**
 * 编程套餐专题页（/plans/<专题>/）的收录规则、排序和推荐。
 * 纯函数，只在构建时调用；不读推广链接，避免返佣影响收录和推荐。
 */
import { daysBetween } from "./i18n";
import { DEFAULT_ASSUMPTIONS, breakEven, type PlanRow } from "./plans";

export type PlanTopicId = "under-50" | "under-140" | "china" | "claude-code" | "plan-or-api";

export interface PlanTopic {
  readonly id: PlanTopicId;
  /** 站内路径，如 plans/under-50/ */
  readonly path: string;
}

export interface TopicRow {
  readonly row: PlanRow;
  /** 回本次数（每月），算不出时为 null */
  readonly perMonth: number | null;
  /** 按量付费一次请求的美元费用，与 perMonth 同时为 null */
  readonly perRequestUsd: number | null;
}

export interface TopicResult {
  readonly rows: readonly TopicRow[];
  readonly cheapest: TopicRow | null;
  /** 公布了数字额度（credits / points）的套餐里月费最低的 */
  readonly clearest: TopicRow | null;
  /** 回本次数最少的 */
  readonly easiest: TopicRow | null;
  /** 所列套餐中最早的核对日期 */
  readonly verifiedAt: string | null;
  readonly stale: boolean;
}

type Compare = (a: TopicRow, b: TopicRow) => number;

interface Rule {
  readonly include: (x: TopicRow) => boolean;
  readonly lowestPerProvider: boolean;
  readonly compare: Compare;
}

const STALE_AFTER_DAYS = 14;

const displayName = (x: TopicRow): string => `${x.row.providerName} ${x.row.name}`;

const byPrice: Compare = (a, b) =>
  a.row.monthly.cny - b.row.monthly.cny || displayName(a).localeCompare(displayName(b), "zh");

const byBreakEven: Compare = (a, b) =>
  (a.perMonth ?? Infinity) - (b.perMonth ?? Infinity) || byPrice(a, b);

const RULES: Readonly<Record<PlanTopicId, Rule>> = {
  "under-50": {
    include: ({ row }) => row.monthly.cny <= 50,
    lowestPerProvider: false,
    compare: byPrice,
  },
  "under-140": {
    // 国际套餐按 20 美元判断，避免汇率一涨整批消失
    include: ({ row }) => (row.region === "cn" ? row.monthly.cny <= 140 : row.monthly.usd <= 20),
    lowestPerProvider: false,
    compare: byPrice,
  },
  china: {
    include: ({ row }) => row.region === "cn",
    lowestPerProvider: true,
    compare: byPrice,
  },
  "claude-code": {
    include: ({ row }) => row.region === "cn" && row.claudeCodeDoc !== null,
    lowestPerProvider: false,
    compare: byPrice,
  },
  "plan-or-api": {
    include: ({ perMonth }) => perMonth !== null,
    lowestPerProvider: true,
    compare: byBreakEven,
  },
};

const TOPIC_IDS: readonly PlanTopicId[] = [
  "under-50",
  "under-140",
  "china",
  "claude-code",
  "plan-or-api",
];

export const PLAN_TOPICS: readonly PlanTopic[] = TOPIC_IDS.map((id) => ({
  id,
  path: `plans/${id}/`,
}));

function lowestTierPerProvider(rows: readonly TopicRow[]): readonly TopicRow[] {
  const cheapestFirst = rows.toSorted(byPrice);
  return cheapestFirst.filter(
    (x, i) => cheapestFirst.findIndex((y) => y.row.providerId === x.row.providerId) === i,
  );
}

function toTopicRow(row: PlanRow): TopicRow {
  const even = breakEven(row, DEFAULT_ASSUMPTIONS);
  return { row, perMonth: even?.perMonth ?? null, perRequestUsd: even?.perRequestUsd ?? null };
}

export function topicResult(rows: readonly PlanRow[], id: PlanTopicId, today: string): TopicResult {
  const rule = RULES[id];
  const included = rows.map(toTopicRow).filter(rule.include);
  const listed = (rule.lowestPerProvider ? lowestTierPerProvider(included) : included).toSorted(
    rule.compare,
  );
  const cheapestFirst = listed.toSorted(byPrice);
  const verifiedAt = listed.map((x) => x.row.verifiedAt).toSorted()[0] ?? null;
  return {
    rows: listed,
    cheapest: cheapestFirst[0] ?? null,
    clearest:
      cheapestFirst.find((x) => x.row.quotaKind === "credits" || x.row.quotaKind === "points") ??
      null,
    easiest: listed.filter((x) => x.perMonth !== null).toSorted(byBreakEven)[0] ?? null,
    verifiedAt,
    stale: verifiedAt !== null && daysBetween(verifiedAt, today) > STALE_AFTER_DAYS,
  };
}

export interface TopicRefunds {
  readonly items: readonly {
    readonly name: string;
    readonly text: string;
    readonly docUrl: string;
  }[];
  /** 所列套餐里有提供方没有退订说明 */
  readonly hasMissing: boolean;
}

/** 按提供方去重的退订说明 */
export function topicRefunds(result: TopicResult): TopicRefunds {
  const providers = result.rows
    .map((x) => x.row)
    .filter((row, i, all) => all.findIndex((y) => y.providerId === row.providerId) === i);
  const items = providers.flatMap((row) =>
    row.refund ? [{ name: row.providerName, ...row.refund }] : [],
  );
  return { items, hasMissing: items.length < providers.length };
}

/** 专题页要显示哪些区块；结论、常见问题和专题链接总是显示 */
export function topicSections(result: TopicResult): {
  readonly date: boolean;
  readonly picks: boolean;
  readonly table: boolean;
  readonly refunds: boolean;
} {
  const listed = result.rows.length > 0;
  return {
    date: result.verifiedAt !== null,
    picks: listed,
    table: listed,
    refunds: topicRefunds(result).items.length > 0,
  };
}

/** 给推广跳转页加来源标记，用来区分点击来自哪个专题 */
export function topicAffiliateHref(href: string, id: PlanTopicId): string {
  return `${href}?from=plans-${id}`;
}
