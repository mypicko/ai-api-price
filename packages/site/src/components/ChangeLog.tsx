/**
 * 变动日志（DEV §3.10）：按日期分组，可按类型、厂商筛选（ChangeFilter）。
 * 首屏 HTML 只内嵌第一页（PAGE_SIZE 条）；筛选或点「显示更多」时再从 data/changes.json 取全量，
 * 避免把 90 天的全部记录都序列化进 HTML（性能项）。
 */
import type { ChangeType } from "@aipb/shared";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import type { Locale } from "../lib/locale";
import { createT, formatDate, shanghaiDate } from "../lib/i18n";
import { EventItem, type EventView } from "./EventItem";
import type { Option } from "../lib/views";

export interface ChangeLogProps {
  /** 第一页事件（构建时内嵌） */
  readonly events: readonly EventView[];
  /** 最近 90 天的总条数（含未内嵌的） */
  readonly total: number;
  /** 全量事件 JSON（data/changes.json，含 base 和语言前缀）；缺省时只用内嵌的 events */
  readonly dataUrl?: string;
  readonly vendors: readonly Option[];
  readonly locale: Locale;
  readonly base: string;
}

/** 每次显示 100 条 */
const PAGE_SIZE = 100;

const TYPES: readonly ChangeType[] = [
  "price_down",
  "price_up",
  "new_model",
  "removed",
  "restored",
  "context_change",
];

export function ChangeLog(props: ChangeLogProps) {
  const { locale } = props;
  const t = createT(locale);
  const [type, setType] = useState<ChangeType | "all">("all");
  const [vendor, setVendor] = useState("all");
  const typeId = useId();
  const vendorId = useId();
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [all, setAll] = useState<readonly EventView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  /** 是否已经持有全部事件（内嵌的第一页就是全部时不用再取） */
  const complete = all !== null || props.total <= props.events.length;
  const source = all ?? props.events;

  const loadAll = useCallback((): void => {
    if (complete || !props.dataUrl || pending.current) return;
    pending.current = true;
    setLoading(true);
    setFailed(false);
    fetch(props.dataUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ events: EventView[] }>;
      })
      .then((data) => {
        setAll(data.events);
        setLoading(false);
      })
      .catch(() => {
        pending.current = false;
        setLoading(false);
        setFailed(true);
      });
  }, [complete, props.dataUrl]);

  const filtered = useMemo(
    () =>
      source.filter(
        (e) => (type === "all" || e.type === type) && (vendor === "all" || e.vendor === vendor),
      ),
    [source, type, vendor],
  );
  const groups = useMemo(
    () => [...Map.groupBy(filtered.slice(0, visible), (e) => shanghaiDate(e.detectedAt)).entries()],
    [filtered, visible],
  );
  const unfiltered = type === "all" && vendor === "all";
  // 全量还没到、也没筛选时，用构建时算好的总数；筛选后的数量等全量到了再算
  const count = complete || !unfiltered ? filtered.length : props.total;

  return (
    <div className="flex flex-col gap-6" data-testid="change-log">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor={typeId} className="text-small text-text-muted">
            {t("changes.filter.type")}
          </label>
          <select
            id={typeId}
            className="input-base"
            value={type}
            onChange={(e) => {
              const next = e.target.value as ChangeType | "all";
              setType(next);
              setVisible(PAGE_SIZE);
              if (next !== "all" || vendor !== "all") loadAll();
            }}
          >
            <option value="all">{t("changes.filter.allTypes")}</option>
            {TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {t(`change.type.${ty}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={vendorId} className="text-small text-text-muted">
            {t("changes.filter.vendor")}
          </label>
          <select
            id={vendorId}
            className="input-base"
            value={vendor}
            onChange={(e) => {
              const next = e.target.value;
              setVendor(next);
              setVisible(PAGE_SIZE);
              if (type !== "all" || next !== "all") loadAll();
            }}
          >
            <option value="all">{t("changes.filter.allVendors")}</option>
            {props.vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <span className="text-small text-text-muted" aria-live="polite">
          {loading && !complete ? t("changes.log.loading") : t("changes.count", { count })}
        </span>
        {failed && (
          <span role="alert" className="text-small text-down">
            {t("changes.log.failed")}
          </span>
        )}
      </div>
      {groups.length === 0 && (
        <p className="rounded-lg border border-border p-8 text-center text-text-muted">
          {t("changes.empty")}
        </p>
      )}
      {groups.map(([date, items]) => (
        <section
          key={date}
          aria-labelledby={`d-${date}`}
          className="grid gap-2 md:grid-cols-[160px_1fr]"
        >
          <h2 id={`d-${date}`} className="text-h3 tabular md:pt-3">
            <time dateTime={date}>{formatDate(date, locale)}</time>
          </h2>
          <ol className="divide-y divide-border border-t border-border md:border-t-0">
            {items.map((e) => (
              <li key={e.id}>
                <EventItem event={e} locale={locale} base={props.base} />
              </li>
            ))}
          </ol>
        </section>
      ))}
      {count > visible && (
        <button
          type="button"
          className="btn self-center"
          disabled={loading}
          onClick={() => {
            loadAll();
            setVisible(visible + PAGE_SIZE);
          }}
        >
          {loading ? t("changes.log.loading") : t("table.showMore", { count: count - visible })}
        </button>
      )}
    </div>
  );
}
