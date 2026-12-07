/**
 * 公众号推送渠道（DEV_DOCUMENT §3.24）：只新建草稿，由人在「公众号助手」里确认后手动群发
 * （个人主体未认证订阅号没有群发接口权限）。
 * - 当天没有值得发的变动时什么都不做
 * - 日报、周报的封面按看点生成（wechat-cover.ts）并上传为永久素材；生成或上传失败时退回固定封面
 * - 固定封面优先用 WECHAT_THUMB_MEDIA_ID；没填时下载网站分享图上传为永久素材，并通过回调提示保存 media_id
 */
import type { WechatConfig } from "../config";
import { PipelineError } from "../core/errors";
import type { DailyReport, Notifier } from "./types";
import type { WechatApi } from "./wechat-api";
import {
  buildWechatArticle,
  type ArticleContext,
  type CoverText,
  type WechatArticle,
} from "./wechat-article";

export interface WechatNotifierDeps {
  readonly config: WechatConfig;
  readonly api: WechatApi;
  readonly loadContext: () => Promise<ArticleContext>;
  /** 下载封面图（PNG） */
  readonly fetchCover: () => Promise<Uint8Array<ArrayBuffer>>;
  /** 按看点生成当天的封面（PNG）；不提供时一律用固定封面 */
  readonly renderCover?: (cover: CoverText) => Promise<Uint8Array<ArrayBuffer>>;
  readonly onCoverFailed?: (error: unknown) => void;
  readonly onCoverUploaded?: (mediaId: string) => void;
  readonly onDraftCreated?: (title: string, mediaId: string) => void;
}

/** 把一篇文章存进草稿箱（日报、周报共用） */
export async function saveWechatDraft(
  deps: WechatNotifierDeps,
  article: WechatArticle,
): Promise<void> {
  const draftId = await deps.api.addDraft({
    title: article.title,
    author: deps.config.author,
    digest: article.digest,
    content: article.html,
    contentSourceUrl: article.contentSourceUrl,
    thumbMediaId: (await dailyCover(deps, article.cover)) ?? (await thumbMediaId(deps)),
  });
  deps.onDraftCreated?.(article.title, draftId);
}

/** 生成并上传这篇的封面（日报、周报）；失败只提示，不影响存草稿 */
async function dailyCover(
  deps: WechatNotifierDeps,
  cover: CoverText | undefined,
): Promise<string | null> {
  if (!cover || !deps.renderCover) return null;
  try {
    return await deps.api.uploadImage(await deps.renderCover(cover), "cover-daily.png");
  } catch (error) {
    deps.onCoverFailed?.(error);
    return null;
  }
}

async function thumbMediaId(deps: WechatNotifierDeps): Promise<string> {
  if (deps.config.thumbMediaId) return deps.config.thumbMediaId;
  const id = await deps.api.uploadImage(await deps.fetchCover(), "cover.png");
  deps.onCoverUploaded?.(id);
  return id;
}

export function createWechatNotifier(deps: WechatNotifierDeps): Notifier {
  return {
    id: "wechat",
    isConfigured: (config) => config.wechat !== null,
    async send(report: DailyReport) {
      const article = buildWechatArticle(report, await deps.loadContext());
      if (article) await saveWechatDraft(deps, article);
    },
  };
}

/** 网站的分享图（1200×630 PNG），作为公众号封面 */
export async function fetchSiteCover(
  siteUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array<ArrayBuffer>> {
  const url = `${siteUrl}/og/site.png`;
  let response: Response;
  try {
    response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new PipelineError("E5001", `公众号：下载封面失败（${url}）`, { cause: error });
  }
  if (!response.ok)
    throw new PipelineError("E5001", `公众号：下载封面失败（HTTP ${response.status}，${url}）`);
  return new Uint8Array(await response.arrayBuffer());
}
