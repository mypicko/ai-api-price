/**
 * RSS 2.0（API 文档 §2.8）：最近 100 条事件，不包括 context_change。
 */
import type { ChangeEvent, ChangeField, MediaUnit } from "@aipb/shared";
import { createT, type MessageKey } from "./i18n";
import type { Locale } from "./locale";
import { formatMediaPrice, formatPct, formatPrice, formatTokens } from "./shared-client";
import { absoluteUrl, joinBase, localePath, modelPath } from "./url";
import { el, textEl, xmlDocument, type XmlElement } from "./xml";

export const RSS_LIMIT = 100;

const TYPE_EMOJI: Readonly<Record<ChangeEvent["type"], string>> = {
  price_down: "🔻",
  price_up: "🔺",
  new_model: "🆕",
  removed: "⛔",
  restored: "♻️",
  context_change: "↔️",
};

export interface RssContext {
  readonly locale: Locale;
  /** 例如 https://alice.github.io */
  readonly site: string;
  readonly base: string;
  readonly generatedAt: string;
  readonly platformName: (id: string) => string;
  /** 报价按版本归到别的模型页时，返回那一页的 slug（version-pages.ts） */
  readonly pageSlug?: (event: ChangeEvent) => string | undefined;
  /** new_model 标题需要当前价格 */
  readonly currentPrices: (
    offeringId: string,
  ) => { input: number | null; output: number | null } | null;
  /** 视频/图像事件：返回计价单位和价格榜链接（站内相对路径，不含站点）；文本事件返回 null */
  readonly media?: (
    event: ChangeEvent,
  ) => { readonly unit: MediaUnit; readonly path: string } | null;
  /** 单个模型的订阅源：覆盖频道标题和链接 */
  readonly channelTitle?: string;
  readonly channelLink?: string;
}

/** ¥16.00 → ¥16，$0.150 → $0.15（标题用紧凑写法，描述用完整写法） */
export function compactPrice(text: string): string {
  return text.replace(/(\d)\.(\d*?)0+(?!\d)/g, (_, int: string, frac: string) =>
    frac ? `${int}.${frac}` : int,
  );
}

function fieldValue(
  field: ChangeField,
  value: number | null,
  event: ChangeEvent,
  ctx: RssContext,
): string {
  if (field.field === "contextWindow") return formatTokens(value);
  const unit = ctx.media?.(event)?.unit;
  if (!unit) return formatPrice(value, event.currency, { locale: ctx.locale });
  // 视频/图像：输入参考图总是按张计价
  const fieldUnit: MediaUnit = field.field === "input" ? "per_image" : unit;
  return formatMediaPrice(value, event.currency, fieldUnit, { locale: ctx.locale });
}

function fieldLabel(field: ChangeField["field"], event: ChangeEvent, ctx: RssContext): MessageKey {
  if (ctx.media?.(event) && (field === "input" || field === "output"))
    return `media.field.${field}`;
  return `change.field.${field}` as MessageKey;
}

function newMediaTitle(event: ChangeEvent, ctx: RssContext, unit: MediaUnit): string {
  const prices = ctx.currentPrices(event.offeringId);
  const price = compactPrice(
    formatMediaPrice(prices?.output ?? null, event.currency, unit, { locale: ctx.locale }),
  );
  const platform = ctx.platformName(event.platform);
  return createT(ctx.locale)("rss.newMedia", { name: event.displayName, platform, price });
}

export function rssTitle(event: ChangeEvent, ctx: RssContext): string {
  const t = createT(ctx.locale);
  const name = event.displayName;
  const platform = ctx.platformName(event.platform);
  const emoji = TYPE_EMOJI[event.type];
  const media = ctx.media?.(event);
  if (event.type === "new_model" && media)
    return `${emoji} ${newMediaTitle(event, ctx, media.unit)}`;
  if (event.type === "new_model") {
    const prices = ctx.currentPrices(event.offeringId);
    const fmt = (v: number | null | undefined): string =>
      compactPrice(formatPrice(v ?? null, event.currency, { locale: ctx.locale }));
    return `${emoji} ${t("rss.new", { name, platform, input: fmt(prices?.input), output: fmt(prices?.output) })}`;
  }
  if (event.type === "removed") return `${emoji} ${t("rss.removed", { name, platform })}`;
  if (event.type === "restored") return `${emoji} ${t("rss.restored", { name, platform })}`;
  const fields = event.fields
    .map((f) =>
      t("rss.field", {
        field: t(fieldLabel(f.field, event, ctx)),
        old: compactPrice(fieldValue(f, f.old, event, ctx)),
        new: compactPrice(fieldValue(f, f.new, event, ctx)),
        pct: formatPct(f.pct),
      }),
    )
    .join(t("rss.fieldSeparator"));
  return `${emoji} ${t("rss.price", { name, platform, fields })}`;
}

export function rssDescription(event: ChangeEvent, ctx: RssContext): string {
  const t = createT(ctx.locale);
  if (event.fields.length === 0) return rssTitle(event, ctx).replace(/^\S+\s/, "");
  const body = event.fields
    .map((f) =>
      t("rss.descField", {
        field: t(
          ctx.media?.(event)
            ? fieldLabel(f.field, event, ctx)
            : (`rss.short.${f.field}` as MessageKey),
        ),
        old: fieldValue(f, f.old, event, ctx),
        new: fieldValue(f, f.new, event, ctx),
      }),
    )
    .join(t("rss.fieldSeparator"));
  // 视频/图像的价格自带单位，不是每百万 token
  return ctx.media?.(event) ? body : t("rss.perMillion", { body });
}

export function selectRssEvents(events: readonly ChangeEvent[]): readonly ChangeEvent[] {
  return events
    .filter((e) => e.type !== "context_change")
    .toSorted((a, b) => b.detectedAt.localeCompare(a.detectedAt) || a.id.localeCompare(b.id))
    .slice(0, RSS_LIMIT);
}

function rssItem(event: ChangeEvent, ctx: RssContext): XmlElement {
  const mediaPath = ctx.media?.(event)?.path;
  const link = absoluteUrl(
    ctx.site,
    mediaPath ??
      joinBase(
        ctx.base,
        localePath(ctx.locale, modelPath(ctx.pageSlug?.(event) ?? event.modelSlug)),
      ),
  );
  return el("item", {}, [
    textEl("title", rssTitle(event, ctx)),
    textEl("link", link),
    textEl("guid", event.id, { isPermaLink: "false" }),
    textEl("pubDate", new Date(event.detectedAt).toUTCString()),
    textEl("category", event.type),
    textEl("description", rssDescription(event, ctx)),
  ]);
}

export function buildRss(events: readonly ChangeEvent[], ctx: RssContext): string {
  const t = createT(ctx.locale);
  const home = absoluteUrl(ctx.site, joinBase(ctx.base, localePath(ctx.locale)));
  const channel = el("channel", {}, [
    textEl("title", ctx.channelTitle ?? t("rss.title")),
    textEl("link", ctx.channelLink ?? home),
    textEl("description", t("rss.description")),
    textEl("language", ctx.locale === "zh" ? "zh-cn" : "en"),
    textEl("lastBuildDate", new Date(ctx.generatedAt).toUTCString()),
    ...selectRssEvents(events).map((e) => rssItem(e, ctx)),
  ]);
  return xmlDocument(el("rss", { version: "2.0" }, [channel]));
}
