/**
 * 推送入口：根据配置创建渠道，逐个发送。推送失败只记 E5001，不影响流程（DEV §3.9）。
 */
import type { Warning } from "@aipb/shared";
import type { AppConfig } from "../config";
import { toPipelineError } from "../core/errors";
import type { HttpClient } from "../core/http";
import type { Logger } from "../core/logger";
import { makeWarning } from "../steps/types";
import { createEmailNotifier, type MailTransport } from "./email";
import { createFeishuNotifier } from "./feishu";
import { createTelegramNotifier } from "./telegram";
import type { DailyReport, Notifier } from "./types";
import {
  createWechatNotifier,
  fetchSiteCover,
  saveWechatDraft,
  type WechatNotifierDeps,
} from "./wechat";
import { createWechatApi } from "./wechat-api";
import { renderCover } from "./wechat-cover";
import type { ArticleContext, WechatArticle } from "./wechat-article";

export { buildReportText, shouldNotify } from "./format";
export type { DailyReport, Notifier } from "./types";

export interface NotifierDeps {
  readonly http: HttpClient;
  readonly now: () => Date;
  readonly mailTransport?: MailTransport;
  /** 公众号文章需要的厂商名、平台名和当天价格；不提供时不启用公众号渠道 */
  readonly wechatContext?: () => Promise<ArticleContext>;
  /** 仓库根目录：生成公众号日报封面时找字体；不提供时用固定封面 */
  readonly rootDir?: string;
  readonly logger?: Logger;
}

function wechatDeps(config: AppConfig, deps: NotifierDeps): WechatNotifierDeps | null {
  if (!config.wechat || !deps.wechatContext) return null;
  const { appId, appSecret } = config.wechat;
  return {
    config: config.wechat,
    api: createWechatApi({ appId, appSecret }),
    loadContext: deps.wechatContext,
    fetchCover: () => fetchSiteCover(config.siteUrl),
    ...(deps.rootDir
      ? {
          renderCover: (cover) =>
            renderCover(cover, { rootDir: deps.rootDir ?? "", siteUrl: config.siteUrl }),
        }
      : {}),
    onCoverFailed: (error) =>
      deps.logger?.warn("公众号：生成当天封面失败，改用固定封面", {
        error: error instanceof Error ? error.message : String(error),
      }),
    onCoverUploaded: (mediaId) =>
      deps.logger?.warn(
        "公众号：已上传封面，把下面的 media_id 填进 WECHAT_THUMB_MEDIA_ID，以后不再重复上传",
        {
          mediaId,
        },
      ),
    onDraftCreated: (title, mediaId) =>
      deps.logger?.info("公众号：草稿已保存，去「公众号助手」确认后群发", { title, mediaId }),
  };
}

function createWechat(config: AppConfig, deps: NotifierDeps): Notifier | null {
  const wd = wechatDeps(config, deps);
  return wd ? createWechatNotifier(wd) : null;
}

/** 直接存一篇文章进草稿箱（周报用）；没配置公众号时返回 null */
export function createWechatDrafter(
  config: AppConfig,
  deps: NotifierDeps,
): ((article: WechatArticle) => Promise<void>) | null {
  const wd = wechatDeps(config, deps);
  return wd ? (article) => saveWechatDraft(wd, article) : null;
}

/** 飞书排第一：默认且主要的渠道 */
export function createNotifiers(config: AppConfig, deps: NotifierDeps): readonly Notifier[] {
  return [
    config.feishu
      ? createFeishuNotifier({ config: config.feishu, http: deps.http, now: deps.now })
      : null,
    config.telegram ? createTelegramNotifier({ config: config.telegram, http: deps.http }) : null,
    config.email
      ? createEmailNotifier({
          config: config.email,
          ...(deps.mailTransport ? { transport: deps.mailTransport } : {}),
        })
      : null,
    createWechat(config, deps),
  ].filter((n): n is Notifier => n !== null);
}

export interface SendResult {
  readonly sent: readonly string[];
  readonly warnings: readonly Warning[];
}

export async function sendReport(
  notifiers: readonly Notifier[],
  report: DailyReport,
  logger: Logger,
): Promise<SendResult> {
  const results = await Promise.all(
    notifiers.map(async (notifier) => {
      try {
        await notifier.send(report);
        logger.info("推送成功", { channel: notifier.id });
        return { id: notifier.id, warning: null };
      } catch (error) {
        const err = toPipelineError(error, "E5001");
        logger.error("推送失败", { channel: notifier.id, code: "E5001", error: err.message });
        return { id: notifier.id, warning: makeWarning("E5001", `${notifier.id}：${err.message}`) };
      }
    }),
  );
  return {
    sent: results.filter((r) => r.warning === null).map((r) => r.id),
    warnings: results.flatMap((r) => (r.warning ? [r.warning] : [])),
  };
}
