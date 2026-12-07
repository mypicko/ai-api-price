/**
 * 同一次调价的别名合并：同一厂商、同一平台、每个字段的旧价和新价都一样的涨降价
 * （gpt-5.6 / GPT-5.6 Sol / gpt-5.6-latest，voxtral-small-2507 / voxtral-small-latest）
 * 只留名字最短的那一条，其余名字记下来写在卡片里，不各占一张卡。
 */
import type { ChangeEvent } from "@aipb/shared";

/** 代表事件的 id → 同样调价的其它模型名 */
export type AliasMap = Readonly<Record<string, readonly string[]>>;

export interface Collapsed {
  readonly events: readonly ChangeEvent[];
  readonly aliases: AliasMap;
}

const changeKey = (e: ChangeEvent): string =>
  [
    e.type,
    e.vendor,
    e.platform,
    ...e.fields.map((f) => `${f.field}:${f.old}>${f.new}`).toSorted((a, b) => a.localeCompare(b)),
  ].join("|");

const isPriceChange = (e: ChangeEvent): boolean => e.type === "price_down" || e.type === "price_up";

/** 保持原来的顺序（第一次出现的位置），只把别名并进去 */
export function collapseAliases(events: readonly ChangeEvent[]): Collapsed {
  const groups = new Map<string, ChangeEvent[]>();
  for (const e of events) {
    const key = isPriceChange(e) ? changeKey(e) : `id|${e.id}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const reps = [...groups.values()].map((list) => {
    const rep = list.toSorted(
      (a, b) =>
        a.displayName.length - b.displayName.length || a.displayName.localeCompare(b.displayName),
    )[0] as ChangeEvent;
    const others = [...new Set(list.filter((e) => e !== rep).map((e) => e.displayName))].filter(
      (name) => name !== rep.displayName,
    );
    return { rep, others, at: events.indexOf(list[0] as ChangeEvent) };
  });
  const ordered = reps.toSorted((a, b) => a.at - b.at);
  return {
    events: ordered.map((r) => r.rep),
    aliases: Object.fromEntries(
      ordered.filter((r) => r.others.length > 0).map((r) => [r.rep.id, r.others]),
    ),
  };
}

/** 把几组事件分别合并，别名表合在一起 */
export function collapseAll(lists: readonly (readonly ChangeEvent[])[]): {
  readonly lists: readonly (readonly ChangeEvent[])[];
  readonly aliases: AliasMap;
} {
  const results = lists.map(collapseAliases);
  return {
    lists: results.map((r) => r.events),
    aliases: Object.assign({}, ...results.map((r) => r.aliases)) as AliasMap,
  };
}
