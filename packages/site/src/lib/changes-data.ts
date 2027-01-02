/**
 * 变动日志页面数据（DEV §3.10）：首屏只内嵌第一页事件，其余按需从 data/changes.json 取，
 * 避免把 90 天的全部记录（数千条）序列化进 HTML。
 */
import { RECENT_CHANGES_DAYS } from "./api";
import type { Locale } from "./locale";
import { eventsWithinDays, type SiteModel } from "./site-model";
import { toEventView, type EventView } from "./views";

/** 浏览器端按需拉取的全量变动视图（含 base 和语言前缀由调用方拼） */
export const CHANGES_DATA_PATH = "data/changes.json";

/** 第一页条数：之后点「显示更多」或筛选时才取全量 */
export const CHANGES_PAGE_SIZE = 100;

/** 最近 90 天的全部变动（detectedAt 倒序），已转成展示用视图 */
export function changeEventViews(model: SiteModel, locale: Locale): readonly EventView[] {
  return eventsWithinDays(model.events, model.generatedAt, RECENT_CHANGES_DAYS).map((e) =>
    toEventView(model, e, locale),
  );
}
