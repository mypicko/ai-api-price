/**
 * CLI 入口（API 文档 §3.3）。在仓库根目录执行：pnpm pipeline <命令>
 *   run [--dry-run] [--only a,b] [--no-notify]
 *   snapshot <sourceId>
 *   notify:test
 *   validate
 *   quarantine:list
 * 退出码见 DEV_DOCUMENT §9.1。
 */
import { appendFileSync, existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FxFileSchema, type Warning } from "@aipb/shared";
import { loadConfig, type AppConfig } from "./config";
import { createBrowserClient, type BrowserClient } from "./core/browser";
import { isPipelineError } from "./core/errors";
import { createHttpClient, type HttpClient } from "./core/http";
import { createLogger, type Logger } from "./core/logger";
import { createNotifiers, createWechatDrafter, type NotifierDeps } from "./notify";
import { buildWechatArticle } from "./notify/wechat-article";
import { loadArticleContext } from "./notify/wechat-context";
import { ALL_SOURCES } from "./sources/registry";
import { runPipeline } from "./steps/run";
import { parseRunFlags } from "./tools/cli-args";
import { runNotifyTest } from "./tools/notify-test";
import { MEDIA_DIR } from "./steps/media-lane";
import { formatQuarantine, loadQuarantine } from "./tools/quarantine-list";
import { runSnapshot } from "./tools/snapshot";
import { validateDataDir } from "./tools/validate-data";
import { migrateDataDir } from "./tools/migrate-slugs";
import { sendFeishuCard } from "./notify/feishu";
import {
  buildRunSummary,
  buildSummaryCard,
  checkSiteHealth,
  parseSummaryEnv,
} from "./notify/run-summary";
import { runBaiduPush } from "./tools/baidu-push";
import { buildWeekly, isMonday, writeWeeklyPreview } from "./tools/wechat-weekly";
import { buildCnIntlArticle, fetchCnIntl, parseCnIntl } from "./notify/wechat-topic";
import { previewPage, reportForDate, runWechatPreview } from "./tools/wechat-preview";
import { readJsonFile } from "./steps/state";
import { shanghaiDate } from "./steps/dates";
import { DEFAULT_ADMIN_PORT, startAdminServer } from "./admin/server";
import { loadAliases } from "./config-files";
import { createAliasResolver } from "./steps/normalize";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const FIXTURES_DIR = path.join(ROOT_DIR, "packages/pipeline/tests/fixtures");

const USAGE = `用法：pnpm pipeline <命令>
  run [--dry-run] [--only a,b] [--no-notify]   完整运行一次管线
  snapshot <sourceId>                          保存数据源原文到 tests/fixtures/<sourceId>/
  notify:test                                  给所有已配置的渠道发测试消息
  validate                                     用 schema 校验 data/ 下的全部文件
  quarantine:list                              列出隔离区条目
  migrate-slugs [--dry-run]                    模型 ID 规则改动后，把 data/ 的已有数据改名合并
  wechat:preview [YYYY-MM-DD]                  生成公众号日报的本地预览（.preview/），不调接口
  admin [--port 4400]                          启动本地后台（只在本机，只读），浏览器打开 http://localhost:4400
  wechat:draft [YYYY-MM-DD]                    把某一天（默认北京时间今天）的日报存进公众号草稿箱（需要 WECHAT_* 配置和 IP 白名单）
  wechat:weekly [YYYY-MM-DD] [--preview] [--monday-only]  公众号周报（统计运行日之前的那一周）：--preview 只写本地预览，否则存进草稿箱
  wechat:topic cn-intl [--preview] [--from <文件>]  公众号专题「国内 vs 海外价格」：读网站的 /api/v1/cn-vs-intl.json（--from 改读本地文件）
  notify:summary                               每日任务结束后把各任务结果、国内站检查、公众号草稿标题汇总发到飞书（daily 的 summary 任务用）
  baidu:push [YYYY-MM-DD]                      把国内站网址推送给百度普通收录（需要 CN_SITE_URL 和 BAIDU_PUSH_TOKEN）
`;

/** 在 GitHub Actions 里把结果交给后面的任务（写进 $GITHUB_OUTPUT）；本地运行时什么都不做 */
function setJobOutput(key: string, value: string): void {
  const file = process.env["GITHUB_OUTPUT"];
  if (file) appendFileSync(file, `${key}=${value.replace(/[\r\n]+/g, " ")}\n`);
}

function out(text: string): void {
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
}

function loadDotEnv(): void {
  const file = path.join(ROOT_DIR, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

interface Runtime {
  readonly config: AppConfig;
  readonly configWarnings: readonly Warning[];
  readonly logger: Logger;
  readonly http: HttpClient;
  readonly browser: BrowserClient;
}

function createRuntime(): Runtime {
  loadDotEnv();
  const { config, warnings } = loadConfig(process.env);
  const logger = createLogger({ level: config.logLevel });
  warnings.forEach((w) => logger.warn(w.message, { code: w.code }));
  const userAgent = `AIPriceBoardBot/1.0 (+${config.siteUrl}/about)`;
  return {
    config,
    configWarnings: warnings,
    logger,
    // OpenRouter 是公开 API，服务商报价要逐个模型请求（几百次），间隔放宽到 200ms
    http: createHttpClient({ userAgent, hostIntervalMs: { "openrouter.ai": 200 } }),
    browser: createBrowserClient({ userAgent }),
  };
}

function notifierDeps(rt: Runtime): NotifierDeps {
  return {
    http: rt.http,
    now: () => new Date(),
    wechatContext: () => loadArticleContext(ROOT_DIR, DATA_DIR),
    rootDir: ROOT_DIR,
    logger: rt.logger,
  };
}

function selectedSources(
  only: readonly string[] | null,
  config: AppConfig,
): ReadonlySet<string> | null {
  const list = only ?? config.sourcesEnabled;
  if (list === null || list.length === 0) return null;
  const known = new Set(ALL_SOURCES.map((s) => s.id));
  const unknown = list.filter((id) => !known.has(id));
  if (unknown.length > 0)
    throw new Error(`未知的数据源：${unknown.join(", ")}（可选：${[...known].join(", ")}）`);
  return new Set(list);
}

async function commandRun(args: readonly string[], rt: Runtime): Promise<number> {
  const flags = parseRunFlags(args);
  const result = await runPipeline({
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    sources: ALL_SOURCES,
    selected: selectedSources(flags.only, rt.config),
    config: rt.config,
    configWarnings: rt.configWarnings,
    http: rt.http,
    browser: rt.browser,
    logger: rt.logger,
    clock: () => new Date(),
    dryRun: flags.dryRun || rt.config.dryRun,
    notify: flags.notify,
    notifiers: createNotifiers(rt.config, notifierDeps(rt)),
  });
  out(result.summary);
  return result.exitCode;
}

async function commandSnapshot(args: readonly string[], rt: Runtime): Promise<number> {
  const source = ALL_SOURCES.find((s) => s.id === args[0]);
  if (!source)
    throw new Error(
      `用法：pnpm pipeline snapshot <sourceId>（可选：${ALL_SOURCES.map((s) => s.id).join(", ")}）`,
    );
  const result = await runSnapshot({
    source,
    ctx: {
      http: rt.http,
      browser: rt.browser,
      logger: rt.logger,
      now: new Date(),
      rootDir: ROOT_DIR,
    },
    fixturesRoot: FIXTURES_DIR,
  });
  result.files.forEach((f) => out(`已保存：${path.relative(ROOT_DIR, f)}`));
  if (result.error) {
    out(`解析失败：${result.error.message}`);
    return 1;
  }
  out(`解析出 ${result.offeringCount} 条报价`);
  return 0;
}

async function commandNotifyTest(rt: Runtime): Promise<number> {
  const notifiers = createNotifiers(rt.config, notifierDeps(rt));
  if (notifiers.length === 0) {
    out("没有已配置的推送渠道（FEISHU_WEBHOOK_URL / TELEGRAM_* / SMTP_*）");
    return 1;
  }
  const result = await runNotifyTest(notifiers, new Date(), rt.config.siteUrl, rt.logger);
  result.sent.forEach((id) => out(`✅ ${id}`));
  result.warnings.forEach((w) => out(`❌ ${w.message}`));
  return result.warnings.length === 0 ? 0 : 1;
}

async function commandValidate(): Promise<number> {
  const checks = await validateDataDir(DATA_DIR);
  checks.forEach((c) => out(`${c.ok ? "✅" : "❌"} ${c.file}${c.error ? `：${c.error}` : ""}`));
  const failed = checks.filter((c) => !c.ok).length;
  out(`共 ${checks.length} 个文件，${failed} 个不合法`);
  return failed === 0 ? 0 : 1;
}

async function commandMigrateSlugs(args: readonly string[]): Promise<number> {
  const dryRun = args.includes("--dry-run");
  const resolve = createAliasResolver(await loadAliases(ROOT_DIR));
  const result = await migrateDataDir(DATA_DIR, resolve, { dryRun });
  out(`改名报价 ${result.renamedOfferings} 条，合并掉重复 ${result.mergedOfferings} 条`);
  out(`历史文件 ${result.historyFilesBefore} → ${result.historyFilesAfter}`);
  result.removed.forEach((f) => out(`${dryRun ? "将删除" : "已删除"}：${f}`));
  out(dryRun ? "DRY RUN：没有写入 data/" : `已写入 ${result.written.length} 个文件`);
  return 0;
}

async function dispatch(command: string | undefined, args: readonly string[]): Promise<number> {
  if (command === undefined || command === "help" || command === "--help") {
    out(USAGE);
    return command === undefined ? 1 : 0;
  }
  if (command === "validate") return commandValidate();
  if (command === "migrate-slugs") return commandMigrateSlugs(args);
  if (command === "wechat:preview") return commandWechatPreview(args);
  if (command === "admin") return commandAdmin(args);
  if (command === "baidu:push") return commandBaiduPush(args);
  if (command === "quarantine:list") {
    out(formatQuarantine(await loadQuarantine(DATA_DIR)));
    out(formatQuarantine(await loadQuarantine(DATA_DIR, MEDIA_DIR), "视频/图像隔离区"));
    return 0;
  }
  const rt = createRuntime();
  try {
    if (command === "run") return await commandRun(args, rt);
    if (command === "snapshot") return await commandSnapshot(args, rt);
    if (command === "notify:test") return await commandNotifyTest(rt);
    if (command === "wechat:draft") return await commandWechatDraft(args, rt);
    if (command === "notify:summary") return await commandNotifySummary(rt);
    if (command === "wechat:weekly") return await commandWechatWeekly(args, rt);
    if (command === "wechat:topic") return await commandWechatTopic(args, rt);
    out(`未知命令：${command}\n${USAGE}`);
    return 1;
  } finally {
    await rt.browser.close();
  }
}

function parsePort(args: readonly string[]): number {
  const index = args.indexOf("--port");
  if (index === -1) return DEFAULT_ADMIN_PORT;
  const port = Number(args[index + 1]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535)
    throw new Error("--port 需要 1~65535 之间的端口号，例如 --port 4400");
  return port;
}

/** 本地后台常驻运行，Ctrl+C 退出 */
async function commandAdmin(args: readonly string[]): Promise<number> {
  loadDotEnv();
  const server = await startAdminServer(
    { rootDir: ROOT_DIR, dataDir: DATA_DIR, env: process.env },
    parsePort(args),
  );
  out(`本地后台已启动：${server.url}（只在本机可访问，按 Ctrl+C 退出）`);
  await new Promise<void>((resolve) => process.once("SIGINT", () => resolve()));
  await server.close();
  return 0;
}

async function commandWechatPreview(args: readonly string[]): Promise<number> {
  loadDotEnv();
  const { config } = loadConfig(process.env);
  const result = await runWechatPreview({
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    outDir: path.join(ROOT_DIR, ".preview"),
    siteUrl: config.siteUrl,
    ...(args[0] === undefined ? {} : { date: args[0] }),
  });
  if (!result.file || !result.article) {
    out(`${result.date} 没有值得发的变动，不生成文章`);
    return 0;
  }
  out(
    `标题：${result.article.title}\n摘要：${result.article.digest || "（留空，公众号自动抓正文开头）"}\n预览：${path.relative(ROOT_DIR, result.file)}`,
  );
  return 0;
}

async function commandWechatDraft(args: readonly string[], rt: Runtime): Promise<number> {
  const notifier = createNotifiers(rt.config, notifierDeps(rt)).find((n) => n.id === "wechat");
  if (!notifier) {
    out("没有配置公众号：在 .env 里填写 WECHAT_APPID 和 WECHAT_APPSECRET");
    return 1;
  }
  // 每日自动运行不带日期：取北京时间当天，当天没有变动就不建草稿（不能拿前几天的旧变动凑数）
  const report = await reportForDate({
    dataDir: DATA_DIR,
    siteUrl: rt.config.siteUrl,
    date: args[0] ?? shanghaiDate(new Date()),
  });
  const article = buildWechatArticle(report, await loadArticleContext(ROOT_DIR, DATA_DIR));
  if (!article) {
    out(`${report.date} 没有值得发的变动，不生成草稿`);
    return 0;
  }
  await notifier.send(report);
  setJobOutput("draft_title", article.title);
  out(`${report.date} 的日报已存进草稿箱，去「公众号助手」确认后群发`);
  return 0;
}

/** 当天有变动的模型页优先推送；没配置令牌时跳过（返回 0，不让每日任务失败） */
async function commandBaiduPush(args: readonly string[]): Promise<number> {
  loadDotEnv();
  const report = await reportForDate({
    dataDir: DATA_DIR,
    siteUrl: "",
    date: args[0] ?? shanghaiDate(new Date()),
  });
  const changedSlugs = [...new Set(report.changes.map((e) => e.modelSlug))];
  const result = await runBaiduPush({ env: process.env, changedSlugs, date: report.date });
  if (result.status === "skipped") {
    out(`百度推送已跳过：${result.reason}`);
    setJobOutput("result", `已跳过（${result.reason}）`);
    return 0;
  }
  setJobOutput(
    "result",
    result.success === 0 && result.remain === 0
      ? "今日额度已用完"
      : `成功 ${result.success} 条，剩余额度 ${result.remain}`,
  );
  out(
    `百度推送：提交 ${result.urls.length} 条，成功 ${result.success} 条，今日剩余额度 ${result.remain}\n${result.urls.join("\n")}`,
  );
  return 0;
}

async function commandWechatWeekly(args: readonly string[], rt: Runtime): Promise<number> {
  const runDate = args.find((a) => !a.startsWith("--")) ?? shanghaiDate(new Date());
  if (args.includes("--monday-only") && !isMonday(runDate)) {
    out(`${runDate} 不是周一，不生成周报`);
    return 0;
  }
  const result = await buildWeekly({
    rootDir: ROOT_DIR,
    dataDir: DATA_DIR,
    siteUrl: rt.config.siteUrl,
    runDate,
  });
  if (!result.article) {
    out(`${result.start}～${result.end} 没有可写的内容，不生成周报`);
    return 0;
  }
  out(
    `标题：${result.article.title}\n摘要：${result.article.digest || "（留空，公众号自动抓正文开头）"}`,
  );
  if (args.includes("--preview")) {
    const file = await writeWeeklyPreview(path.join(ROOT_DIR, ".preview"), result, {
      rootDir: ROOT_DIR,
      siteUrl: rt.config.siteUrl,
    });
    out(`预览：${path.relative(ROOT_DIR, file ?? "")}`);
    return 0;
  }
  const save = createWechatDrafter(rt.config, notifierDeps(rt));
  if (!save) {
    out("没有配置公众号：在 .env 里填写 WECHAT_APPID 和 WECHAT_APPSECRET");
    return 1;
  }
  await save(result.article);
  setJobOutput("weekly_title", result.article.title);
  out(`${result.start}～${result.end} 的周报已存进草稿箱，去「公众号助手」确认后群发`);
  return 0;
}

async function commandWechatTopic(args: readonly string[], rt: Runtime): Promise<number> {
  if (args[0] !== "cn-intl") {
    out("用法：pnpm pipeline wechat:topic cn-intl [--preview] [--from <文件>]");
    return 1;
  }
  const fromIndex = args.indexOf("--from");
  const from = fromIndex >= 0 ? args[fromIndex + 1] : undefined;
  const data = from
    ? parseCnIntl(
        JSON.parse(
          await readFile(path.resolve(process.env["INIT_CWD"] ?? process.cwd(), from), "utf8"),
        ),
        from,
      )
    : await fetchCnIntl(rt.config.siteUrl);
  const fx = await readJsonFile(path.join(DATA_DIR, "fx.json"), FxFileSchema);
  const article = buildCnIntlArticle(
    data,
    data.dataDate,
    rt.config.siteUrl,
    fx?.latest.usdCny ?? null,
  );
  if (!article) {
    out("没有可对比的数据，不生成文章");
    return 0;
  }
  out(`标题：${article.title}\n摘要：${article.digest}`);
  if (args.includes("--preview")) {
    const file = path.join(ROOT_DIR, ".preview", `wechat-cn-intl-${data.dataDate}.html`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, previewPage(article), "utf8");
    out(`预览：${path.relative(ROOT_DIR, file)}`);
    return 0;
  }
  const save = createWechatDrafter(rt.config, notifierDeps(rt));
  if (!save) {
    out("没有配置公众号：在 .env 里填写 WECHAT_APPID 和 WECHAT_APPSECRET");
    return 1;
  }
  await save(article);
  out("专题文章已存进草稿箱，去「公众号助手」确认后群发");
  return 0;
}

/** 失败告警 + 公众号草稿提醒；没配置飞书时只打印 */
async function commandNotifySummary(rt: Runtime): Promise<number> {
  const env = process.env;
  const date = shanghaiDate(new Date());
  const site = env["CN_SITE_URL"]?.trim() ?? "";
  const runUrl =
    env["GITHUB_SERVER_URL"] && env["GITHUB_REPOSITORY"] && env["GITHUB_RUN_ID"]
      ? `${env["GITHUB_SERVER_URL"]}/${env["GITHUB_REPOSITORY"]}/actions/runs/${env["GITHUB_RUN_ID"]}`
      : `${rt.config.siteUrl}/`;
  const summary = buildRunSummary({
    ...parseSummaryEnv(env),
    date,
    health: site === "" ? null : await checkSiteHealth(site, date),
    runUrl,
  });
  out(`${summary.title}\n${summary.lines.join("\n")}`);
  if (!summary.shouldSend) {
    out("全部正常且没有草稿，不发飞书");
    return 0;
  }
  if (!rt.config.feishu) {
    out("没有配置飞书（FEISHU_WEBHOOK_URL），只打印不发送");
    return 0;
  }
  await sendFeishuCard(
    { config: rt.config.feishu, http: rt.http, now: () => new Date() },
    buildSummaryCard(summary, runUrl),
  );
  out("已发到飞书");
  return 0;
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  try {
    process.exitCode = await dispatch(command, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = isPipelineError(error) ? error.code : "E0001";
    createLogger().error(message, { code });
    process.exitCode = 1;
  }
}

await main();
