/**
 * 一条变动事件的展示（今日变动卡片、变动日志、模型详情页共用）。
 * 抓来的文本（模型名等）只作为纯文本渲染（安全项 S5）。
 */
import type { ChangeField, Currency } from "@aipb/shared";
import type { EventView } from "../lib/views";
import type { Locale } from "../lib/locale";
import {
  formatDateTime,
  formatDateTimeWithZone,
  formatShortDateTime,
  formatTime,
  t,
  type MessageKey,
} from "../lib/i18n";
import {
  convertCurrency,
  formatMediaPrice,
  formatPct,
  formatPrice,
  formatTokens,
} from "../lib/shared-client";
import { modelPath, pageHref } from "../lib/url";
import { PctBadge, TypeBadge } from "./ChangeBadge";

export type { EventView };

const CURRENCIES: readonly Currency[] = ["USD", "CNY"];

/**
 * 价格数值：同时渲染 USD / CNY 两份，由 <html data-currency> 决定显示哪份（跟随顶部币种切换）。
 * 原币种不换算、不加 ≈；换算的那份加 ≈ 并悬停提示汇率（STYLE §10.1）。
 */
function DualValue({
  field,
  value,
  event,
  locale,
}: {
  readonly field: ChangeField;
  readonly value: number | null;
  readonly event: EventView;
  readonly locale: Locale;
}) {
  if (field.field === "contextWindow") return <>{formatTokens(value)}</>;
  return (
    <>
      {CURRENCIES.map((currency) => {
        const converted = convertCurrency(value, event.currency, currency, event.usdCny);
        const approx = currency !== event.currency && converted !== null && converted !== 0;
        const text = event.unit
          ? // 视频/图像：输入参考图总是按张计价
            formatMediaPrice(
              converted,
              currency,
              field.field === "input" ? "per_image" : event.unit,
              { locale, approx },
            )
          : formatPrice(converted, currency, { locale, approx });
        return (
          <span
            key={currency}
            className={`cur-${currency} tabular`}
            title={approx ? event.fxNote : undefined}
          >
            {text}
          </span>
        );
      })}
    </>
  );
}

function fieldLabel(field: ChangeField["field"], event: EventView): MessageKey {
  if (event.unit && (field === "input" || field === "output")) return `media.field.${field}`;
  return `change.field.${field}` as MessageKey;
}

const INPUT: ChangeField = { field: "input", old: null, new: null, pct: null };
const OUTPUT: ChangeField = { field: "output", old: null, new: null, pct: null };

export function EventDetail({
  event,
  locale,
}: {
  readonly event: EventView;
  readonly locale: Locale;
}) {
  if (event.type === "new_model" && event.current) {
    return (
      <span className="tabular text-text-muted">
        {event.unit ? (
          <>
            {t(locale, fieldLabel("output", event))}{" "}
            <DualValue field={OUTPUT} value={event.current.output} event={event} locale={locale} />
            {event.current.input !== null && (
              <>
                {" · "}
                {t(locale, fieldLabel("input", event))}{" "}
                <DualValue field={INPUT} value={event.current.input} event={event} locale={locale} />
              </>
            )}
          </>
        ) : (
          <>
            {t(locale, "change.field.input")}{" "}
            <DualValue field={INPUT} value={event.current.input} event={event} locale={locale} /> ·{" "}
            {t(locale, "change.field.output")}{" "}
            <DualValue field={OUTPUT} value={event.current.output} event={event} locale={locale} />
          </>
        )}
      </span>
    );
  }
  if (event.fields.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {event.fields.map((f) => (
        <li key={f.field} className="flex flex-wrap items-center gap-x-2 gap-y-1 tabular">
          <span className="text-text-muted">{t(locale, fieldLabel(f.field, event))}</span>
          <span>
            <span className="text-text-muted line-through decoration-text-faint">
              <DualValue field={f} value={f.old} event={event} locale={locale} />
            </span>
            <span aria-hidden="true" className="px-1 text-text-faint">
              →
            </span>
            <span className="sr-only"> → </span>
            <span className="font-medium">
              <DualValue field={f} value={f.new} event={event} locale={locale} />
            </span>
          </span>
          {f.field !== "contextWindow" && <PctBadge pct={f.pct} locale={locale} />}
          {f.field === "contextWindow" && f.pct !== null && (
            <span className="text-small text-text-muted">{formatPct(f.pct)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export interface EventItemProps {
  readonly event: EventView;
  readonly locale: Locale;
  readonly base: string;
  /** 卡片样式（首页今日变动） */
  readonly variant?: "card" | "row";
  /** 行样式下同时显示日期（模型详情页） */
  readonly showDate?: boolean;
}

export function EventItem({
  event,
  locale,
  base,
  variant = "row",
  showDate = false,
}: EventItemProps) {
  const href = event.href ?? pageHref(base, locale, modelPath(event.modelSlug));
  const time =
    variant === "card"
      ? formatShortDateTime(event.detectedAt, locale)
      : showDate
        ? formatDateTime(event.detectedAt, locale)
        : formatTime(event.detectedAt);
  return (
    <div
      className={
        variant === "card"
          ? "card flex h-full flex-col gap-3 p-4"
          : "flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:gap-4"
      }
    >
      <div
        className={
          variant === "card"
            ? "flex items-center justify-between gap-2"
            : `flex shrink-0 items-center gap-3 ${showDate ? "sm:w-64" : "sm:w-40"}`
        }
      >
        <TypeBadge type={event.type} locale={locale} />
        <time
          dateTime={event.detectedAt}
          title={formatDateTimeWithZone(event.detectedAt, locale)}
          className="text-small tabular text-text-muted"
        >
          {time}
        </time>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-table">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <a href={href} className="font-semibold hover:text-accent hover:underline">
            {event.displayName}
          </a>
          <span className="text-small text-text-muted">
            {event.vendorName} · {event.platformName}
          </span>
          {event.confirmedFromQuarantine && (
            <span className="text-small text-text-faint">{t(locale, "change.fromQuarantine")}</span>
          )}
        </div>
        <EventDetail event={event} locale={locale} />
      </div>
    </div>
  );
}
