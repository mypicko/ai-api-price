# AI API 价格榜 · 开发文档（DEV_DOCUMENT）

| 项       | 内容                                                                 |
| -------- | -------------------------------------------------------------------- |
| 文档版本 | v1.1（新增视频/图像生成模型，§3.13）                                 |
| 创建日期 | 2026-10-18                                                           |
| 状态     | 规划已确认，待开发                                                   |
| 配套文档 | `AI_API_价格榜_API.md`（数据接口）· `AI_API_价格榜_STYLE.md`（规范） |

> 目标读者：任何接手本项目的开发者。读完本文档，应能不问任何问题直接继续开发。

---

## 目录

1. [项目概述](#1-项目概述)
2. [系统架构](#2-系统架构)
3. [模块设计](#3-模块设计)
4. [数据模型（ER 图）](#4-数据模型er-图)
5. [核心业务流程](#5-核心业务流程)
6. [时序图](#6-时序图)
7. [环境变量](#7-环境变量)
8. [第三方服务配置指南](#8-第三方服务配置指南)
9. [错误码对照表](#9-错误码对照表)
10. [性能预期与基准](#10-性能预期与基准)
11. [安全检查清单](#11-安全检查清单)
12. [测试策略](#12-测试策略)
13. [开发节点记录](#13-开发节点记录)
14. [问题汇总](#14-问题汇总)
15. [风险与应对](#15-风险与应对)

---

## 1. 项目概述

### 1.1 一句话定位

每天自动抓取全球主流 AI 模型 API 的最新价格，发布成一个免费托管、中英双语的比价网站。网站提供对比表、价格历史、成本计算器和变动提醒。

### 1.2 目标

| #   | 目标             | 衡量标准                                                           |
| --- | ---------------- | ------------------------------------------------------------------ |
| G1  | 数据每日自动更新 | 每天北京时间 07:17 起运行（错开整点高峰），约 8 点前完成，无需人工 |
| G2  | 覆盖面广         | 第一版 ≥ 15 个厂商/平台，≥ 300 个模型报价                          |
| G3  | 数据可信         | 疑似抓错的数据不上线；每条报价标注来源和抓取时间                   |
| G4  | 零运维成本       | 不需要服务器，GitHub 免费额度内运行                                |
| G5  | 好用             | 首屏 < 1.5s，手机和电脑都能用，中英文切换，美元/人民币切换         |

### 1.3 非目标（第一版不做）

- 用户注册登录、评论、收藏（纯静态站，没有后端）
- 模型能力评测/跑分（只做价格，最多附上下文长度等基础参数）
- 图片/语音/视频模型的复杂计费（第一版只做**文本 LLM 的 token 计费**；Embedding 作为 P2）
  - **1.1 起**：视频（按秒）和图像（按张）生成模型单独收录，见 §3.13。仍然不做：语音、按分辨率 × 时长的组合计费；按 token 计价的图像输出只换算 OpenAI 官方给出公式的 gpt-image-2.x（§3.13）
- 实时价格（每天更新一次）

### 1.4 用户画像

| 用户      | 场景             | 最关心                               |
| --------- | ---------------- | ------------------------------------ |
| 开发者    | 选模型、估算成本 | 输入/输出/缓存价、上下文长度、计算器 |
| 产品/老板 | 对比国内外成本   | 人民币换算、最便宜排序               |
| 站长本人  | 维护数据         | 抓取失败告警、变动推送               |

### 1.5 数据覆盖（第一版）

| 类别             | 厂商/平台                                                                                           | 数据来源方式                                     |
| ---------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 国际主流         | OpenAI、Anthropic、Google Gemini、xAI、Mistral、Cohere、DeepSeek（国际站）                          | LiteLLM 开源价格库（主）+ OpenRouter（交叉核对） |
| 国内大厂         | DeepSeek、阿里通义（百炼）、智谱 GLM、月之暗面 Kimi、字节豆包（火山方舟）、百度文心（千帆）         | 官网定价页抓取                                   |
| 聚合平台         | OpenRouter、硅基流动 SiliconFlow                                                                    | OpenRouter 官方接口；硅基流动抓定价页            |
| 汇率             | USD ↔ CNY                                                                                           | Frankfurter（主）/ open.er-api.com（备）         |
| 视频/图像（1.1） | MiniMax、Google、xAI、OpenAI、阿里、字节、Runway、Black Forest Labs、Stability AI、Recraft（§3.13） | LiteLLM 开源价格库中厂商直连的条目               |

---

## 2. 系统架构

### 2.1 总体架构

```
┌──────────────────────────── GitHub 仓库 ─────────────────────────────┐
│                                                                       │
│  .github/workflows/daily.yml   cron: "17 23 * * *"（UTC 23:17 = 北京 07:17）│
│         │                                                             │
│         ▼                                                             │
│  ┌─────────────────────── pipeline（Node 24 + TS）───────────────────┐ │
│  │                                                                   │ │
│  │  ① Fetch     并发运行各 Source 抓取器（互相隔离，单个失败不影响全局）│ │
│  │     ├─ litellm      ├─ openrouter   ├─ fx（汇率）                  │ │
│  │     ├─ deepseek     ├─ aliyun       ├─ zhipu                      │ │
│  │     ├─ moonshot     ├─ volcengine   ├─ qianfan   ├─ siliconflow   │ │
│  │     └─ manual（手动兜底 YAML）                                     │ │
│  │                                                                   │ │
│  │  ② Normalize  统一单位（每百万 token）、统一模型 ID、币种换算       │ │
│  │  ③ Validate   Zod 结构校验 + 异常规则（突变/骤减/过期）→ 隔离区     │ │
│  │  ④ Diff       与上次已发布数据对比 → ChangeEvent 列表              │ │
│  │  ⑤ Persist    写 data/（latest / history / changes / status）      │ │
│  │  ⑥ Notify     飞书 / Telegram / 邮件（变动摘要 + 失败告警）        │ │
│  └───────────────────────────────────────────────────────────────────┘ │
│         │ git commit "chore(data): 2026-10-19 价格更新"                 │
│         ▼                                                             │
│  ┌─────────────────────── site（Astro 静态站）────────────────────────┐ │
│  │  读取 data/ → 生成 HTML 页面 + /api/v1/*.json + rss.xml             │ │
│  └───────────────────────────────────────────────────────────────────┘ │
│         │ actions/deploy-pages                                         │
└─────────┼─────────────────────────────────────────────────────────────┘
          ▼
   https://<用户名>.github.io/<仓库名>/   ←── 访客浏览器 / RSS 阅读器 / 调用 JSON 的程序
```

### 2.2 关键设计决策

| 决策                      | 选择                                                     | 理由                                                                               |
| ------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 存储                      | Git 仓库内 JSON 文件，不用数据库                         | 零成本；Git 历史天然可追溯；静态站直接读                                           |
| 历史存储方式              | **变更点序列**（价格变了才追加一个点），不存每日全量快照 | 全量快照约 300KB/天、100MB+/年，会把仓库撑大；变更点序列一年也只有几百 KB          |
| 网站形态                  | 纯静态（SSG）                                            | GitHub Pages 只能托管静态文件；速度快、SEO 好                                      |
| 抓取与构建同一个 workflow | 是                                                       | `GITHUB_TOKEN` 推送的提交**不会触发**其他 workflow，所以分开写的话部署不会自动执行 |
| 语言                      | 全栈 TypeScript                                          | 抓取、校验 schema、前端共用一份类型定义                                            |
| 包管理                    | pnpm workspace（3 个包）                                 | `shared` 存类型/schema，`pipeline` 和 `site` 共同依赖它                            |

### 2.3 技术栈

| 层         | 技术                                        | 版本策略                            |
| ---------- | ------------------------------------------- | ----------------------------------- |
| 运行时     | Node.js 24 LTS（本地 ≥ 24 即可）            | `.nvmrc` = 24，`engines.node >= 24` |
| 包管理     | pnpm 9                                      | `packageManager` 字段锁定版本       |
| 语言       | TypeScript 5（strict）                      | —                                   |
| HTTP       | 原生 `fetch` + 自研重试封装                 | 无额外依赖                          |
| HTML 解析  | cheerio                                     | 用于服务端渲染的静态页面            |
| 浏览器渲染 | Playwright（仅 Chromium）                   | 仅用于 JS 渲染的定价页              |
| 校验       | Zod                                         | schema 放在 `shared` 包             |
| 网站框架   | Astro 7 + React 19（只用于交互组件）        | —                                   |
| 样式       | Tailwind CSS 4                              | 设计令牌见 STYLE §4                 |
| 图表       | uPlot                                       | 体积约 45KB，适合时间序列           |
| 测试       | Vitest（单元/集成）+ Playwright Test（E2E） | 覆盖率 ≥ 80%                        |
| 代码检查   | ESLint + Prettier + `tsc --noEmit`          | CI 必过                             |

### 2.4 目录结构

```
AI_API_价格榜/
├── .github/
│   └── workflows/
│       ├── daily.yml            # 每日：抓取 → 提交数据 → 构建 → 部署
│       └── ci.yml               # PR/推送：lint + 类型检查 + 测试 + 构建
├── packages/
│   ├── shared/                  # 共享类型 & Zod schema & 工具
│   │   └── src/
│   │       ├── schema.ts        # Offering / PricePoint / ChangeEvent ...
│   │       ├── units.ts         # 单位换算（per-token → per-1M）
│   │       └── slug.ts          # 模型 ID 规范化
│   ├── pipeline/                # 抓取管线
│   │   ├── src/
│   │   │   ├── index.ts         # CLI 入口：pnpm pipeline run
│   │   │   ├── core/
│   │   │   │   ├── http.ts      # fetch + 超时 + 重试 + 限速
│   │   │   │   ├── browser.ts   # Playwright 单例
│   │   │   │   ├── logger.ts
│   │   │   │   └── errors.ts    # PipelineError + 错误码
│   │   │   ├── sources/         # 每个数据源一个文件，实现 Source 接口
│   │   │   │   ├── litellm.ts
│   │   │   │   ├── litellm-media.ts  # LiteLLM 里的视频/图像生成条目
│   │   │   │   ├── openrouter.ts
│   │   │   │   ├── deepseek.ts
│   │   │   │   ├── aliyun.ts
│   │   │   │   ├── zhipu.ts
│   │   │   │   ├── moonshot.ts
│   │   │   │   ├── volcengine.ts
│   │   │   │   ├── qianfan.ts
│   │   │   │   ├── siliconflow.ts
│   │   │   │   ├── manual.ts
│   │   │   │   └── registry.ts  # 注册表：启用哪些源
│   │   │   ├── fx/              # 汇率
│   │   │   ├── steps/
│   │   │   │   ├── normalize.ts
│   │   │   │   ├── validate.ts
│   │   │   │   ├── diff.ts
│   │   │   │   ├── persist.ts
│   │   │   │   ├── media-normalize.ts  # 视频/图像的 V1/normalize/V2/V5
│   │   │   │   └── media-lane.ts       # 视频/图像的 reconcile/diff/history/落盘
│   │   │   └── notify/
│   │   │       ├── feishu.ts
│   │   │       ├── telegram.ts
│   │   │       ├── email.ts
│   │   │       └── index.ts
│   │   └── tests/
│   │       ├── fixtures/        # 各官网页面快照（HTML/JSON）
│   │       └── *.test.ts
│   └── site/                    # Astro 网站
│       ├── src/
│       │   ├── pages/
│       │   │   ├── index.astro              # 中文价格榜
│       │   │   ├── models/[vendor]/[model].astro
│       │   │   ├── calculator.astro
│       │   │   ├── changes.astro
│       │   │   ├── media.astro              # 视频/图像价格（1.1）
│       │   │   ├── about.astro
│       │   │   ├── en/...                   # 英文镜像路由
│       │   │   ├── api/v1/[...path].json.ts # 生成静态 JSON 接口
│       │   │   └── rss.xml.ts
│       │   ├── components/      # PriceTable / Calculator / PriceChart ...
│       │   ├── i18n/            # zh.json / en.json
│       │   ├── lib/             # 数据读取、格式化、换算
│       │   └── styles/
│       └── tests/e2e/
├── config/
│   ├── providers.yaml           # 厂商元数据（名称、官网、logo、地区）
│   ├── aliases.yaml             # 模型别名 → 规范 ID
│   ├── overrides.yaml           # 人工确认/强制放行/屏蔽
│   └── manual/                  # 手动兜底价格（抓不到的厂商）
│       └── <source>.yaml
├── data/                        # ⚠️ 由 pipeline 自动生成，人工勿改
│   ├── latest.json              # 当前已发布的全部报价
│   ├── history/<vendor>/<model>.json  # 每个模型的价格变更点序列
│   ├── changes/<YYYY-MM>.json   # 按月的变动事件
│   ├── quarantine.json          # 隔离区：疑似异常、待确认
│   ├── fx.json                  # 最近汇率 + 历史
│   ├── status.json              # 最近一次运行报告
│   └── media/                   # 视频/图像（1.1）：latest / quarantine / history / changes，结构同上
├── DEV_DOCUMENT.md
├── AI_API_价格榜_API.md
├── AI_API_价格榜_STYLE.md
├── .env.example
├── .nvmrc
├── package.json
└── pnpm-workspace.yaml
```

---

## 3. 模块设计

### 3.1 Source（抓取器）接口

每个数据源都实现同一个接口，管线不关心它内部是调接口还是抓网页。

```ts
// packages/pipeline/src/sources/types.ts
export interface Source {
  /** 唯一 ID，例如 "deepseek"、"openrouter" */
  readonly id: string;
  /** 这个源提供的报价属于哪个平台（官方直供 = 厂商自身） */
  readonly platform: PlatformId;
  /** 抓取方式，用于日志和超时策略 */
  readonly kind: "api" | "html" | "browser" | "manual";
  /** 单次抓取超时（毫秒） */
  readonly timeoutMs: number;
  /** 返回原始报价（尚未归一化）；失败时抛 PipelineError。1.1 起可以混有带 media 字段的视频/图像报价 */
  fetch(ctx: SourceContext): Promise<(RawOffering | RawMediaOffering)[]>;
}

export interface SourceContext {
  http: HttpClient; // 带重试和限速
  browser: () => Promise<BrowserPage>; // 懒加载 Playwright
  logger: Logger;
  now: Date;
}

export interface RawOffering {
  vendorHint: string; // 原始厂商名，如 "Anthropic"、"阿里云"
  modelName: string; // 原始模型名，如 "claude-sonnet-4-5"、"qwen-plus"
  currency: "USD" | "CNY";
  unit: "per_token" | "per_1k" | "per_1m"; // 原始计价单位
  input: number | null;
  output: number | null;
  cacheRead?: number | null;
  cacheWrite?: number | null;
  tiers?: RawTier[]; // 阶梯价（按上下文长度）
  contextWindow?: number | null;
  maxOutput?: number | null;
  sourceUrl: string; // 证据链接
  notes?: string; // 例如 "限时 5 折"、"夜间优惠"
}
```

**隔离原则**：管线用 `Promise.allSettled` 并发运行所有源。单个源超时或抛错，只会把该源标记为 `failed`，并沿用它上次的已发布数据（§3.6）。

### 3.2 数据源明细

> 节点 3 于 2026-10-18 实测。**重要**：开发机和 GitHub Actions 都在海外，阿里、Kimi、硅基流动、百度的国内站在海外无法连接（TCP 超时）。阿里改抓阿里云国际站的中文文档，只取其中的**「华北2（北京）」地域价**（国际站以美元标价，价格本身就是北京地域的国内价）；Kimi、硅基流动改抓国际站，价格为国际站美元价。国内站价格由 models.dev 补充（见下表）。如果需要人民币原价，见 §15 和 §14 #1。
>
> **2026-11-20 更新**：在 GitHub 托管运行器上实测，Kimi、百炼、千帆、混元、硅基流动的国内站定价页都已可以访问（推临时分支跑探测工作流，每个页面两次请求均成功）。已新增 5 个人民币原价抓取器：`aliyun-cn`（百炼）、`qianfan`（千帆）、`moonshot-cn`（Kimi）、`hunyuan`（混元 TokenHub）、`siliconflow-cn`（硅基流动）。

| Source ID                  | 平台                                                   | 方式   | 实际入口                                                                                                                                                                                     | 币种                        | 原始单位               | 模型数                     | 风险                                                                                                                        |
| -------------------------- | ------------------------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ---------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `litellm`                  | 各国际厂商官方                                         | api    | `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`                                                                                                | USD                         | per_token              | 258（+ 视频 30 / 图像 36） | 低；社区维护，可能滞后 1~3 天                                                                                               |
| `openrouter`               | OpenRouter                                             | api    | `https://openrouter.ai/api/v1/models`（公开，无需 Key）                                                                                                                                      | USD                         | per_token（字符串）    | 360（+ 视频 29）           | 低；分时段价取高峰时段，空闲价记在 notes                                                                                                  |
| `litellm-resellers`        | 多平台（Azure、Bedrock、Vertex、Together、Fireworks…） | api    | 同 LiteLLM 价格表，只收 `providers.yaml` 里配置过的转售平台                                                                                                                                  | USD                         | per_token              | 约 1,200                   | 中；模型名各平台写法不同，由 `sources/reseller-model.ts` 推断厂商并清洗；推断不出厂商的跳过                                 |
| `openrouter-endpoints`     | 多平台（推理服务商、云平台）                           | api    | 逐个模型请求 `https://openrouter.ai/api/v1/models/{id}/endpoints`；`openrouter.ai` 请求间隔 200ms                                                                                            | USD                         | per_token（字符串）    | 约 380                     | 中；约 400 次请求、耗时约 2 分钟；单个模型失败只跳过该模型                                                                  |
| `deepinfra`                | 多平台（DeepInfra）                                    | api    | `https://api.deepinfra.com/models/list`（公开）                                                                                                                                              | USD                         | 美分 / token           | 约 80                      | 低；一次请求。按 discount 折算实际价；取标准档，Flex 档只写进备注                                                           |
| `novita`                   | 多平台（Novita AI）                                    | api    | `https://api.novita.ai/v3/openai/models`（公开）                                                                                                                                             | USD                         | per_1m（十进制字符串） | 约 70                      | 低；一次请求。跳过分档计价的模型                                                                                            |
| `deepseek`                 | DeepSeek 官方                                          | html   | `https://api-docs.deepseek.com/zh-cn/quick_start/pricing/`                                                                                                                                   | CNY                         | per_1m                 | 2                          | 中；表格行列转置，标准价 = 高峰价，错峰价写入 notes                                                                         |
| `zhipu`                    | 智谱开放平台                                           | html   | `https://docs.bigmodel.cn/cn/guide/start/pricing`（Mintlify 静态页）                                                                                                                         | CNY                         | per_1m                 | 32                         | 中；按输出长度分档的只取第一档，其余写入 notes                                                                              |
| `moonshot`                 | 月之暗面 Kimi                                          | html   | 抓取 `https://platform.kimi.ai/docs/pricing/chat`（HTML 内嵌的已编译 MDX `DocTable`，只认 columns / rows 字段；找不到再试 `.md`），证据链接 `https://platform.moonshot.ai/docs/pricing/chat` | **USD（国际站）**           | per_1m                 | 6                          | 中；国内站海外不可达                                                                                                        |
| `moonshot-cn`              | 月之暗面 Kimi（国内站）`official-cn`                   | html   | `https://platform.kimi.com/docs/pricing/chat`（与 `moonshot` 共用解析；表头「输入 / 输出」，单位写在价格里，上下文取表格上方「X 系列模型均支持 N tokens 上下文窗口」）                       | CNY                         | per_1m                 | 6                          | 中；1h 缓存写入价写入 notes                                                                                                 |
| `aliyun`                   | 阿里云百炼                                             | html   | `https://www.alibabacloud.com/help/zh/model-studio/model-pricing`（国际站中文文档，只取「华北2（北京）」文本生成）                                                                           | **USD（北京地域价）**       | per_1m                 | 64                         | 中；限时折扣取基础价，写入 notes                                                                                            |
| `aliyun-cn`                | 阿里云百炼（国内站）`official-cn`                      | html   | `https://help.aliyun.com/zh/model-studio/model-pricing`（同一份文档的中国站版本，与 `aliyun` 共用解析）                                                                                      | CNY                         | per_1m                 | 68                         | 中；「仅供免费体验」的模型没有价格，静默跳过                                                                                |
| `volcengine`               | 火山方舟（豆包）                                       | api    | 定价页 `https://www.volcengine.com/pricing?product=ark_bd&tab=1` 背后的公开匿名接口（GetNavigationV2 → ListTemplate → GetTable）                                                             | CNY                         | per_1k                 | 8                          | 中；只收主力文本模型，32k/128k/256k 分档                                                                                    |
| `siliconflow`              | 硅基流动                                               | html   | `https://www.siliconflow.com/models`（国际站）                                                                                                                                               | **USD（国际站）**           | per_1m                 | 53                         | 中；页面只列出约 79 个模型，不是完整目录                                                                                    |
| `siliconflow-cn`           | 硅基流动（国内站）`siliconflow-cn`                     | html   | `https://www.siliconflow.cn/pricing`（div 网格，「对话模型」分类；价格格子按输入 / 输出 / 缓存三个一组）                                                                                     | CNY                         | per_1m                 | 21                         | 中；分时段取高峰组，闲时写入 notes；按输入长度分档生成阶梯价；跳过向量 / 重排序模型和 `Pro/` 加速版；命名与 models.dev 一致 |
| `minimax-cn`               | MiniMax（国内站）`official-cn`                         | html   | `https://platform.minimax.cn/docs/pricing/overview`（Mintlify；「语言模型」表）                                                                                                              | CNY                         | per_1m                 | 2                          | 中；「永久五折」记折后价、原价写入 notes；按输入长度分档；跳过「优先」标签页（1.5 倍）和视频 / 图片 / 语音表                |
| `stepfun-cn`               | 阶跃星辰（国内站）`official-cn`                        | html   | `https://platform.stepfun.com/docs/zh/guides/pricing/details`（Mintlify；第一张「文本与多模态模型」表）                                                                                      | CNY                         | per_1m                 | 5                          | 低；后面同表头的语音 Token 计费表不收                                                                                       |
| `qianfan`                  | 百度千帆（文心）`official-cn`                          | html   | `https://cloud.baidu.com/doc/qianfan/s/wmh4sv6ya`（「文本生成 / 深度思考 / 视觉理解」下的「按量后付费」表，只收 ERNIE 自家模型）                                                             | CNY                         | per_1m                 | 3                          | 中；峰谷价取高峰、活动价取原价，写入 notes；按输入长度分档生成阶梯价                                                        |
| `hunyuan`                  | 腾讯混元 TokenHub（国内站）`official-cn`               | html   | `https://cloud.tencent.com/document/product/1823/130055`（「语言模型」下第一张「按 Token 计费」表 = 广州地域，只收 hy / hunyuan 开头的自家模型）                                             | CNY                         | per_1m                 | 9                          | 中；页面约 8 秒；「限时折扣说明」写入对应模型 notes，价格记目录价；旧平台仍由 manual 维护                                   |
| `modelsdev-cn`             | 官方（国内站）`official-cn`                            | api    | `https://models.dev/api.json` 的 `moonshotai-cn` / `minimax-cn` / `stepfun`（MIT 社区数据库，github.com/anomalyco/models.dev）；**不收 `alibaba-cn`**，与 `aliyun` 的北京地域价重复          | USD（社区由人民币原价换算） | per_1m                 | 17                         | 中；社区维护，可能滞后；notes 注明「以官网为准」                                                                            |
| `modelsdev-siliconflow-cn` | 硅基流动（国内站）`siliconflow-cn`                     | api    | 同上，`siliconflow-cn`；厂商取模型 ID 前缀（如 `Qwen/Qwen3-8B`）                                                                                                                             | USD（同上）                 | per_1m                 | 33                         | 同上；两个源共用一次下载                                                                                                    |
| `manual`                   | 官方                                                   | manual | `config/manual/*.yaml`                                                                                                                                                                       | 任意                        | 任意                   | 0                          | 无；需人工维护                                                                                                              |

**来源优先级**（同一个"厂商官方直供"报价被多个源提供时）：

```
厂商官网抓取 > LiteLLM > manual

models.dev 的国内站数据使用独立平台 `official-cn` / `siliconflow-cn`，与国际站报价并列展示，不参与上面的优先级竞争。
`official-cn` 平台内部：国内站官网抓取（`aliyun-cn`、`qianfan`、`moonshot-cn`、`hunyuan`、`minimax-cn`、`stepfun-cn`，优先级 5）> 人工核对的 `manual-cn`（4）> models.dev 社区数据（3）。`siliconflow-cn` 平台：`siliconflow-cn` 抓取器（5）> `modelsdev-siliconflow-cn`（3）。混元 TokenHub 的调用参数 `hunyuan-role-latest` 经 `aliases.yaml` 归到已发布的 `hy-role-latest`。`manual-cn` 里同名的模型保留作兜底，抓取器稳定后再精简。2026-11-22 新增 `minimax-cn`、`stepfun-cn`：MiniMax、阶跃的国内价从 models.dev 美元换算改为官网人民币原价，models.dev 只补官网已下架的旧模型。

**元数据补全**（`steps/metadata.ts`）：阿里官网抓取器拿不到展示名和上下文长度，管线从 models.dev 的 `alibaba-cn` 只借用名称、上下文长度、最大输出（**不收价格**）；带日期的快照借用基础模型名称并附上日期（上下文不借）。只填空缺字段；models.dev 某天下载失败时沿用上一次已发布的值，避免字段来回变动。
厂商平台上转售的别家模型（如阿里国内站上的 DeepSeek、GLM、Kimi）由 `isForeignModel` 过滤。
```

- 国际厂商第一版只用 LiteLLM 提供"官方价"。OpenRouter 作为**独立平台报价**展示，同时用于交叉核对（§3.5 规则 V7）。
- 国内厂商的"官方价"用官网抓取；LiteLLM 里同名条目只做交叉核对。

**礼貌抓取约定**：

- User-Agent：`AIPriceBoardBot/1.0 (+<SITE_URL>/about)`
- 同一域名请求间隔 ≥ 1 秒，并发 = 1
- 每天只跑一次；遵守 robots.txt
- 只读公开定价页，不登录、不绕过任何验证

### 3.3 Normalize（归一化）

| 步骤        | 规则                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 单位        | 全部换算成**每百万 token（per 1M）**。`per_token × 1_000_000`，`per_1k × 1_000`。用 `decimal` 精度处理后保留 6 位有效数字，避免浮点误差                                |
| 币种        | 保存**原币种价格**（`input`/`output` 等字段 + `currency`）；`converted.usd` / `converted.cny` 在网站构建时按当日汇率计算（见 API 文档 §2.1），汇率记录在 `meta.fxRate` |
| 厂商 ID     | `vendorHint` 经 `config/providers.yaml` 的 `matchers` 映射成规范 vendor ID（`openai`、`anthropic`、`alibaba` ...）                                                     |
| 模型 ID     | 小写、空格→`-`、去掉日期后缀以外的多余符号；再查 `config/aliases.yaml` 合并别名。规范 slug = `<vendor>/<model>`，例如 `alibaba/qwen-plus`                              |
| Offering ID | `<platform>:<vendor>/<model>`，例如 `official:deepseek/deepseek-chat`、`openrouter:anthropic/claude-sonnet-4-5`                                                        |
| 免费模型    | `input = 0 && output = 0` 时标记 `isFree = true`（OpenRouter 的 `:free` 变体单独成 Offering）                                                                          |
| 阶梯价      | `tiers[]` 按 `minInputTokens` 升序；列表页展示第一档，详情页展示全部                                                                                                   |
| 缺失值      | 拿不到的字段用 `null`，**不能填 0**（0 代表免费）                                                                                                                      |

`aliases.yaml` 示例：

```yaml
# 规范 slug: [别名列表]
deepseek/deepseek-chat: [deepseek-v3, deepseek/deepseek-chat-v3]
alibaba/qwen-plus: [qwen-plus-latest, "通义千问-Plus"]
```

### 3.4 汇率（fx）

- 主源：`https://api.frankfurter.dev/v1/latest?from=USD&to=CNY`（欧洲央行数据，工作日更新）
- 备源：`https://open.er-api.com/v6/latest/USD`
- 两个都失败：使用 `data/fx.json` 里上一次的汇率，并记录 `W2001` 警告
- 超过 7 天没更新成功：使用环境变量 `FX_FALLBACK_RATE`，发出 `E2002` 告警
- 汇率只用于**展示换算**，变动检测只比较**原币种价格**，这样汇率波动不会被误报成"涨价"

### 3.5 Validate（校验与异常拦截）

每条 Offering 依次经过以下规则：

| 规则            | 条件                                                                             | 处理                                                                                                                                        |
| --------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 结构         | 不符合 Zod schema                                                                | 丢弃该条，记 `E3001`                                                                                                                        |
| V2 取值范围     | 价格 < 0，或 > 1000 USD/1M（视频/图像：> 50 USD/秒或张）                         | 丢弃该条，记 `E3002`                                                                                                                        |
| V3 单日突变     | 与上次已发布值相比变动 > `ANOMALY_THRESHOLD`（默认 80%），涨跌都算               | **网页抓取源**：进入**隔离区**，网站继续显示旧值，推送告警 `W3003`；接口源见 V3a                                                            |
| V3a 接口源复核  | 突变发生在**接口类源**（`kind: api`：OpenRouter、LiteLLM、models.dev、火山方舟） | 同一次运行里重新请求该源一次：数值一致 → 直接发布，变动日志标记"已确认"，记 `W3008`；不一致或复核失败 → 按 V3 进隔离区（`steps/verify.ts`） |
| V4 隔离自动放行 | 隔离中的新值**连续 2 次运行**都抓到同一个值                                      | 视为真实调价，放行发布，并在变动日志中标记"已确认"                                                                                          |
| V5 模型数骤降   | 某个源本次的模型数 < 上次的 50%                                                  | **整个源**视为失败，沿用旧数据，告警 `E3004`；视频/图像单独计数，只拒绝这条线                                                               |
| V6 下架防抖     | 某个模型本次没抓到                                                               | 连续 3 天都没有才判定下架；期间沿用旧值                                                                                                     |
| V7 交叉核对     | 同一模型的官方价与 OpenRouter 价相差 > 30%                                       | 不拦截，在 `status.json` 记录 `W3007`，方便人工抽查                                                                                         |
| V8 人工覆盖     | `config/overrides.yaml` 中有对应条目                                             | 按配置执行：`approve`（强制放行）/ `block`（屏蔽）/ `pin`（钉住某个价格）                                                                   |
| V9 异常低价     | OpenRouter 价的输入或输出价比同模型其它平台（≥ 2 个）的中位数低 3 倍以上         | 不拦截，记录 `W3009`；网站国内外价差（§3.17）跳过这类价格（判定函数 `lowOutlierFields`，`shared/units.ts`）                                 |

`overrides.yaml` 示例：

```yaml
- offering: "official:alibaba/qwen-max"
  action: approve # approve | block | pin
  until: 2026-11-01 # 过期后自动失效，避免永久生效
  reason: "官方 10/18 公告降价 60%，已人工确认"
```

### 3.6 失败兜底与新鲜度

```
源抓取成功  → 使用新数据，source.lastSuccessAt = now
源抓取失败  → 沿用上次已发布数据；该源下所有 Offering 的 stale = true
连续失败 ≥ STALE_ALERT_DAYS（默认 3）天 → 高优先级告警 E1005
连续失败 ≥ STALE_WARN_DAYS（默认 7）天  → 网站该厂商显示 "⚠ 数据可能已过期（X 天前）"
```

### 3.7 Diff（变动检测）

拿**校验后的新数据**和**上次已发布的 `latest.json`** 按 Offering ID 对比，生成 `ChangeEvent`：

| 事件类型         | 触发条件                                              |
| ---------------- | ----------------------------------------------------- |
| `price_down`     | 任一价格字段（input/output/cacheRead/cacheWrite）下降 |
| `price_up`       | 任一价格字段上涨                                      |
| `new_model`      | 新出现的 Offering                                     |
| `removed`        | 满足 V6 下架条件                                      |
| `restored`       | 已下架的模型重新出现                                  |
| `context_change` | 上下文长度变化（不推送，只记录）                      |

- 一个 Offering 同时有多个字段变化时，合并成一个事件，`fields[]` 列出全部字段
- 浮点比较容差：相对差值 < 0.01% 视为没变
- 事件追加到 `data/changes/<YYYY-MM>.json`；同时向 `data/history/<vendor>/<model>.json` 对应平台的序列追加一个变更点

### 3.8 Persist（落盘）

写入顺序（保证中途崩溃不会留下半截数据）：

1. 全部写入临时目录 `data/.tmp/`
2. 用 schema 校验一遍临时文件
3. 原子替换（`rename`）到 `data/`
4. workflow 中 `git add data && git commit`；**没有变化时不提交**（`git diff --quiet` 判断）

### 3.9 Notify（通知）

| 渠道                 | 开关                                      | 内容              |
| -------------------- | ----------------------------------------- | ----------------- |
| 飞书群机器人（默认） | `FEISHU_WEBHOOK_URL` 存在即启用           | 卡片消息          |
| Telegram             | `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` | Markdown 文本     |
| 邮件                 | `SMTP_HOST` 等存在即启用                  | HTML 邮件         |
| 公众号（只存草稿）   | `WECHAT_APPID` + `WECHAT_APPSECRET`       | 图文草稿（§3.24） |

**推送时机**：

| 级别     | 条件                                           | 是否推送                                          |
| -------- | ---------------------------------------------- | ------------------------------------------------- |
| 变动摘要 | 有 price_down / price_up / new_model / removed | 推送（每天最多 1 条汇总）                         |
| 告警     | 任何 E 级错误、隔离区新增条目                  | 推送                                              |
| 无事发生 | 全部成功且无变动                               | 不推送（`NOTIFY_ON_SUCCESS=true` 时发"一切正常"） |

消息模板（飞书卡片的文字部分）：

```
📊 AI API 价格日报 · 2026-10-19
✅ 成功 10/11 个源  ⚠️ 失败：volcengine（E1002 超时）
🔻 降价 3：DeepSeek V3 输出 ¥8→¥4（-50%）...
🔺 涨价 1：...
🆕 新模型 5：...
🚧 隔离待确认 1：qwen-max 输入 -60%（明天再次确认后自动发布）
🔗 <SITE_URL>/changes
```

通知失败只记录 `E5001`，**不影响**数据提交和网站部署。

### 3.10 网站页面

| 路由（中文 / 英文）        | 内容                                                                                                                                                                                                                                                                                | 交互组件                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `/` · `/en/`               | 价格总榜：「文本模型｜视频｜图像」三个标签同处切换（`?kind=`）；文本默认**按模型聚合**（每个模型一行：最低价、最低价平台、平台数，可展开各平台报价），可切到**按报价**（`?view=offers`）；先筛选报价再聚合（选了某平台就显示该平台价格）；报价数据按列打包嵌入页面（`lib/pack.ts`） | `PriceBoard` → `PriceTable`（`lib/aggregate.ts`）/ `MediaTable` |
| `/models/<vendor>/<model>` | 模型详情：各平台报价对比、阶梯价、价格走势图、变动记录                                                                                                                                                                                                                              | `PriceChart`、`OfferingCompare`                                 |
| `/calculator`              | 成本计算器                                                                                                                                                                                                                                                                          | `Calculator`                                                    |
| `/changes`                 | 变动日志（按日期分组，可按类型/厂商筛选）；下方是视频/图像的最近变动                                                                                                                                                                                                                | `ChangeLog`、`MediaChangeList`                                  |
| `/media`                   | 已并入首页价格榜，只保留跳转页（→ `/?kind=video`，noindex，不进 sitemap）                                                                                                                                                                                                           | —                                                               |
| `/about`                   | 数据来源说明、更新时间、免责声明、各源健康状态                                                                                                                                                                                                                                      | —                                                               |
| `/rss.xml` · `/en/rss.xml` | 变动 RSS（最近 100 条事件）                                                                                                                                                                                                                                                         | —                                                               |
| `/api/v1/*.json`           | 开放数据接口（见 API 文档）                                                                                                                                                                                                                                                         | —                                                               |

**价格总榜列**：厂商 · 模型 · 平台 · 输入价 · 输出价 · 缓存读价 · 上下文 · 7 日变化 · 更新时间
**筛选项**：厂商（多选）、模型（多选，可搜索，选项跟随已选厂商联动，URL 参数 `model=vendor/model,...`）、地区（国际/国内）、平台（官方/OpenRouter/硅基流动）、仅免费、上下文 ≥ N。下拉框点击外部或按 Esc 关闭
**默认排序**：按"混合价"升序，混合价 = `(3 × 输入 + 1 × 输出) / 4`（业界常用的 3:1 加权）
**偏好保存**：语言、币种、暗色模式、表格筛选写入 `localStorage`；筛选同时写入 URL 查询参数，方便分享

### 3.11 成本计算器

输入：

| 参数               | 默认值 | 说明                               |
| ------------------ | ------ | ---------------------------------- |
| 每次请求输入 token | 2,000  | 也可以切换成"每月总量"模式         |
| 每次请求输出 token | 500    |                                    |
| 每天请求次数       | 1,000  |                                    |
| 缓存命中率         | 0%     | 0~100%，只有支持缓存的模型才会生效 |
| 每月天数           | 30     |                                    |

公式（单位：原币种 → 再换算成所选币种）：

```
月输入量 M_in  = 输入 token × 次数/天 × 天数
月输出量 M_out = 输出 token × 次数/天 × 天数
缓存部分  M_c  = M_in × 命中率

月成本 = ( (M_in − M_c) × input
         + M_c × (cacheRead ?? input)
         + M_out × output ) / 1,000,000
```

- 有阶梯价时，按"每次请求输入 token"落在哪一档来选价格
- 结果按月成本升序列出前 20 个模型，可勾选只看某些厂商
- 计算全部在浏览器本地完成

### 3.12 国际化（i18n）

- 默认语言：中文，路由不加前缀；英文路由前缀 `/en/`
- 文案放在 `packages/site/src/i18n/{zh,en}.json`，键名格式：`page.section.key`
- 厂商名和模型名不翻译
- 币种默认：中文页 CNY，英文页 USD；用户手动切换后以用户选择为准
- 日期：中文页 `2026年10月19日`，英文页 `Oct 19, 2026`；时区统一按 `Asia/Shanghai` 显示
- 报价备注（`offering.notes`）由管线和人工数据源写成中文；英文页经 `lib/notes.ts` 的 `localizeNote()` 按规则翻译（OpenRouter 服务商报价、DeepInfra/Novita 官方接口、分时段价、缓存写入、限时折扣等），**翻译不了的中文备注在英文页不显示**。管线新增备注写法时，在 `lib/notes.ts` 加一条规则和测试（2026-12-16）

### 3.13 视频/图像生成模型（1.1）

**为什么单独一条线**：视频按「每秒生成时长」、图像按「每张」计费，和文本的「每百万 tokens」不能放在同一列比较，也不能进成本计算器。为了不影响 `latest.json` 的老用户（他们会把所有价格当成每百万 token），视频/图像写在 `data/media/` 下，结构与文本完全平行：

| 文件                                       | 内容                                                                 | schema                   |
| ------------------------------------------ | -------------------------------------------------------------------- | ------------------------ |
| `data/media/latest.json`                   | 全部视频/图像报价（含 removed）                                      | `MediaLatestFileSchema`  |
| `data/media/quarantine.json`               | 视频/图像隔离区                                                      | `QuarantineFileSchema`   |
| `data/media/history/<vendor>/<model>.json` | 变更点序列（`input` = 输入图价，`output` = 生成价，cache\* 为 null） | `HistoryFileSchema`      |
| `data/media/changes/<YYYY-MM>.json`        | 视频/图像变动事件                                                    | `ChangesMonthFileSchema` |

**数据来源（LiteLLM，2026-10-18 实测字段）**：

| mode               | 计价字段                                                                                                           | 档位                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `video_generation` | `output_cost_per_second`（默认档），个别用 `output_cost_per_video_per_second`；`input_cost_per_image` = 每张参考图 | `output_cost_per_second_<480p/720p/1080p/2k/4k…>`                                              |
| `image_generation` | `output_cost_per_image`；OpenAI/xAI 把单张生成价写在 `input_cost_per_image`                                        | `output_cost_per_image_<尺寸>`；OpenAI 的 `<quality>/<W>-x-<H>/<model>` 键合并成同一模型的档位 |

- 只收厂商直连（`MEDIA_PROVIDERS`）：openai、gemini、xai、minimax、dashscope（阿里，北京价）、volcengine（字节）、black_forest_labs、stability、recraft、runwayml。排除 fal_ai / azure / bedrock / vertex 等转售方；Runway 只收自研的 `gen*` / `aleph*`
- 只按 token 计价的图像模型：**gpt-image-2 / 2.5（Flare、Sunburst）/ 2.6（Flare、Sunburst）**（含带日期的快照）在 LiteLLM 里只有 `output_cost_per_image_token`，按 OpenAI 官方「图像生成」指南里计算器的公式换算成每张价（`sources/openai-image-tokens.ts`，2026-12-06 从 developers.openai.com 的 `GptImageTokenCalculator` 组件取得公式；官方定价页只给每百万 token 单价）：
  - 长边档数 `o` 按质量取：2.5/2.6 为 low 16、medium 24、high 48、xhigh 64、max 96；gpt-image-2 只有 low 16、medium 48、high 96
  - 短边档数 `l = o / 宽高比`，四舍五入、正好 x.5 时取偶数；`tokens = ceil(o × l × (2e6 + 宽 × 高) / 4e6)`；gpt-image-2.6 再乘质量系数（low 4.2、medium 3.3，其余 1）并向上取整
  - 每张价 = tokens × `output_cost_per_image_token`；档位 = 质量 × 指南推荐的三个尺寸（`1024x1024`、`1024x1536`、`1536x1024`），2.5/2.6 各 15 档、gpt-image-2 9 档；默认价同样取最低档
  - 核对：官方页面默认显示 gpt-image-2.6 low 1024×1024 = 824 tokens（$0.02472），与实现一致；2026-12-06 实测各型号最高档 $0.21/张
  - `notes` 注明「按官方计算器换算，不含文本和参考图输入 token」；`input` 为 null（参考图按 token 计费，不是按张）
  - 合并后已有按张价格（基础条目或 `<quality>/<W>-x-<H>/` 变体）的不换算；公式只覆盖计算器列出的三个系列，其他按 token 计价的型号（gpt-image-1-mini、chatgpt-image-latest、将来的 2.7 等）仍不收，新系列上线后需对照计算器补进 `QUALITY_BASE`
- qwencloud / qwen_ai_platform 与 dashscope 重复，不收
- 证据链接：条目自带的 `source`（官方定价页）在厂商白名单内时优先使用，否则用 providers.yaml 的 `pricingUrl`，再否则用 LiteLLM 的 raw URL
- 默认价 `output`：来源的默认档；只有质量/尺寸变体（没有默认档）时取最低档

**数据来源（OpenRouter，`/api/v1/videos/models`，公开无需 Key，2026-10-18 实测 30 个视频模型）**：由 `openrouter` 源一并抓取（`sources/openrouter-videos.ts`），平台为 `openrouter`，与文本报价一起返回，所以 `--only openrouter` 同时覆盖两者。`pricing_skus` 各家字段不统一，统一换算成**美元/秒**：

| SKU 模式                                                                                                          | 单位       | 去向                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cents_per_video_output_second[_<分辨率>]`、`cents_per_second_output[_<分辨率>]`                                  | 美分/秒    | 生成价；带分辨率的进 `tiers`（`720p`）                                                                                                                                                                                                                                                          |
| `[text_to_video_\|image_to_video_\|reference_]duration_seconds[_with_audio\|_without_audio][_<分辨率>]`           | 美元/秒    | 同上；前缀写进档位名：`文生`、`图生`、`参考`、`有声`、`无声`（如 `有声 4k`）                                                                                                                                                                                                                    |
| `cents_per_second_video_continuation_<分辨率>`                                                                    | 美分/秒    | 档位 `续写 <分辨率>`                                                                                                                                                                                                                                                                            |
| `cents_per_image_input`（美分）、`reference_input_images` / `reference_images`（美元）                            | 每张       | `input`（输入参考图价）                                                                                                                                                                                                                                                                         |
| `minimum_cents_per_generation`                                                                                    | 美分/次    | `notes`：「每次生成最低 X USD」                                                                                                                                                                                                                                                                 |
| `video_tokens[_<分辨率>][_without_audio]`（Seedance）                                                             | 美元/token | 按 BytePlus ModelArk 公式 tokens = 宽 × 高 × 帧率 × 秒数 / 1024，取 16:9 标准尺寸（480p = 854×480、720p = 1280×720、1080p = 1920×1080、4k = 3840×2160）和 24fps 换算成美元/秒；每个 `supported_resolutions` 一档，无声价不同时加 `无声 <分辨率>`；notes 注明换算前提；`*_with_video_input` 不收 |
| `cents_per_megapixel_second_*`（按百万像素·秒）、分辨率没有标准尺寸的 `video_tokens`（如 768p、2k）及其他未知字段 | —          | 无法换算成每秒，**跳过并记 W2003**（日志带模型 ID 和 SKU 列表）                                                                                                                                                                                                                                 |

- 默认价 `output`：不带前缀和分辨率的 SKU（`duration_seconds`、`cents_per_second_output`）；没有时取最便宜的一档。只有一档且等于默认价时不输出 `tiers`
- 全部 SKU 都无法识别的模型整条跳过（2026-10-18：只有 FLUX Video Upscale，按百万像素·秒计价）
- Seedance 换算的核对（2026-10-18）：OpenRouter 的 Seedance 2.0 换算后为 480p $0.0673、720p $0.151、1080p $0.374、4k $0.778/秒，LiteLLM 收录的火山方舟直连价为 $0.066、$0.142、$0.354、$0.722，高 2%~8%，量级吻合（2.0 Mini、2.5 同样高 2%~8%；2.0 Fast 的 OpenRouter 单价更低，换算后约低 20%，是真实差价）。2.0 系列的非 16:9 画幅像素数不同（如 720p 的 1680×720 多 31%、720×720 少 44%），实际价格按像素数增减；2.5 的各画幅像素数基本相同
- 只收能匹配 providers.yaml 的厂商；为此新增了「可灵（快手）」（`kwaivgi`）和 HeyGen
- 证据链接为 `https://openrouter.ai/<vendor>/<model>`；`supported_frame_images` 非空时 modalities 为 `["text", "image"]`
- 视频接口抓取失败时只记 warn、返回文本报价；视频/图像线随后由 V5 骤降检测拒绝本次 OpenRouter 媒体数据，沿用旧值
- 与厂商直连同名不同写法的模型用 `config/aliases.yaml` 对齐（`hailuo-3-max` → `minimax-h3-max`、`veo-3.1` → `veo-3.1-generate-001`、`seedance-2.0` → `doubao-seedance-2-0-260128` 等），这样 `/media/` 上同一 `modelSlug` 的官方价和 OpenRouter 价并列
- 展示名：视频/图像线用 `unifyDisplayNames`，同一 `modelSlug` 的所有报价统一成一个名称：带空格的友好名称（`H3 Max`、`Veo 3.1`）优先于 ID 写法（`MiniMax-H3-Max`、`veo-3.1-generate-001`），同等时官方 > OpenRouter。文本线仍用 `harmonizeDisplayNames`（只替换全小写的原始 ID）

**管线**：`media-normalize.ts` 借用文本的 `normalizeOne`（厂商匹配、别名、S8 白名单），价格不做单位换算；V2 上限 `MAX_MEDIA_PRICE_USD = 50`；V5 单独计数，骤降时只拒绝该源的视频/图像，文本照常更新。`media-lane.ts` 把视频/图像报价转成内部的 Offering 形状（cache\*、tiers、contextWindow 恒为 null，媒体字段放在 `kind` / `unit` / `mediaTiers`），直接复用 `reconcile`（V3/V4/V6/V8）、`diffOfferings`、`planHistoryUpdates` 和原子写入。某个源**第一次**产出视频/图像时只建立基线，不生成 `new_model`。人工覆盖（overrides.yaml）按 Offering ID 同样作用于视频/图像。

**统一搜索入口**：首页搜索框同时搜索视频/图像报价（`MediaMatches`，水合数据只带 `MediaSearchItem` 精简字段）。命中时在价格榜上方列出最多 6 条（视频在前，同类按价格升序），带每秒/每张价格，并链接到 `/media/?q=<关键字>`（图像加 `kind=image`）。视频/图像仍不进入文本价格榜和成本计算器。

**推送**：日报多一节「🎬 视频/图像变动」，价格带单位（`$0.0800/秒`、`$0.0400/张`）。

**首页与 RSS**：首页「今日变动」和总 RSS 把文本与视频/图像事件合并按时间排序（`homeEvents`，按对象区分来源，避免两条线 ID 相同时混淆）。视频/图像事件的价格按秒 / 按张显示，链接到价格榜对应标签并带上模型名（视频/图像没有详情页）；已下架的报价不在价格榜上，改为链接到变动日志（`mediaEventHref`）。

**网站**：`/media/`（英文 `/en/media/`），视频 / 图像两个标签页，列：模型 · 厂商 · 平台 · 每秒（或每张）· 分辨率（或质量/尺寸）分档 · 输入参考图 · 7 日变化 · 更新；默认按价格升序；搜索按空格拆词，每个词都要命中名称、模型 ID、厂商或平台；`?kind=` 和 `?q=` 与 URL 同步；币种切换与文本页共用；页面下方列出最近 90 天的视频/图像变动。接口：`/api/v1/media.json`、`/api/v1/media/changes.json`（API 文档 §2.9、§2.10）。

---

## 4. 数据模型（ER 图）

本项目不使用数据库，"表"即 JSON 文件中的实体。所有实体的 Zod schema 定义在 `packages/shared/src/schema.ts`，是唯一可信来源。

```mermaid
erDiagram
    VENDOR ||--o{ MODEL : "研发"
    PLATFORM ||--o{ OFFERING : "售卖"
    MODEL ||--o{ OFFERING : "被报价"
    OFFERING ||--o{ PRICE_POINT : "历史变更点"
    OFFERING ||--o{ CHANGE_EVENT : "产生"
    SOURCE ||--o{ OFFERING : "提供数据"
    RUN ||--o{ SOURCE_RESULT : "包含"
    SOURCE ||--o{ SOURCE_RESULT : "每次运行结果"
    FX_RATE }o--|| RUN : "当次使用"
    PLATFORM ||--o{ MEDIA_OFFERING : "售卖（1.1）"
    SOURCE ||--o{ MEDIA_OFFERING : "提供数据"

    VENDOR {
      string id PK "openai / alibaba ..."
      string nameZh
      string nameEn
      string region "intl | cn"
      string website
      string logo "相对路径"
    }
    PLATFORM {
      string id PK "official / openrouter / siliconflow"
      string nameZh
      string nameEn
      string website
    }
    MODEL {
      string slug PK "vendor/model"
      string vendorId FK
      string displayName
      int contextWindow "可空"
      int maxOutput "可空"
      string[] modalities "text,image..."
      date firstSeenAt
    }
    OFFERING {
      string id PK "platform:vendor/model"
      string modelSlug FK
      string platformId FK
      string sourceId FK
      string currency "USD | CNY"
      decimal input "每1M，可空"
      decimal output "每1M，可空"
      decimal cacheRead "可空"
      decimal cacheWrite "可空"
      json tiers "阶梯价，可空"
      bool isFree
      bool stale "源失败时沿用旧值"
      string status "active | missing | removed"
      int missingDays
      string sourceUrl
      string notes
      datetime fetchedAt
      datetime publishedAt
    }
    PRICE_POINT {
      string offeringId FK
      date effectiveDate
      decimal input
      decimal output
      decimal cacheRead
      decimal cacheWrite
    }
    CHANGE_EVENT {
      string id PK "日期-offeringId-序号"
      string offeringId FK
      string type "price_down | price_up | new_model | removed | restored | context_change"
      json fields "[{field, old, new, pct}]"
      bool confirmedFromQuarantine
      datetime detectedAt
    }
    SOURCE {
      string id PK
      string kind "api | html | browser | manual"
      datetime lastSuccessAt
      int consecutiveFailures
    }
    RUN {
      string id PK "GitHub run id"
      datetime startedAt
      datetime finishedAt
      string result "success | partial | failed"
    }
    SOURCE_RESULT {
      string runId FK
      string sourceId FK
      string status "ok | failed | rejected"
      int offeringCount
      int durationMs
      string errorCode "可空"
    }
    MEDIA_OFFERING {
      string id PK "platform:vendor/model（独立命名空间）"
      string kind "video | image"
      string unit "per_second | per_image"
      decimal input "每张输入参考图，可空"
      decimal output "每秒 / 每张生成价，可空"
      json tiers "[{label, output}] 分辨率或质量/尺寸档位"
      bool stale
      string status "active | missing | removed"
    }
    FX_RATE {
      date date PK
      decimal usdCny
      string provider "frankfurter | er-api | fallback"
    }
```

### 4.1 文件 ↔ 实体映射

| 文件                                                           | 内容                                            | 大小预估                | 索引/查找方式               |
| -------------------------------------------------------------- | ----------------------------------------------- | ----------------------- | --------------------------- |
| `config/providers.yaml`                                        | VENDOR + PLATFORM                               | < 10KB                  | 按 id                       |
| `data/latest.json`                                             | 全部当前 OFFERING（含 MODEL 字段冗余）          | ~300KB（gzip 后 ~40KB） | 数组 + 构建时生成 `Map<id>` |
| `data/history/<vendor>/<model>.json`                           | 该模型所有 Offering 的 PRICE_POINT 序列         | 每个 < 5KB              | 文件路径即索引              |
| `data/changes/<YYYY-MM>.json`                                  | 当月 CHANGE_EVENT                               | 每月 < 100KB            | 按月分片                    |
| `data/quarantine.json`                                         | 隔离中的候选值 + 首次出现时间                   | < 10KB                  | 按 offeringId               |
| `data/fx.json`                                                 | 最近 90 天 FX_RATE                              | < 10KB                  | 按日期                      |
| `data/status.json`                                             | 最近一次 RUN + SOURCE_RESULT + 各 SOURCE 健康度 | < 20KB                  | —                           |
| `data/media/latest.json`                                       | 全部视频/图像 MEDIA_OFFERING（1.1，§3.13）      | ~40KB                   | 数组                        |
| `data/media/{history,changes}/…`、`data/media/quarantine.json` | 与文本同结构，只含视频/图像                     | 同上                    | 同上                        |

### 4.2 约束

- `OFFERING.id` 全局唯一；`MODEL.slug` 全局唯一
- 价格字段：`null` 表示未知，`0` 表示免费，不允许负数
- `PRICE_POINT` 中同一 `offeringId` 的 `effectiveDate` 严格递增，相邻两点价格不同
- `CHANGE_EVENT` 只追加、不修改（审计用）。如果需要更正，追加一条 `type=correction` 的事件（P2）
- 所有时间使用 ISO 8601 UTC 存储，显示时转成 `Asia/Shanghai`

---

## 5. 核心业务流程

### 5.1 每日管线主流程

```mermaid
flowchart TD
    A[cron 触发 / 手动 workflow_dispatch] --> B[checkout + 安装依赖 + 缓存 Playwright]
    B --> C[读取上次已发布数据 latest.json / quarantine.json]
    C --> D[并发执行所有 Source<br/>Promise.allSettled]
    D --> E{每个源的结果}
    E -- 成功 --> F[Normalize]
    E -- 失败 --> G[标记 failed，沿用旧数据 stale=true]
    F --> H[Validate V1~V8]
    G --> H
    H --> I{突变?}
    I -- 是 --> J[进入隔离区，保留旧值]
    I -- 否 --> K[通过]
    J --> L[Diff：与 latest.json 对比]
    K --> L
    L --> M[Persist：写 tmp → 校验 → 原子替换]
    M --> N{data/ 有变化?}
    N -- 是 --> O[git commit + push]
    N -- 否 --> P[跳过提交]
    O --> Q[Astro build]
    P --> Q
    Q --> R[deploy-pages]
    M --> S[Notify：变动摘要 / 告警]
    R --> T[结束：写 job summary]
```

### 5.2 隔离区生命周期

```mermaid
stateDiagram-v2
    [*] --> 正常
    正常 --> 隔离中: 单日变动 > 80%
    隔离中 --> 正常: 下次抓到旧值（视为抓取误差，丢弃候选）
    正常 --> 已放行: 接口源同次复核一致（V3a）
    隔离中 --> 已放行: 连续 2 次抓到同一新值
    隔离中 --> 已放行: overrides.yaml approve
    隔离中 --> 已屏蔽: overrides.yaml block
    隔离中 --> 隔离中: 抓到另一个新值（重新计数）
    已放行 --> 正常: 发布 + 生成 ChangeEvent(confirmedFromQuarantine=true)
    已屏蔽 --> 正常: until 过期
```

### 5.3 模型下架流程

```mermaid
flowchart LR
    A[本次没抓到 Offering X] --> B{源本身成功?}
    B -- 否 --> C[stale=true，missingDays 不变]
    B -- 是 --> D[missingDays += 1，status=missing，继续显示旧价]
    D --> E{missingDays ≥ 3?}
    E -- 否 --> F[等待下次]
    E -- 是 --> G[status=removed，生成 removed 事件，<br/>列表默认隐藏，详情页保留历史]
    G --> H[再次抓到 → restored 事件]
```

### 5.4 访客使用流程

```mermaid
flowchart LR
    A[打开首页] --> B[看到今日变动 + 价格总榜]
    B --> C{目的}
    C -- 找最便宜 --> D[按混合价排序 / 筛选厂商]
    C -- 估成本 --> E[成本计算器 → 输入用量 → 排行]
    C -- 看趋势 --> F[点模型 → 详情页走势图]
    C -- 持续关注 --> G[订阅 RSS]
    D --> F
    E --> F
```

---

## 6. 时序图

### 6.1 每日运行全链路

```mermaid
sequenceDiagram
    autonumber
    participant Cron as GitHub Scheduler
    participant Job as Actions Job
    participant Pipe as pipeline
    participant Src as 各数据源
    participant FX as 汇率接口
    participant Repo as Git 仓库
    participant Site as Astro build
    participant Pages as GitHub Pages
    participant Bot as 飞书/Telegram

    Cron->>Job: UTC 23:17 触发 daily.yml
    Job->>Repo: checkout（含 data/）
    Job->>Pipe: pnpm pipeline run
    Pipe->>Repo: 读 latest.json / quarantine.json / overrides.yaml
    par 并发抓取
        Pipe->>Src: litellm / openrouter（JSON 接口）
        Pipe->>Src: deepseek / moonshot（HTML）
        Pipe->>Src: zhipu / aliyun / volcengine / qianfan / siliconflow（Playwright）
    and
        Pipe->>FX: frankfurter（失败则 er-api）
    end
    Src-->>Pipe: RawOffering[] 或错误
    FX-->>Pipe: usdCny
    Pipe->>Pipe: normalize → validate → diff
    Pipe->>Repo: 写 data/（原子替换）
    Pipe->>Bot: 变动摘要 / 告警（失败不阻塞）
    Pipe-->>Job: 退出码 0（部分失败也是 0，见 §9.3）
    Job->>Repo: git commit & push（有变化时）
    Job->>Site: pnpm --filter site build
    Site->>Repo: 读 data/ → 生成 HTML + JSON + RSS
    Job->>Pages: upload-pages-artifact + deploy-pages
    Pages-->>Job: 部署 URL
```

### 6.2 访客打开首页

```mermaid
sequenceDiagram
    participant U as 浏览器
    participant CDN as GitHub Pages CDN
    U->>CDN: GET /
    CDN-->>U: index.html（表格首屏已在构建时渲染好）
    U->>U: 读 localStorage（语言/币种/主题）
    U->>CDN: GET /_astro/PriceTable.[hash].js（按需加载）
    CDN-->>U: JS
    U->>U: 水合（hydrate）：启用排序/筛选/币种切换
```

---

## 7. 环境变量

本地开发写在 `.env`（已加入 `.gitignore`，参考 `.env.example`）；线上写在 GitHub 仓库 **Settings → Secrets and variables → Actions**。

| 变量                       | 必填 | 类型                   | 放在           | 默认值                 | 示例                                                | 用途                                                                                                                      |
| -------------------------- | ---- | ---------------------- | -------------- | ---------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `SITE_URL`                 | ✅   | URL                    | Variables      | —                      | `https://alice.github.io`                           | 网站根地址，用于 RSS、sitemap、通知中的链接                                                                               |
| `BASE_PATH`                | ✅   | 路径                   | Variables      | `/`                    | `/ai-api-price/`                                    | 部署在 `xxx.github.io/<仓库名>/` 时必须设置成仓库名                                                                       |
| `NOTIFY_CHANNELS`          | ❌   | 逗号列表               | Variables      | 自动（有配置的都启用） | `feishu,telegram`                                   | 指定启用哪些推送渠道                                                                                                      |
| `FEISHU_WEBHOOK_URL`       | ❌   | URL                    | **Secrets**    | —                      | `https://open.feishu.cn/open-apis/bot/v2/hook/xxxx` | 飞书群机器人 Webhook                                                                                                      |
| `FEISHU_WEBHOOK_SECRET`    | ❌   | 字符串                 | **Secrets**    | —                      | `aBcD...`                                           | 飞书"签名校验"密钥（建议开启）                                                                                            |
| `TELEGRAM_BOT_TOKEN`       | ❌   | 字符串                 | **Secrets**    | —                      | `123456:ABC-DEF...`                                 | Telegram Bot Token                                                                                                        |
| `TELEGRAM_CHAT_ID`         | ❌   | 字符串                 | **Secrets**    | —                      | `987654321`                                         | 接收消息的 chat id                                                                                                        |
| `SMTP_HOST`                | ❌   | 主机名                 | Secrets        | —                      | `smtp.qq.com`                                       | 邮件服务器                                                                                                                |
| `SMTP_PORT`                | ❌   | 数字                   | Secrets        | `465`                  | `465`                                               | —                                                                                                                         |
| `SMTP_USER`                | ❌   | 字符串                 | Secrets        | —                      | `bot@example.com`                                   | —                                                                                                                         |
| `SMTP_PASS`                | ❌   | 字符串                 | **Secrets**    | —                      | （授权码）                                          | 邮箱授权码，不是登录密码                                                                                                  |
| `NOTIFY_EMAIL_TO`          | ❌   | 邮箱                   | Secrets        | —                      | `me@example.com`                                    | 收件人                                                                                                                    |
| `WECHAT_APPID`             | ❌   | 字符串                 | Secrets        | —                      | `wx1234567890abcdef`                                | 公众号 AppID（设置与开发 → 基本配置）                                                                                     |
| `WECHAT_APPSECRET`         | ❌   | 字符串                 | **Secrets**    | —                      | （开发者密码）                                      | 公众号 AppSecret，和 AppID 同时填写才启用                                                                                 |
| `WECHAT_THUMB_MEDIA_ID`    | ❌   | 字符串                 | Variables      | —                      | `AbCdEf...`                                         | 固定封面永久素材 media_id（周报、专题，以及日报封面生成失败时用）；不填时每次上传网站分享图                               |
| `WECHAT_AUTHOR`            | ❌   | 字符串                 | Variables      | —                      | `AI序言`                                            | 草稿的作者署名                                                                                                            |
| `UMAMI_SSH_HOST`           | ❌   | 字符串                 | 只放本机 .env  | —                      | `learn-server`                                      | 本地后台的访问数据：`~/.ssh/config` 里能免密登录统计服务器的主机名（§8.7）                                                |
| `UMAMI_WEBSITE_ID`         | ❌   | UUID                   | 只放本机 .env  | —                      | `484dceba-…`                                        | Umami 里本站的网站 ID（和 `ANALYTICS_TOKEN` 相同）                                                                        |
| `UMAMI_DIR`                | ❌   | 绝对路径               | 只放本机 .env  | `/opt/umami`           | `/opt/umami`                                        | 服务器上 Umami 的 docker compose 目录                                                                                     |
| `NOTIFY_ON_SUCCESS`        | ❌   | bool                   | Variables      | `false`                | `true`                                              | 没有变动也推送"一切正常"                                                                                                  |
| `ANOMALY_THRESHOLD`        | ❌   | 0~1                    | Variables      | `0.8`                  | `0.8`                                               | V3 突变阈值                                                                                                               |
| `STALE_ALERT_DAYS`         | ❌   | 整数                   | Variables      | `3`                    | `3`                                                 | 连续失败几天后高优先级告警                                                                                                |
| `STALE_WARN_DAYS`          | ❌   | 整数                   | Variables      | `7`                    | `7`                                                 | 连续失败几天后网站显示过期提示                                                                                            |
| `FX_FALLBACK_RATE`         | ❌   | 数字                   | Variables      | `7.1`                  | `7.1`                                               | 汇率接口长期失败时的兜底汇率                                                                                              |
| `SOURCES_ENABLED`          | ❌   | 逗号列表               | Variables      | 全部                   | `litellm,openrouter,deepseek`                       | 只运行部分源（调试用）                                                                                                    |
| `DRY_RUN`                  | ❌   | bool                   | 本地           | `false`                | `true`                                              | 只抓取和打印，不写 data/、不推送                                                                                          |
| `LOG_LEVEL`                | ❌   | 枚举                   | 本地/Variables | `info`                 | `debug`                                             | `debug/info/warn/error`                                                                                                   |
| `ANALYTICS_PROVIDER`       | ❌   | `cloudflare` / `umami` | Variables      | 空（关闭）             | `cloudflare`                                        | 可选访问统计，不使用 Cookie；只在构建网站时读取                                                                           |
| `ANALYTICS_TOKEN`          | ❌   | 字符串                 | Variables      | —                      | `0123…cdef`                                         | Cloudflare beacon token（32 位十六进制）或 Umami 网站 ID（UUID）。公开值，不是密钥                                        |
| `GOOGLE_SITE_VERIFICATION` | ❌   | 字符串                 | Variables      | 空                     | `AbC-123_x`                                         | Google Search Console「HTML 标记」验证值，写进 `<meta name="google-site-verification">`。公开值，只接受字母数字、`_`、`-` |
| `BAIDU_SITE_VERIFICATION`  | ❌   | 字符串                 | Variables      | 空                     | `codeva-AbC123`                                     | 百度搜索资源平台「HTML 标签」验证值，写进 `<meta name="baidu-site-verification">`                                         |
| `BAIDU_PUSH_TOKEN`         | ❌   | 字符串                 | Secrets        | 空（不推送）           | —                                                   | 百度普通收录 API 令牌（搜索资源平台「普通收录 → API提交」）。只在 `baidu-push` 任务里使用，不写进日志                     |
| `BAIDU_PUSH_LIMIT`         | ❌   | 整数                   | Variables      | `10`                   | `50`                                                | 每天推送给百度的网址条数上限（1～2000），按百度后台显示的额度设置                                                         |
| `CANONICAL_URL`            | ❌   | URL                    | workflow env   | 空（用本站域名）       | `https://promptso.top`                              | 主站地址：canonical / hreflang / og:url 指向它。daily 只在 GitHub Pages 构建时设成 `vars.CN_SITE_URL`，必须 https         |
| `ANALYTICS_SCRIPT_URL`     | ❌   | URL                    | Variables      | Umami 官方云           | `https://stats.example.com/script.js`               | 仅 Umami 自建实例需要，必须 https                                                                                         |
| `TZ`                       | ❌   | 时区                   | workflow env   | `Asia/Shanghai`        | —                                                   | 日志和"今天"按北京时间算                                                                                                  |

启动时由 `packages/pipeline/src/config.ts` 用 Zod 校验：格式不对直接退出（`E0001`）；某个推送渠道配置不完整（例如只填了 Telegram Token 没填 Chat ID）给出 `W0002` 并禁用该渠道。

---

## 8. 第三方服务配置指南

### 8.1 GitHub 仓库与 Pages

1. 新建公开仓库（Pages 免费版要求公开，或者使用 Pro 账号）
2. **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**
3. **Settings → Actions → General → Workflow permissions** 选择 **Read and write permissions**（workflow 需要提交 data/）
4. 在 **Settings → Secrets and variables → Actions** 填入 §7 的变量
5. 第一次部署：**Actions → daily → Run workflow** 手动运行一次
6. 访问 `https://<用户名>.github.io/<仓库名>/`

> 以后要绑定自己的域名：Pages 设置里填 Custom domain，DNS 加 CNAME 指向 `<用户名>.github.io`，然后把 `SITE_URL` 改成新域名、`BASE_PATH` 改成 `/`。

### 8.2 workflow 关键配置（节选）

```yaml
on:
  schedule: [{ cron: "17 23 * * *" }] # UTC 23:17 = 北京 07:17；避开整点高峰（UTC 00:00 实测延迟约 3 小时）
  workflow_dispatch: {}
permissions:
  contents: write
  pages: write
  id-token: write
concurrency: { group: daily, cancel-in-progress: false }
```

- 第三方 action 全部**固定到 commit SHA**
- 缓存 `~/.cache/ms-playwright` 和 pnpm store
- 整个 job 设置 `timeout-minutes: 20`

### 8.3 飞书群机器人（默认推送渠道）

1. 飞书群 → 设置 → 群机器人 → 添加机器人 → **自定义机器人**
2. 复制 Webhook 地址 → 填入 `FEISHU_WEBHOOK_URL`
3. 安全设置勾选**签名校验** → 复制密钥 → 填入 `FEISHU_WEBHOOK_SECRET`
4. 本地测试：`pnpm pipeline notify:test`

### 8.4 Telegram（可选）

1. 和 @BotFather 对话 → `/newbot` → 得到 Token
2. 给你的 bot 发一条消息，然后访问 `https://api.telegram.org/bot<TOKEN>/getUpdates`，找到 `chat.id`
3. 填入 `TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHAT_ID`

### 8.5 邮件（可选）

以 QQ 邮箱为例：设置 → 账户 → 开启 SMTP 服务 → 生成**授权码**，填入 `SMTP_PASS`。

### 8.6 公众号（可选，只存草稿）

1. 公众号后台「设置与开发 → 接口权限」：确认「草稿箱」是「已获得」
2. 「设置与开发 → 基本配置」：复制 AppID 填入 `WECHAT_APPID`；生成 AppSecret 填入 `WECHAT_APPSECRET`（只显示一次，不要发到聊天或提交进仓库）
3. 同一页的 **IP 白名单**：填运行管线那台机器的公网 IP（本机可用 `curl -s ifconfig.me` 查看）。GitHub Actions 的 IP 不固定，正式每天运行放在腾讯云服务器上（§8.9）
4. 本地测试：`pnpm pipeline wechat:preview` 先看排版，再 `pnpm pipeline wechat:draft` 存一篇草稿；第一次会上传封面并在日志里打印 media_id，填入 `WECHAT_THUMB_MEDIA_ID`
5. 在手机「公众号助手」里打开草稿，确认无误后群发（未认证订阅号每天可群发 1 次）

### 8.7 本地后台的访问数据（可选）

`pnpm admin` 的「访问数据」板块读取自建 Umami（§3.27）：通过 SSH 登录统计服务器，在 Umami 的数据库容器里执行一条只读查询（`analytics.ts` 的 `UMAMI_QUERY`），和学习站周报是同一种做法。不需要 Umami 的账号密码，也没有新的密钥。在本机 `.env` 里填：

1. `UMAMI_SSH_HOST`：`~/.ssh/config` 里能用密钥免密登录统计服务器的主机名（本机是 `learn-server`）。用 `BatchMode=yes` 连接，需要输密码的话会直接失败，不会卡住
2. `UMAMI_WEBSITE_ID`：Umami 后台 → 网站「AI API 价格榜」→ 编辑，里面的网站 ID（和仓库变量 `ANALYTICS_TOKEN` 是同一个值）
3. `UMAMI_DIR`（可选）：服务器上 Umami 的 docker compose 目录，默认 `/opt/umami`
4. 重新打开 `pnpm admin`。连不上或查询出错时，页面会显示 ssh / psql 的第一行错误信息

「访问数据」里的「平台转化」按平台汇总推广入口的曝光、点击和点击率：站内脚本（`offer-events.ts`）在链接可见一半时记一次 `offer:view:<入口>:<平台key>`，点击时再记 `offer:click:<入口>:<平台key>`，同一页面同一入口只在首次记一次。入口包括首页、视频、图像、套餐、计算器、模型页、专题页等，按 `data-entry` 或路径判断。注册数和佣金是私有数据，不交给 Umami，也不提交进仓库：把同周期（默认最近 30 天，含今天，北京时间）的汇总写到 `.admin-local/conversions.json`（已在 `.gitignore` 中），后台会自动合并，没有文件或日期不一致时显示「—」：

```json
{
  "start": "2027-01-01",
  "end": "2027-01-30",
  "platforms": {
    "88api": { "registrations": 12, "commissionCny": 345.6 }
  }
}
```

`start` / `end` 填写汇总实际覆盖的日期；后台默认窗口每天向前滚动，只要汇总区间与当前 30 天窗口有重叠就会合并，并在表头注明汇总覆盖的区间（与访问数据不同区间时提示每点击收益仅供参考），完全不重叠或日期格式不对时忽略并显示「—」。`platforms` 的键是 `/go/` 跳转的平台 key（如 `p-88api`、`v-alibaba`）；`registrations`、`commissionCny` 都可省略。每点击收益 = 汇总佣金 ÷ 当前窗口点击，只做参考。

「MCP 使用情况」板块（`mcp-usage.ts`）用同一个 `UMAMI_SSH_HOST`，不需要另外配置：在服务器上汇总 `/var/log/nginx/access.log*`（登录用户要能读），只传回每天的请求数、不同 IP 的个数和版本，不传回 IP。只算成功读取 `/api/v1/latest.json` 的请求：标识是 `ai-api-price-mcp/<版本>` 的算「带标识」，标识是 `node` 的算「疑似旧版」（§3.35）。日志由 logrotate 保留约两周，看不到更早的数据。

说明：日期按北京时间，含今天；访问次数是 Umami 的 visit（同一访客 30 分钟内算一次）；来源排除本站域名，没有来源的算「直接访问」；GitHub Pages 镜像（路径带 `/ai-api-price/`）和国内站记在同一个网站下，所以热门页面里两种路径都会出现。2026-12-10 之前的数据在 Cloudflare Web Analytics，后台不再读取，原来的 `CF_API_TOKEN` 等三项可以从 `.env` 删掉，并在 Cloudflare 后台作废这个令牌。

### 8.8 外部数据源

LiteLLM、OpenRouter、汇率接口都**不需要注册或 API Key**。

### 8.9 腾讯云自托管运行器（公众号草稿、国内站）

公众号接口要求调用方 IP 在白名单里，GitHub 托管机器的 IP 不固定，所以 `daily.yml` 的 `wechat` 任务跑在腾讯云服务器上（`runs-on: [self-hosted, tencent]`）。国内站的构建发布（`deploy-cn`，§3.27）也在这台服务器上；发布后的百度推送（`baidu-push`，§3.29）回到 GitHub 托管机器上跑，令牌不进服务器。抓取、提交数据、部署 GitHub Pages 仍在 GitHub 托管机器上，服务器出问题只影响当天的草稿和国内站更新（国内站保留前一天的版本）。

**仓库是公开的，三条防护措施：**

| 措施                                  | 做法                                                                                                                                                                                                                                              | 状态                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 1. 自托管运行器只跑定时 / 手动任务    | `wechat` 只在 `daily.yml` 里（只有 `schedule`、`workflow_dispatch` 触发），`if` 再判断一次事件类型；公众号密钥只传给这个任务。`tests/workflows.test.ts` 检查：用自托管运行器的工作流不能有其它触发方式、`secrets.WECHAT_*` 只能出现在自托管任务里 | 已完成               |
| 2. 外部 PR 运行工作流前需要批准       | 仓库 Settings → Actions → General → Fork pull request workflows 选「Require approval for all external contributors」（API：`fork-pr-contributor-approval` = `all_external_contributors`）                                                         | 已于 2026-11-02 开启 |
| 3. 运行器用没有 sudo 权限的普通用户跑 | 见下面「当前部署」和重装步骤 1、6                                                                                                                                                                                                                 | 已于 2026-11-02 完成 |

另外，仓库 Actions 的默认令牌权限已于 2026-11-02 改为**只读**（Settings → Actions → General → Workflow permissions）。每个工作流都在文件里单独声明需要的权限（daily 写 contents / pages，ci、smoke 只读），新增工作流时也要写 `permissions:`，否则只有读权限。

**当前部署（2026-11-02 安装）**

| 项目       | 值                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 服务器     | 腾讯云轻量应用服务器 `82.156.6.167`，Ubuntu 24.04，2 核 3.6G。原来的 imagegen（灵感画室）网站已于 2026-11-21 下线删除，备份在本机 `~/Backups/` |
| 管理员登录 | `ssh root@82.156.6.167`（SSH 密钥）                                                                                                            |
| 运行器     | `tencent-1`，v2.338.2，标签 `self-hosted, Linux, X64, tencent`，目录 `/home/runner/actions-runner`                                             |
| 运行用户   | `runner`（uid 1004，只在 `runner`、`users` 组，没有 sudo）                                                                                     |
| 系统服务   | `actions.runner.mypicko-ai-api-price.tencent-1.service`，开机自启，`User=runner`                                                               |
| Node.js    | v24（NodeSource apt 源），pnpm 由任务里的 corepack 准备                                                                                        |

**网络限制**：这台服务器连不上 `github.com`（网页和 git 拉代码都超时），但 `api.github.com`、`codeload.github.com`、`objects.githubusercontent.com`、`*.actions.githubusercontent.com`、npm、微信接口都通。所以：

- `wechat`、`deploy-cn` 任务不用 `actions/checkout`、`setup-node`、`pnpm/action-setup`：代码从 `api.github.com/repos/<仓库>/tarball/main` 下载；Node.js 预装在服务器上；`corepack enable --install-directory "$RUNNER_TEMP/bin" pnpm` 把 pnpm 放进任务的 PATH。`tests/workflows.test.ts` 会拦住在这两个任务里用 action 或 `https://github.com`。
- 运行器安装包在服务器上直接下载极慢（10 分钟约 1MB），改为在本机下载后 `scp` 上传。

**重装步骤**（换服务器或重建时照做，以 root 登录）：

1. 建运行器专用用户（措施 3）。不要把 `runner` 加进 `sudo`、`docker` 组：

```bash
adduser --disabled-password --gecos "" runner
```

2. 装 Node.js 24：

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh && bash /tmp/nodesource_setup.sh
apt-get install -y nodejs git
node -v
```

3. 在**本机**下载运行器安装包并核对 sha256（版本号、asset id、sha256 用 `gh api repos/actions/runner/releases/latest` 查），再上传：

```bash
curl -fsSL -H "Accept: application/octet-stream" -o runner.tar.gz https://api.github.com/repos/actions/runner/releases/assets/<asset id>
shasum -a 256 runner.tar.gz
ssh root@82.156.6.167 'mkdir -p /home/runner/actions-runner && chown runner:runner /home/runner/actions-runner'
scp runner.tar.gz root@82.156.6.167:/home/runner/actions-runner/
```

4. 在服务器上解压、装依赖：

```bash
cd /home/runner/actions-runner
sha256sum runner.tar.gz
chown runner:runner runner.tar.gz && sudo -u runner tar -xzf runner.tar.gz && rm runner.tar.gz
./bin/installdependencies.sh
```

5. 注册。令牌在本机用 `gh` 获取，通过管道传过去，不落盘、不显示：

```bash
gh api -X POST repos/mypicko/ai-api-price/actions/runners/registration-token --jq .token | ssh root@82.156.6.167 'read -r TOKEN; cd /home/runner/actions-runner && sudo -u runner ./config.sh --url https://github.com/mypicko/ai-api-price --token "$TOKEN" --name tencent-1 --labels tencent --unattended --replace'
```

6. 装成开机服务，**指定以 runner 用户运行**：

```bash
cd /home/runner/actions-runner
./svc.sh install runner
./svc.sh start
./svc.sh status
```

仓库 Runners 页面（或 `gh api repos/mypicko/ai-api-price/actions/runners`）显示 `tencent-1` 为 online 即成功。

**卸载**：`cd /home/runner/actions-runner && ./svc.sh stop && ./svc.sh uninstall`，再用 `gh api -X POST repos/mypicko/ai-api-price/actions/runners/remove-token` 拿令牌执行 `sudo -u runner ./config.sh remove --token <令牌>`。

**公众号和 GitHub 配置**（启用公众号任务前完成）

1. 服务器公网 IP `82.156.6.167` 填进公众号后台「设置与开发 → 基本配置 → IP 白名单」：

```bash
curl -s ifconfig.me
```

2. 仓库 Settings → Secrets and variables → Actions：
   - Secrets：`WECHAT_APPID`、`WECHAT_APPSECRET`
   - Variables：`WECHAT_AUTHOR`（如 `AI序言`）、`WECHAT_THUMB_MEDIA_ID`（第一次运行后从日志里复制）、`WECHAT_ENABLED` = `true`
3. 手动触发一次 daily（可以取消勾选「是否推送飞书」），看 `wechat` 任务的日志：第一次会上传封面并打印 media_id，填进 `WECHAT_THUMB_MEDIA_ID`；当天没有变动时日志显示「没有值得发的变动，不生成草稿」，属于正常。

**停用**：把 `WECHAT_ENABLED` 改成 `false`（或删掉），`wechat` 任务就会跳过；服务器关机前先停用，否则任务会一直排队。

---

## 9. 错误码对照表

格式：`E` = 错误，`W` = 警告；第一位数字表示所属阶段。

| 码      | 阶段 | 含义                                               | 自动处理                                            | 人工处理建议                                              |
| ------- | ---- | -------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| `E0001` | 启动 | 环境变量格式错误                                   | 退出，workflow 失败                                 | 对照 §7 修正                                              |
| `W0002` | 启动 | 推送渠道配置不完整                                 | 禁用该渠道                                          | 补全配置                                                  |
| `E1001` | 抓取 | HTTP 非 2xx                                        | 重试 3 次（指数退避 1s/3s/9s），仍失败则该源 failed | 浏览器打开 URL 看看是否改版或被墙                         |
| `E1002` | 抓取 | 超时                                               | 同上                                                | 适当调大该源的 `timeoutMs`                                |
| `E1003` | 抓取 | 疑似被反爬拦截（403/验证码/挑战页）                | 该源 failed，**不重试**                             | 降低频率；改为 `manual` 兜底                              |
| `E1004` | 抓取 | Playwright 启动失败                                | 所有 browser 类源 failed                            | 检查 Playwright 缓存/版本                                 |
| `E1005` | 抓取 | 某源连续失败 ≥ `STALE_ALERT_DAYS` 天               | 高优先级告警                                        | **必须处理**：修复抓取器或改用 manual                     |
| `E2001` | 解析 | 找不到价格表/选择器失效                            | 该源 failed                                         | 更新选择器，更新 fixture，补测试                          |
| `E2002` | 汇率 | 连续 7 天汇率获取失败                              | 使用 `FX_FALLBACK_RATE`                             | 检查汇率接口                                              |
| `W2001` | 汇率 | 当日汇率失败，使用上次汇率                         | 自动                                                | 无需处理                                                  |
| `W2003` | 解析 | 单位/币种无法识别，跳过该条                        | 跳过                                                | 补充解析规则                                              |
| `W2004` | 手动 | `config/manual/*.yaml` 的 verifiedAt 超过 14 天    | 继续使用                                            | 去官网核对后更新 verifiedAt                               |
| `E3001` | 校验 | 结构不符合 schema                                  | 丢弃该条                                            | 检查解析逻辑                                              |
| `E3002` | 校验 | 价格超出合理范围                                   | 丢弃该条                                            | 检查单位换算                                              |
| `W3003` | 校验 | 单日突变，进入隔离区（网页源，或接口源复核不一致） | 隔离，2 次确认后放行                                | 去官网核实；确认是真的可以 `approve` 提前放行             |
| `E3004` | 校验 | 模型数骤降 > 50%                                   | 整个源沿用旧数据                                    | 大概率页面改版，修复抓取器                                |
| `E3005` | 校验 | sourceUrl 域名不在白名单（S8）                     | 丢弃该条                                            | 确认域名可信后加入 providers.yaml 的 allowedSourceDomains |
| `W3007` | 校验 | 官方价与 OpenRouter 价差 > 30%                     | 记录                                                | 抽查                                                      |
| `W3008` | 校验 | 接口源突变，同次复核一致，已直接发布               | 发布并标记"已确认"                                  | 无需处理；需要时抽查                                      |
| `W3009` | 校验 | OpenRouter 价比其它平台中位数低 3 倍以上（V9）     | 记录；网站价差榜跳过                                | 无需处理；多为小服务商的特殊定价                          |
| `E4001` | 落盘 | 写入/原子替换失败                                  | 退出，workflow 失败，旧数据不受影响                 | 查看日志                                                  |
| `E4002` | 构建 | Astro 构建失败                                     | 不部署，线上保持昨天的版本                          | 本地 `pnpm build` 复现                                    |
| `E5001` | 通知 | 推送失败                                           | 记录，不影响其他步骤                                | 检查 Webhook/Token                                        |

### 9.1 退出码约定

| 情况                       | 退出码 | workflow 状态                      |
| -------------------------- | ------ | ---------------------------------- |
| 全部成功                   | 0      | ✅                                 |
| 部分源失败（≥ 1 个源成功） | 0      | ✅（job summary 标黄，已推送告警） |
| 全部源失败                 | 1      | ❌（不提交，不部署）               |
| `E0001` / `E4001`          | 1      | ❌                                 |

---

## 10. 性能预期与基准

| 指标              | 目标                   | 测量方式                                      |
| ----------------- | ---------------------- | --------------------------------------------- |
| 管线总耗时        | < 5 分钟（P95）        | `status.json` 中的 `durationMs`               |
| 单个 API 源       | < 10 秒                | 同上                                          |
| 单个 browser 源   | < 60 秒                | 同上                                          |
| 网站构建          | < 90 秒                | Actions 日志                                  |
| 整个 workflow     | < 10 分钟              | Actions 日志                                  |
| 每月 Actions 用量 | < 400 分钟             | 公开仓库不计费；私有仓库免费额度 2000 分钟/月 |
| 首页 HTML         | < 150KB（gzip）        | Lighthouse                                    |
| 首页 JS           | < 100KB（gzip）        | 构建产物分析                                  |
| LCP               | < 1.5s（4G 网络）      | Lighthouse ≥ 90 分                            |
| 表格交互          | 500 行排序/筛选 < 50ms | 浏览器 Performance 面板                       |
| 仓库体积增长      | < 5MB/年               | `du -sh data/`                                |

> 国内访问 GitHub Pages 可能较慢甚至不稳定。如果后续发现国内访客体验差，P2 可以同时部署到 Cloudflare Pages（同一个构建产物，再加一个 deploy 步骤）。

---

## 11. 安全检查清单

| #   | 检查项               | 做法                                                                                          |
| --- | -------------------- | --------------------------------------------------------------------------------------------- |
| S1  | 仓库里没有任何密钥   | Webhook/Token 只存在 Secrets；`.env` 在 `.gitignore`；CI 加 secret 扫描（gitleaks）           |
| S2  | Secrets 不出现在日志 | 通知模块打印 URL 时脱敏；禁止 `console.log(process.env)`                                      |
| S3  | workflow 最小权限    | 只申请 `contents/pages/id-token` 三项                                                         |
| S4  | 供应链               | 第三方 action 固定 SHA；`pnpm install --frozen-lockfile`；Dependabot 每周更新                 |
| S5  | 抓取内容不可信       | 抓来的文本只作为**纯文本**渲染（Astro 默认转义），禁止 `set:html` / `dangerouslySetInnerHTML` |
| S6  | 抓取内容长度限制     | `notes` ≤ 200 字符，模型名 ≤ 100 字符，超出截断                                               |
| S7  | RSS/XML 注入         | 使用 XML 转义库生成，不手动拼接字符串                                                         |
| S8  | URL 白名单           | `sourceUrl` 只允许 `https:` 开头且域名在 `providers.yaml` 白名单内                            |
| S9  | 不跟随跳转到陌生域名 | HTTP 客户端只跟随同域名跳转                                                                   |
| S10 | 合规抓取             | 遵守 robots.txt；每天 1 次；带可识别的 UA；只抓公开页面                                       |
| S11 | 前端无敏感数据       | 静态站没有用户数据；`localStorage` 只存偏好设置                                               |
| S12 | 内容安全策略         | 通过 `<meta http-equiv="Content-Security-Policy">` 限制脚本来源为 self（统计服务域名按 `ANALYTICS_*` 自动加入）；国内站 nginx 另有一份响应头 CSP，换统计服务时要同步改（§3.27） |
| S13 | 免责声明             | 每页页脚注明"价格仅供参考，以各厂商官网为准"                                                  |

---

## 12. 测试策略

| 层           | 工具                          | 覆盖内容                                                                                         | 要求                                          |
| ------------ | ----------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| 单元         | Vitest                        | 单位换算、slug 规范化、别名合并、diff 算法、校验规则 V1~V8、隔离区状态机、计算器公式、价格格式化 | 覆盖率 ≥ 90%                                  |
| 抓取器       | Vitest + fixture              | 每个 Source 用 `tests/fixtures/<source>/<日期>.html                                              | json` 离线解析，断言模型数和抽样价格          | 每个源 ≥ 3 个断言 |
| 集成         | Vitest                        | 用 fixture 跑完整管线（fetch 用 mock）→ 检查 data/ 输出和 ChangeEvent                            | 覆盖主流程 + 源失败 + 突变 + 下架             |
| 冒烟（线上） | `pnpm pipeline run --dry-run` | 真实请求所有源，只打印结果                                                                       | 每周一 CI 跑一次（`smoke.yml`），失败时发告警 |
| E2E          | Playwright Test               | 首页加载、排序、筛选、币种切换、语言切换、计算器、详情页图表、暗色模式、移动端布局               | 关键流程全部覆盖                              |
| 构建产物     | 脚本                          | 所有 `/api/v1/*.json` 都能通过 schema 校验；RSS 是合法 XML；没有死链                             | CI 必过                                       |

**Fixture 更新流程**：抓取器修复后，执行 `pnpm pipeline snapshot <source>` 保存新快照 → 更新断言 → 提交。旧快照保留，用来防止回归。

---

## 13. 开发节点记录

| 节点 | 名称                                                     | 负责                    | 依赖 | 状态      |
| ---- | -------------------------------------------------------- | ----------------------- | ---- | --------- |
| 1    | 项目脚手架 + shared schema + 配置文件                    | 主控                    | —    | ⏳ 待开始 |
| 2    | 聚合源：litellm / openrouter / fx                        | 后端 Agent A            | 1    | ⏳        |
| 3    | 国内官网抓取器 ×7（含硅基流动）+ fixture 测试            | 后端 Agent B            | 1    | ⏳        |
| 4    | 网站框架：布局、主题、i18n、设计令牌                     | 前端 Agent              | 1    | ⏳        |
| 5    | 管线步骤：normalize / validate / diff / persist / notify | 后端 Agent A            | 2    | ⏳        |
| 6    | 页面：价格总榜、详情页、计算器、变动日志、RSS、JSON 接口 | 前端 Agent              | 4、5 | ⏳        |
| 7    | GitHub Actions：daily / ci / smoke + Pages 部署          | 主控                    | 5、6 | ⏳        |
| 8    | 联调测试 + 文档同步 + 部署教程 + 使用手册                | 测试 Agent + 文档 Agent | 7    | ⏳        |

并行关系：

```
节点1 ──┬── 节点2 ── 节点5 ──┐
        ├── 节点3 ───────────┤（3 完成后接入 5 的注册表）
        └── 节点4 ───────────┴── 节点6 ── 节点7 ── 节点8
```

> 每个节点完成后，在下方追加记录（完成内容、文件清单、测试结果、遇到的问题）。

<!-- 节点记录从这里开始追加 -->

### 节点记录（2026-10-18）

| 节点           | 负责   | 状态                     | 交付                                                                                                              | 测试                                            |
| -------------- | ------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1 脚手架与契约 | 主控   | ✅                       | pnpm workspace；`shared`（schema、单位、slug、格式化）；pipeline core（错误码、日志、HTTP、Playwright）；厂商配置 | shared 单元测试                                 |
| 2 聚合源       | 后端 A | ✅                       | litellm、openrouter、fx（frankfurter → er-api → 上次 → 兜底）、manual                                             | fixture 离线测试                                |
| 3 国内抓取器   | 后端 B | ✅（千帆除外）           | 6 个源 + `parse-price.ts`（价格文本解析、带 rowspan/colspan 的表格读取）                                          | 74 个 fixture 测试                              |
| 4 网站框架     | 前端 C | ✅                       | Astro 7、Tailwind 4 令牌、亮/暗主题、中英双语、偏好 store                                                         | —                                               |
| 5 管线步骤     | 后端 A | ✅                       | normalize、V1–V8、隔离区状态机、reconcile、diff、history、persist、飞书/Telegram/邮件、CLI                        | 集成测试覆盖源失败、突变、下架、--only、dry-run |
| 6 页面         | 前端 C | ✅                       | 总榜、详情、计算器、变动日志、关于、8 类 JSON 接口、RSS、sitemap、404、CSP                                        | 96 个单元测试 + 25 个 E2E                       |
| 7 CI/CD        | 主控   | ✅（未在 GitHub 上实跑） | daily / ci / smoke workflow，action 固定 SHA，手动输入防注入                                                      | —                                               |
| 8 联调         | 主控   | ✅                       | 全量真实运行 9 个源全部成功，779 条报价，3.7s；构建 1,197 页约 1s                                                 | 全仓 368 个测试，覆盖率行 98.9% / 分支 90.5%    |

主控在集成阶段的修正：

- 模型 ID 统一版本号写法：新增 `normalizeModelId`，`4-5` 和 `4.5` 合并成 `4.5`
- 过滤厂商平台转售的别家模型，例如 Mistral 上的 GLM（`isForeignModel`）
- 统一展示名（`steps/display-names.ts`）：原始 ID 借用官方或 OpenRouter 的友好名称
- 数据源首次成功运行时只建立基线，不生成 `new_model` 事件，避免第一次跑就刷屏
- 网站默认排序中，免费模型排在付费模型之后
- 新增错误码 `W2004`、`E3005`；shared 新增 `./format`、`./units` 子路径导出（前端不再打包 zod）

实测指标：首页 HTML gzip 50KB，首页 JS gzip 84.5KB，管线 3.7s，构建 1.07s。

### 节点记录（2026-10-18 · 视频/图像 1.1）

起因：用户问为什么没有 MiniMax H3。它是视频模型（LiteLLM `mode = video_generation`），第一版只收按 token 计价的文本模型。

| 项     | 内容                                                                                                                                                                                                                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| schema | `SCHEMA_VERSION` 1.0.0 → 1.1.0，只做加法：`MediaKind` / `MediaUnit` / `MediaTier` / `RawMediaOffering` / `MediaOffering` / `MediaLatestFile`；`SourceResult.mediaOfferingCount`（可选）                                           |
| 管线   | `sources/litellm-media.ts`、`steps/media-normalize.ts`、`steps/media-lane.ts`；`fetch-sources` 按 `media` 字段分流；日报新增视频/图像一节；`validate` / `quarantine:list` 支持 `data/media/`                                      |
| 配置   | providers.yaml 新增 black-forest-labs、stability、recraft、runway 四个厂商                                                                                                                                                        |
| 网站   | `/media/`、`/en/media/`、`MediaTable`、导航「视频/图像」、`/api/v1/media.json`、`/api/v1/media/changes.json`、providers.json 的 `mediaModelCount`、sitemap                                                                        |
| 实测   | `pnpm pipeline run --only litellm --dry-run`：文本 258 条不变，视频 30 / 图像 36，没有新增警告；MiniMax-H3 $0.08/秒（768p $0.08、2k $0.13，输入图 $0.04/张），MiniMax-H3-Max $0.08/秒（480p $0.05、768p $0.08，输入图 $0.074/张） |
| 测试   | 全仓 418 个单元/集成测试，覆盖率行 99% / 分支 90%；E2E 31 个（新增视频/图像页 2 个、接口 3 个）                                                                                                                                   |

第一次在 main 上运行时会创建 `data/media/`，所有视频/图像报价只建立基线，不推送 `new_model`。

---

## 14. 问题汇总

| #   | 发现于 | 问题                                                                                                                                                       | 解决方案                                                                                                                                                                                                                                      | 状态                                                                                            |
| --- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | 节点 3 | 阿里、Kimi、硅基流动的国内站在海外不可达；阿里改抓国际站文档中的北京地域价（USD 标价），Kimi、硅基流动为国际站价                                           | 2026-10-18 接入 models.dev：Kimi、MiniMax、阶跃、硅基流动的国内站报价以「官方（国内站）」「硅基流动（国内站）」平台补充展示（社区换算的美元价）；阿里的北京地域价已由 aliyun 抓取，不重复收录。如需人民币原价，仍需国内网络运行或 manual 维护 | 已解决（2026-11-20 国内站已可直连，由 aliyun-cn / moonshot-cn / siliconflow-cn 抓取人民币原价） |
| 2   | 节点 3 | 百度千帆没有任何海外可访问的定价页                                                                                                                         | 2026-10-19 在国内网络下人工核对，写入 `config/manual/qianfan-cn.yaml`（`manual-cn` 源，平台「官方（国内站）」）；同时补充了混元、百炼国内站、Kimi 国内站的人民币原价。每 14 天需复核一次（W2004）                                             | 已解决（2026-11-20 起由 qianfan 抓取器自动抓取，manual 作兜底）                                 |
| 3   | 节点 5 | 官方价和 OpenRouter 价普遍差 30% 以上（W3007 共 27 条），抽查确认是真实差价，不是换算错误                                                                  | W3007 只做提示，不拦截                                                                                                                                                                                                                        | 已确认                                                                                          |
| 4   | 节点 6 | 第一次运行把全部模型标成 new_model，刷屏                                                                                                                   | 首次成功运行的源只建立基线                                                                                                                                                                                                                    | 已解决                                                                                          |
| 5   | 节点 6 | `astro preview` 检测到 AI Agent 时会转入后台运行                                                                                                           | Playwright 配置和 `.claude/launch.json` 都加了 `--ignore-lock`                                                                                                                                                                                | 已解决                                                                                          |
| 6   | 节点 3 | 智谱 GLM-4.7 等按输出长度分档的价格，tiers 无法表达                                                                                                        | 写入 notes                                                                                                                                                                                                                                    | 已知限制                                                                                        |
| 7   | 1.1    | MiniMax H3 等视频/图像模型缺失（第一版只收 token 计价）                                                                                                    | 新增视频/图像线（§3.13），数据写在 `data/media/`                                                                                                                                                                                              | 已解决                                                                                          |
| 8   | 1.1    | OpenRouter 的视频报价在单独的 `/api/v1/videos/models` 接口，`pricing_skus` 各家字段不统一（`cents_per_video_output_second_720p`、`duration_seconds_2k` …） | 已接入（§3.13）：按 SKU 模式换算成美元/秒，分辨率和前缀写进档位；Seedance 的 video_tokens 按 16:9、24fps 换算成每秒；按百万像素·秒计价的跳过并记 W2003                                                                                        | 已解决                                                                                          |
| 9   | 1.1    | `/changes/` 的 E2E 在并行运行时偶发失败：`ChangeLog` 是 `client:idle`，水合前的 `selectOption` 不生效                                                      | 测试先等待所有 `astro-island[ssr]` 水合完成                                                                                                                                                                                                   | 已解决                                                                                          |

---

## 15. 风险与应对

| 风险                                        | 概率 | 影响 | 应对                                                                                  |
| ------------------------------------------- | ---- | ---- | ------------------------------------------------------------------------------------- |
| 国内官网改版导致抓取失败                    | 高   | 中   | 抓取器隔离 + 沿用旧数据 + V5 骤降检测 + 告警 + manual 兜底                            |
| 官网有反爬（验证码/WAF）                    | 中   | 中   | 不对抗；改为 manual 配置，人工每周核对                                                |
| GitHub Actions 境外 IP 无法访问某些国内页面 | 中   | 中   | 节点 3 实测；不行就改为 manual 兜底，或在 P2 增加"本地/国内机器运行 + 推送数据"的模式 |
| LiteLLM 价格更新滞后                        | 中   | 低   | 页面显示数据来源；P2 增加国际厂商官网交叉核对                                         |
| 阶梯价/错峰价/限时折扣难以表达              | 高   | 低   | `tiers` + `notes` 字段；列表页展示标准价，详情页展示全部                              |
| GitHub cron 延迟或跳过                      | 低   | 低   | 页面显示"最后更新时间"；可以手动触发                                                  |
| 仓库 60 天无活动导致定时任务被自动停用      | 低   | 高   | 每天的数据提交就是活动；另外 smoke.yml 失败时会告警                                   |
| 国内访问 GitHub Pages 慢                    | 中   | 中   | P2 同时部署 Cloudflare Pages                                                          |
| 模型同名不同物（版本、日期后缀）            | 中   | 中   | `aliases.yaml` 人工维护；新模型在变动日志中标记，方便人工检查                         |

### 3.14 第三方转售价（1.2）

- **平台**：`config/providers.yaml` 的 `platforms[]` 新增 `category`（official / aggregator / cloud / inference）、`pricingUrl`、`matchers`（LiteLLM 的 `litellm_provider` 或 OpenRouter 的 `provider_name`，末尾 `*` 表示前缀匹配）。只收配置过的平台，**不收国内中转站**；厂商自营端点（DeepSeek、Moonshot AI 等在 OpenRouter 上的端点）就是官方价，不当作转售。
- **多平台数据源**：`Source.platform = "*"`，每条原始报价自带 `platform`；normalize 按报价的平台生成 Offering ID 并做 S8 域名校验。
- **优先级**：同一平台同一模型，平台官方接口（`deepinfra`、`novita`，第一手）> `openrouter-endpoints`（实时）> `litellm-resellers`（社区价格表）。
- **模型合并**：转售平台的模型名先由 `reseller-model.ts` 清洗（Bedrock 的区域前缀和 `-v1:0`、Vertex 的 `@日期` 和 `-maas`、Llama 写法统一），再走 `normalizeModelId`，这样同一个模型在各平台能聚合到一行。日期快照（如 `-20250929`）和量化标记（如 `-fp8`）保留，不与基础版本合并。
- **网站**：价格榜默认按模型聚合；平台筛选下拉框按平台类型分组；详情页的平台对比按价格升序，走势图最多 6 条线（官方优先，其余取最便宜的）。

### 3.15 编程套餐（Coding Plan，1.3）

- **数据**：`config/plans/<provider>.yaml`，结构见 `PlanFileSchema`（月费、按年付月均价、额度类型与说明、含美元额度、计价模型、来源、核对日期）。人工核对，不经过管线；网站构建时读取（`PLANS_DIR` 可覆盖目录），并输出 `/api/v1/plans.json`。
- **额度类型**：`credits`（含美元额度，如 GitHub Copilot、Claude Max 的 API 额度）/ `points`（有公开数字的积分或次数，如智谱 5 小时 / 每周积分）/ `relative`（「Pro 的 N 倍」）/ `unpublished`（官方未公开，如实标注，不估算）。
- **可比方式：回本次数**。各家额度口径无法统一换算成每百万 tokens 单价，所以按固定的编程 Agent 典型单次请求用量（输入 30,000 / 输出 1,500 tokens、缓存命中 80%，`DEFAULT_ASSUMPTIONS`；页面上不提供调整，旧链接里的 `in` / `out` / `cache` 参数会被清掉），用计价模型的官方价算出按量付费一次的费用；月费 ÷ 单次费用 = 每月用到多少次套餐开始划算（前提是额度够用）。含美元额度的另显示「额度价值」= 额度 ÷ 月费。
- **页面**：价格榜第 4 个标签「编程套餐」（`?kind=plans`），`PlansTable` + `lib/plans.ts`。
- **筛选与排序**：关键字（提供方 / 套餐 / 工具 / 计价模型）、地区（国际 / 国内）、只看公开额度（credits / points）；按月费、回本次数（随单次用量变化）、额度价值排序。URL 参数 `q` / `region` / `quota=published` / `psort`。
- **覆盖**（2026-10-20 核对，9 家 27 档）：国际 Claude、ChatGPT / Codex、GitHub Copilot、Cursor、Kimi Code（国际站）；国内智谱 GLM Coding Plan、火山方舟 Coding Plan、MiniMax M Plan、阿里云百炼 Coding Plan（Lite 已停售，只收 Pro）。国内套餐的价格页需国内网络核对。
- **计价平台**：国内套餐（provider.region = cn）的计价模型优先取「官方（国内站）」人民币价，国际套餐优先取「官方」价。
- **价格口径**：记录刊例价 / 原价；首月特惠、限时折扣、季付折扣写进 notes。
- **过期提醒**：套餐 `verifiedAt` 超过 14 天记 W2005（与 manual 价格的 W2004 相同）。

### 3.16 纠错与提交报价（1.4）

- **表单**：`.github/ISSUE_TEMPLATE/price-correction.yml`（价格纠错，标签 `price-correction`）、`submit-price.yml`（提交报价，标签 `price-submission`）。不需要后端，提交即 GitHub Issue。
- **入口**：模型详情页平台对比表每行「纠错」、编程套餐表每行「纠错」、页脚「提交报价」「反馈问题」。纠错链接用 URL 参数预填表单字段（`item` / `platform` / `current` / `evidence` / `page`，与表单字段 id 一致），见 `lib/feedback.ts`。
- **仓库地址**：构建时取 `GITHUB_REPOSITORY`（GitHub Actions 自带），取不到用默认 `mypicko/ai-api-price`；fork 后链接自动指向自己的仓库。
- **处理流程**：维护者打开官方页面核对 → 改对应的 `config/manual/*.yaml`、`config/plans/*.yaml` 或抓取器 → 提交后由下一次 daily 发布 → 在 Issue 里回复并关闭。只收有公开官方定价页的价格，不收国内中转站。

### 3.17 国内外价差（1.4）

- **同版本**（`lib/same-version.ts`）：官方模型名可能不带版本号、版本只写在展示名里（DeepSeek 官方 `deepseek-v4-pro` 是 0813，OpenRouter 的 `deepseek-v4-pro` 是 0423）。展示名里的日期版本不在模型 ID 里时，用展示名对应的型号去找 OpenRouter 价；没有同版本、或无法确认是同版本时不比较。
- **分时段计价**：两边都取高峰时段价。OpenRouter 顶层价格是抓取那一刻的价格，会随抓取时间跳变，所以从 `pricing.overrides` 取最贵时段（`sources/openrouter-time-pricing.ts`）。
- **口径**：同一模型的国内官方价（优先「官方（国内站）」，否则国内厂商的人民币官方价）vs OpenRouter 价，按混合价（3:1，换算成美元）比较；价差 = (国内 − OpenRouter) / OpenRouter。`lib/gap.ts`。
- **展示**：首页「今日变动」下方的「国内外价差」榜单（价差绝对值最大的 6 个）；模型详情页平台对比表上方的一句话说明。方向如实标出（国内便宜 ▼ 绿 / 国内贵 ▲ 红），构建时渲染，不增加前端 JS。两边价格都按当前选择的币种显示（`GapPrices.astro`，USD/CNY 各渲染一份，换算价加 ≈）。
- **注意**：OpenRouter 的模型价是它最便宜那家服务商的报价。2026-10 发现 Wafer、Relace 等小服务商的输入价几乎等于缓存价（GLM-5.3 输入 $0.07，主流服务商 $1.40），导致价差榜前几名失真；现在输入或输出价比同模型其它平台中位数低 3 倍以上时不参与价差（V9），页面上已注明。

### 3.18 单个模型的 RSS（1.4）

- 每个模型一个订阅源：`/models/<vendor>/<model>/rss.xml`（英文 `/en/models/…/rss.xml`），只含该模型的价格变动，频道标题「<模型名> 价格变动 · AI API 价格榜」。`lib/endpoints.ts` 的 `modelRssXml`。
- 模型详情页头部加「订阅这个模型的价格变动（RSS）」，`<head>` 同时声明全站和该模型两个订阅源，RSS 阅读器可自动发现。

### 3.19 首页数据延迟加载（1.4）

- **问题**：首页把 2200 多条报价全部内嵌进 HTML（岛组件 props），原始体积 1.2MB。
- **做法**（`lib/board-data.ts`、`lib/board-client.ts`）：
  - 全量数据单独生成 `/data/board.json`（英文 `/en/data/board.json`，含按列打包的文本报价、视频/图像报价、编程套餐），不缩进。
  - 首页只内嵌默认视图（按模型聚合、混合价升序）前 100 个模型的全部报价，以 JSON 字符串传给岛组件（直接传对象时 Astro 会给每个值加类型标记，体积翻倍）。
  - 浏览器空闲时（`requestIdleCallback`，Safari 退回 `setTimeout`）取全量数据替换；链接带查询参数或切到视频/图像/套餐标签时立即取。加载期间结果数后面显示「正在加载其余模型…」，失败时提示刷新。
  - 筛选下拉框的选项只在展开时渲染；价格榜行内重复的类名合成 `pt-*` 工具类（`global.css`）。
- **效果**：首页原始 HTML 1.2MB → 约 290KB（gzip 约 28KB），`board.json` 约 550KB（gzip 约 80KB）。

### 3.20 收藏与并排对比（1.4）

- **存储**：收藏、对比列表都是 modelSlug 数组，存在浏览器 localStorage（`aipb.favorites` 上限 200、`aipb.compare` 上限 4），读取时校验格式、去重，损坏数据丢弃（`lib/compare.ts`、`stores/collections.ts`）。不需要后端，也不上传。其他标签页修改时通过 `storage` 事件同步。
- **价格榜**：模型名前有对比勾选框和收藏星标；结果数旁边「只看收藏（N）」。勾选后页面底部出现对比栏（已选模型、清空、开始对比），选满 4 个后其余勾选框禁用。
- **模型页**：头部「☆ 收藏」「＋ 加入对比」按钮，对比列表够 2 个时出现「去对比（N）」。
- **对比页** `/compare/?m=vendor/a,vendor/b`：模型来自链接（可直接分享），链接里没有时用本机对比列表；读 `data/board.json`，并排显示厂商、最低混合价、最低输入/输出/缓存命中价（各自注明来自哪个平台）、官方价、上下文、平台数、7 日涨跌。已不在榜单上的模型单独提示。
- **水合**：构建时的 HTML 不含收藏状态，岛组件水合后才读 localStorage，避免水合不一致。

### 3.21 分享卡片与搜索引擎（1.4）

- **分享图**（`lib/og.ts`）：构建时为每个模型生成 `/og/models/<vendor>/<model>.png`（英文 `/en/og/…`），另有全站图 `/og/site.png`。1200×630，内容：站名、厂商、模型名、最低输入 / 输出价（中文页人民币、英文页美元）、最低价平台、平台数、上下文、站点地址。
- **实现**：satori 排版成 SVG（文字转成路径）→ resvg 转 PNG。必须关掉 resvg 的 `loadSystemFonts`，否则每张都扫描系统字体，单张 1～2 秒；关掉后约 10ms，2100 多张图构建约 35 秒，共约 90MB。
- **字体**：`packages/site/assets/fonts/noto-sans-sc-700-og.woff`，Noto Sans SC 粗体子集（GB2312 一级 3755 个汉字 + ASCII + 常用符号，1.6MB，SIL OFL 许可，见同目录 `OFL.txt`）。子集外的生僻字会显示不出来；需要时用 fontTools 重新生成子集。
- **meta**：`BaseLayout` 输出 `og:image`（含宽高）、`og:site_name`、`og:locale`、`twitter:card=summary_large_image`；模型页传自己的分享图，其他页面用全站图。微信聊天里的链接预览不读 og 标签，这一点无法通过静态网站解决。
- **站点验证**：`GOOGLE_SITE_VERIFICATION` / `BAIDU_SITE_VERIFICATION` / `IMPACT_SITE_VERIFICATION`（推广平台 Impact）仓库变量（`lib/seo.ts`，格式不合法的值直接忽略），提交步骤见 README「提交到 Google 和百度」。

### 3.22 推理服务商直连（1.4）

- **目的**：减少对 OpenRouter 的依赖。转售价原来全部来自 OpenRouter 服务商列表和 LiteLLM 社区价格表，现在 DeepInfra、Novita AI 直接读平台自己的公开接口（`sources/deepinfra.ts`、`sources/novita.ts`），优先级 4，高于两者；直连源失败时自动退回 OpenRouter / LiteLLM 的数据。
- **核对结果**（2026-10-23）：Novita 与 OpenRouter 上的价格完全一致。DeepInfra 比 OpenRouter 上的价格高约 25%：DeepInfra 页面显示标准档 $0.09 / $1.10，OpenRouter 列的是 Flex 档（0.8×，响应较慢）的 $0.072 / $0.88。网站按标准档展示，Flex 档写进备注。LiteLLM 里部分 DeepInfra 价格已过时（例如 Claude Sonnet 5 写成 $2 / $10，实际 $3 / $15）。
- **未接入**：Together、Fireworks、Groq 的模型接口需要 API Key，定价页是 HTML；仍由 OpenRouter / LiteLLM 提供，以后需要时可以加网页抓取。

### 3.23 模型名统一与历史数据合并（1.4）

- **问题**：同一个模型在不同来源写法不同（Fireworks 用 `qwen2p5`、`llama-v3p1`；OpenRouter 写 `qwen-2.5`；Bedrock 写 `deepseek.v3.2`、`nvidia.nemotron-…`；Azure 写 `gpt-35`；`grok-4-20`），2026-10-23 检查时 52 个模型被拆成 108 行，最低价和平台数都算错。
- **规则**：`packages/shared/src/slug.ts` 的 `canonicalModelId`，在 `normalizeModelId` 之后执行、可重复执行；normalize 的 `createAliasResolver` 依次查别名（原名 → 规范化名 → 统一名），都没有就用统一名。个别无法用规则表达的写进 `config/aliases.yaml`。
- **转售源顺带修复**（`reseller-model.ts`、`litellm-resellers.ts`）：LiteLLM 按 AWS 区域单列的 Bedrock 价格（`ap-northeast-1/…`，部分区域贵 20%～30%）去掉区域前缀并让位给标准价；「厂商.模型」只在模型名本身认得出厂商时去掉前缀（`deepseek.v3.2` 以前被解析成 `v3.2`）；参数量后面的 `-v2` 是模型版本，不再当成 Bedrock 接口版本删掉；第三方同名微调（`arize-ai/qwen-2-1.5b-instruct`）跳过。
- **数据迁移**：`pnpm pipeline migrate-slugs [--dry-run]`（`tools/migrate-slugs.ts`）把 `latest.json`、`history/`、`changes/`、`quarantine.json`（含 media 目录）改名合并。同一平台撞名时保留：在售 > 待确认下架 > 已下架 → 数据源优先级高 → 原本就叫这个名字的 → 输入价低的；`firstSeenAt` 取较早的；改名后完全相同的变动事件去重。可重复执行。
- **验证方法**：迁移后备份 data/，本地跑一次完整管线（`--no-notify`），对比前后：没有新出现 / 消失的报价 ID、没有新的待确认下架，新增事件只有当天真实的价格变动；然后恢复备份再提交。2026-10-31 实际迁移：改名 146 条、合并重复 31 条、历史文件 1169 → 1091。
- **以后改规则**：改完 `canonicalModelId` / `reseller-model` / `aliases.yaml` 后先跑 `migrate-slugs --dry-run` 看影响，再按上面的方法验证。

### 3.24 公众号日报（1.5）

- **定位**：给公众号「AI序言」（个人主体、未认证订阅号）的读者看的每日价格变动文章；与飞书运维日报分开，不含告警、隔离区、数据源状态。
- **发布方式**：未认证订阅号不能用群发接口，计划每天自动存进草稿箱，由人在「公众号助手」里看一眼后手动群发。调用公众号接口需要 IP 白名单，GitHub Actions 的 IP 不固定，正式运行要放到固定 IP 的服务器上。
- **发不发**（2026-12-07 改版）：只有当天有**官方**变动（官方文本模型新上线 / 涨降价 / 下架，或官方视频/图像变动）才生成；只有第三方平台变动的日子不发，留给周报汇总，避免内容单薄、拉低打开率。
- **看点**（`notify/wechat-highlights.ts`）：从当天变动里挑最值得说的几件事，按分数排序——官方视频/图像新模型（同厂商同类合并，「OpenAI 上线 8 款图像模型，低至 ¥0.0316/张」）> 官方文本新模型 > 官方降价（涨降幅 ≥ 50% 的官方调价加 30 分，算大新闻：降一半排到新模型前面，涨价翻倍与单个新模型相当、写成「价格翻倍」） > 官方视频/图像变价 > 官方涨价 > 第三方降价后比官方价还便宜（降幅 ≥ 10%，按混合价 3:1 算便宜多少）> 官方下架。第三方平台的变动一律写明平台（「GLM 5.2 在 Chutes 降价 71%」），不让读者误以为官方调价。名字里已含厂商名（或其中一个词，如「月之暗面 Kimi」与「Kimi K3」）时不重复写厂商。同一次调价的别名（同厂商、同平台、每个字段新旧价都一样，如 gpt-5.6 / GPT-5.6 Sol / gpt-5.6-latest）只留名字最短的一张卡，其余写成「同样调价的还有 …」（`notify/wechat-aliases.ts`，日报、周报共用）。
- **标题与摘要**：标题「<看点>｜AI 价格日报 M/D」，看点在前；超过 32 字时按「写法 × 后缀」依次尝试（后缀依次为「｜AI 价格日报 M/D」「｜价格日报 M/D」、不带后缀；写法依次为带厂商 + 涨跌幅 → 名字 + 涨跌幅 → 名字 → 厂商 → 通用说法），不把名字截成半截。摘要留空（见「不重复」）。
- **不重复**（2026-12-07 改）：标题写第一件事，封面大字也写第一件、底行写第二件（超过 32 字或没有第二件时写「每天更新的 AI 模型 API 价格」，不截成半句）；摘要留空（按用户要求；公众号会自动抓正文开头 54 字填进订阅号列表和转发卡片，正文开头是第一个小节的标题和卡片）；正文直接进各小节，不再有开头导语和日期行（公众号标题下本来就显示日期）；第三方降价后比官方便宜的，在「第三方平台」那一行用标签标出「比官方便宜 N%」。本地预览不显示摘要（公众号文章页里本来也不显示）。
- **文案口气**（2026-12-07 改）：按人说话的口气写，避免「AI 味」——价格写成口语人民币（`yuan()`：「6.67 元」「2 元」，不到 1 毛写成「3.2 分」，视频/图像带「一张」「一秒」），不用「¥0.0316/张」；正好降一半说「一半」；不用「今日看点」框、编号圆点和「降价 3 · 涨价 3」统计；摘要每件事一句话、不堆统计；正文不加粗；中英文之间留空格、中文之间不留（「比智谱 GLM 官方」）；页脚、免责声明各一句话。
- **文章内容**（`notify/wechat-article.ts` + `wechat-sections.ts`）：标题那件事所在的小节排第一，其余按 新模型（从 `latest.json` 补价格）→ 图像和视频（官方新模型同厂商同价合成一张卡，写默认档价格和最贵一档，取自 `media/latest.json`；变价带「/张」「/秒」单位）→ 官方降价 → 官方涨价 → 官方下架（文本 + 视频/图像）→ 第三方平台（第三方新上线和涨降价，一行一条，按幅度排序，最多 10 条）→ 顺便说一句（省钱建议）→ 价格单位说明 → 页脚。每节最多 8 张卡，多出的写「另有 N 条」。不收录 OpenRouter 聚合价（文本、视频/图像都不收；取最便宜服务商、天天波动，见 V9）；上下文变化、重新上架、第三方下架不写。
- **省钱建议**（`notify/wechat-tip.ts`，标题「顺便说一句」）：按日期轮换三个场景，各推荐当天最便宜的一个官方模型——国内大模型（同周报排行，`wechat-ranking.ts`）、编程（名字含 coder / codex / codestral / devstral / -code，混合价人民币最低）、生成图片（官方按张计价，默认档最低）；轮到的场景没数据就换下一个，都没有就不写。
- **封面**（`notify/wechat-cover.ts`）：日报每天按看点生成 900×383 PNG（大字第一件事、底行第二件；公众号 2.35:1；satori → SVG → resvg，字体复用网站的 `packages/site/assets/fonts/noto-sans-sc-700-og.woff`），上传为永久素材后用作封面；生成或上传失败时日志提示并退回固定封面（见下方「推送渠道」）。周报（2026-12-08 起）同样按看点生成，眉题「AI 价格周报 · 11/30-12/6」；专题仍用固定封面。注意 satori 按 content-box 排版，根节点宽高要先减掉 padding。
- **排版**：只用内联样式，不放脚本和链接（正文外链点不了），网站地址放「阅读原文」（指向 `/changes/wechat/`：内容同变动页、`noindex`、规范地址仍是 `/changes/`，路径单独统计公众号带来的访问）；色条节标题 + 数量标签 → 每条一张浅灰圆角卡片（名字、厂商 · 平台、价格行），涨跌幅用带底色的标签，下架模型用灰色小标签，结尾是省钱建议和一句「阅读原文」引导；不用表格，手机上不挤。同一厂商同名的新模型（国内站、国际站同时上线）合并成一张卡：价格都相同只写一行，不同则按价格分行注明平台；新模型数量按模型计。价格一律换算成人民币显示（汇率取 `data/fx.json` 的最新值，开头注明「1 美元 ≈ X 元」），没有汇率时按原币种。
- **本地预览**：`pnpm pipeline wechat:preview [YYYY-MM-DD]`（`tools/wechat-preview.ts`）用 `data/` 里当天的变动（文本 `changes/` + 视频/图像 `media/changes/`）生成 `.preview/wechat-<日期>.html` 和封面 `wechat-<日期>-cover.png`（已加入 .gitignore）。`wechat:draft` 用同一份数据。
- **接口**（`notify/wechat-api.ts`）：`stable_token` 换 access_token（有效期内复用，提前 5 分钟刷新）→ 需要时 `material/add_material` 上传封面 → `draft/add` 新建草稿。errcode 非 0 抛 `E5001`，常见错误码带中文提示（40164 IP 不在白名单、40125 AppSecret 错误、48001 没有接口权限）；错误信息不带 AppSecret 和 access_token。
- **推送渠道**（`notify/wechat.ts`）：配置了 `WECHAT_APPID` + `WECHAT_APPSECRET` 才启用，随每日管线推送；当天没有可写的变动时不建草稿。日报优先用当天生成的封面；固定封面优先用 `WECHAT_THUMB_MEDIA_ID`，没填时下载网站 `og/site.png` 上传为永久素材，日志提示保存 media_id。
- **手动存草稿**：`pnpm pipeline wechat:draft [YYYY-MM-DD]` 把某一天的日报存进草稿箱，用于本地真实测试。配置见 §8.6。
- **每日运行**：`daily.yml` 的 `wechat` 任务在 `update` 之后、跑在腾讯云自托管运行器上，执行 `wechat:draft`（不带日期时取北京时间当天，当天没有可写的变动就不建草稿）；仓库变量 `WECHAT_ENABLED=true` 才运行。服务器部署和安全措施见 §8.9。`update` 任务不传 `WECHAT_*`（GitHub 托管机器的 IP 进不了白名单）。

### 3.25 本地后台（1.5）

- **定位**：只在本机运行、只读的运维后台，`pnpm admin` 启动后打开 http://localhost:4400 （`--port` 可改端口）。服务只监听 127.0.0.1，每次刷新都重新读 `data/`，不改任何文件；网站是 GitHub Pages 静态站，没有服务器，所以后台不部署上线。看之前先 `git pull` 拿到线上最新数据。
- **板块**（`packages/pipeline/src/admin/`）：
  - 概览：模型数、在售报价、平台、厂商、已下架、数据源成功数、告警数、隔离区条数；最近一次运行的时间、结果、耗时和汇率
  - 访问数据：近 30 天浏览量和访问次数、公众号带来的浏览（`/changes/wechat/`）、站外点击（`/go/` 跳转页，§3.26）、每日柱状图、热门页面、访问来源、国家/地区（页面排行取前 500 条用来统计这两项，热门页面只显示前 10；2026-12-16 起经 SSH 只读查询自建 Umami 的数据库，之前读 Cloudflare GraphQL；缓存 10 分钟，`?refresh=1` 强制刷新）。没配置时提示要填哪些变量，查询出错或配置不合法时显示错误信息，其它板块照常。配置见 §8.7
  - MCP 使用情况：日志保留期内（约两周）每天的请求数（带标识 / 疑似旧版）、大约来源数、版本分布；经 SSH 在服务器上汇总 nginx 日志，不传回 IP，和访问数据一起缓存。口径见 §8.7
  - 抓取状态：每个数据源的状态、报价数、耗时、上次成功时间、错误；失败的排最前，连续失败 3 次以上标红
  - 告警和隔离区：`status.json` 的告警按代码分组（附 §9 的中文含义），可展开明细（带模型名）；隔离区条目
  - 变动趋势：近 30 天每天的降价、涨价、新模型、下架（堆叠柱状图，悬停看数字）
  - 数据质量：OpenRouter 异常低价（V9）、过期报价（连续几天没抓到）、疑似重复的模型 ID（同厂商下 2p5/2.5、带不带 -instruct 等归一化后相同，需人工确认后加到 `aliases.yaml`）、展示名是原始 ID 的报价（按厂商汇总）
- **实现**：`insights.ts` 纯计算，`analytics.ts` Umami 查询（ssh + psql，主机名、目录、网站 ID 都先校验格式再拼进命令），`mcp-usage.ts` MCP 日志统计（ssh + awk），`dashboard.ts` 读数据并组装，`html.ts` / `render.ts` 服务端拼 HTML（内联 SVG 图表，无前端依赖，跟随系统深浅色），`server.ts` 用 `node:http`。所有文字转义；查询只取聚合数据，不查 IP、城市等个人信息。

### 3.26 站外跳转页与点击统计（1.5）

- **为什么**：当时用的 Cloudflare Web Analytics 只统计页面访问，没有自定义事件，也不记录查询参数，所以用独立路径区分来源和点击（2026-12-10 换成 Umami 后仍沿用这套路径，`/go/<key>/` 在 Umami 里同样按页面统计）。为以后接推广链接（「去购买」）先把点击量摸清楚。
- **跳转页**：`/go/<key>/`（`pages/go/[key].astro` + `lib/go.ts`），官方报价按厂商 `v-<vendor>`、第三方平台按平台 `p-<platform>`，目标是 `providers.yaml` 的 `pricingUrl`，没有就用 `website`；都没有的不生成。页面 `noindex, nofollow`，用 `<meta refresh>` 1 秒后跳转（不用内联脚本，符合 CSP），统计脚本先加载上报；`robots.txt` 禁止抓取 `/go/`。
- **入口**：模型详情页「各平台报价」表第一列的平台名链接到对应跳转页（`data-testid="visit-platform"`）；「查看定价页」证据链接不变，仍直达原始来源。
- **看数据**：本地后台「访问数据」的「站外点击」（§3.25）。以后接推广链接时，只改 `lib/go.ts` 的目标地址，并在页面上标注「推广链接」，排序不受影响。

### 3.27 国内站 promptso.top（1.5）

- **为什么**：国内直连 GitHub Pages 很慢（2026-11-21 实测首页 9～17 秒、下载 18～35 KB/s），公众号读者点「阅读原文」大多等不到页面出来。腾讯云服务器在北京，同一首页 0.23～0.3 秒（gzip 后 29KB；服务器下行约 5Mbps）。
- **分工**：抓取、提交数据、GitHub Pages 都不变（GitHub Pages 作海外镜像）；`daily.yml` 的 `deploy-cn` 任务在 `update` 之后跑在腾讯云运行器上：从 `api.github.com` 下载 main（含当天 data/），`pnpm build`（`SITE_URL` = 仓库变量 `CN_SITE_URL`、`BASE_PATH=/`、`ICP_BEIAN`），发布到 `/var/www/price/releases/<时间>`，再原子切换 `current` 链接，保留最近 3 个版本。只读权限、不碰任何密钥；构建约 85 秒，每个版本约 200M。
- **开关**：仓库变量 `CN_SITE_URL`（`https://promptso.top`）设置了才运行；`CN_DEPLOY_DIR` 可改发布目录（默认 `/var/www/price`）。设置了 `CN_SITE_URL` 后公众号「阅读原文」也指向国内站。
- **备案号**：域名 `promptso.top` 已备案（个人，`豫ICP备2026013506号-1`，2026-04-10 通过）。页脚显示备案号并链接 `https://beian.miit.gov.cn/`（`lib/seo.ts` 的 `icpBeian`，环境变量 `ICP_BEIAN`，只在国内站构建时设置）。个人备案的网站不宜放商业内容，加推广链接前先确认备案规则。
- **服务器 nginx**（`/etc/nginx/sites-available/default`）：`root /var/www/price/current`；`/_astro/` 带哈希的资源缓存 1 年，页面 `no-cache`；gzip；`try_files $uri $uri/ $uri.html =404`，404 用站点的 `404.html`；安全头放在 `snippets/price-security-headers.conf`，每个 location 都 include（location 里有 `add_header` 时不继承 server 级的）；其中第 7 行是响应头 `Content-Security-Policy`，`script-src` 和 `connect-src` 额外放行统计服务的域名，2026-12-10 起为 `https://stats.promptso.top`（之前是 Cloudflare 的 `static.cloudflareinsights.com` / `cloudflareinsights.com`，改动前的备份为 `price-security-headers.conf.bak-20261210`）；www 和 http 都 301 到 `https://promptso.top`。证书 Let's Encrypt（webroot `/var/www/letsencrypt`，自动续期已验证）。发布目录 `/var/www/price` 属于 `runner` 用户。
- **访问统计**：2026-12-10 起用自建 Umami（`https://stats.promptso.top`，网站「AI API 价格榜」），之前用 Cloudflare Web Analytics。仓库变量 `ANALYTICS_PROVIDER=umami`、`ANALYTICS_TOKEN`=Umami 网站 ID、`ANALYTICS_SCRIPT_URL=https://stats.promptso.top/tt.js`；`update`（GitHub Pages 镜像）和 `deploy-cn` 用同一组变量，两边的访问记在同一个网站下。上报接口是 `https://stats.promptso.top/api/send`。
- **⚠️ 换统计服务时要改两处**：国内站同时有两层 CSP——构建时 `astro.config.ts` 按 `ANALYTICS_*` 自动生成的 `<meta>` CSP，和服务器 `/etc/nginx/snippets/price-security-headers.conf` 里写死的响应头 CSP。浏览器两层都要满足，所以以后换统计服务时，除了改 GitHub 变量，**还要同步改服务器这份 snippet 里 `script-src` / `connect-src` 的域名**（改完 `nginx -t` 再 reload），否则国内站的统计脚本会被拦（GitHub Pages 镜像没有这层响应头，不受影响）。

### 3.28 双域名 canonical（1.5）

- **为什么**：国内站 `promptso.top` 和海外镜像 GitHub Pages 内容完全相同，搜索引擎会当成重复站、互相分走权重。主站定为国内站。
- **做法**：`lib/seo.ts` 的 `canonicalSite(env, 本站)` 读环境变量 `CANONICAL_URL`（只接受 https，可带子路径，子路径作主站 base）；`BaseLayout.astro` 的 `<link rel="canonical">`、三条 `hreflang` 和 `og:url` 都用主站域名 + 主站 base 生成。没设置时与原来一样指向本站。
- **谁设置**：`daily.yml` 的 `update` 任务构建 GitHub Pages 时设 `CANONICAL_URL: ${{ vars.CN_SITE_URL }}`；`deploy-cn` 不设（自己就是主站）。没设 `CN_SITE_URL` 时变量为空，镜像照旧指向自己。
- **不变的**：镜像的 sitemap、RSS、分享图仍用镜像自己的地址（sitemap 按规范只能列本域名的网址）；canonical 足以让搜索引擎合并到主站。
- **测试**：`site/tests/canonical.test.ts`、`pipeline/tests/workflows.test.ts`（Pages 构建带 `CANONICAL_URL`、`deploy-cn` 不带）。

### 3.29 百度普通收录推送（1.5）

- **为什么**：百度靠自己爬 sitemap 收录新站很慢，主动推送能让新页面和价格有变动的页面更快进索引。
- **做法**：`pipeline/src/tools/baidu-push.ts`，命令 `pnpm pipeline baidu:push [YYYY-MM-DD]`。读线上 `${CN_SITE_URL}/sitemap.xml`（保证推的都是已发布的页面），按优先级选网址：首页 → `/changes/` → 当天 `data/changes` 里有变动的模型页（中文）→ 其余页面按日期轮换（中文在前，几周覆盖全站），截到 `BAIDU_PUSH_LIMIT`（默认 10）条，`POST http://data.zz.baidu.com/urls?site=…&token=…`（text/plain，每行一个）。
- **任务**：`daily.yml` 的 `baidu-push`，`needs: deploy-cn`，跑在 `ubuntu-latest`，只读权限；密钥 `BAIDU_PUSH_TOKEN` 只出现在这个任务里（`workflows.test.ts` 守卫）。没配令牌时打印「已跳过」并正常结束；当天额度已用完（`over quota`，如同一天重跑过）只提示成功 0 条；连不上百度时等 3 秒、10 秒各重试一次，仍失败则报错并带底层错误码（如 `UND_ERR_CONNECT_TIMEOUT`）；其他错误（令牌无效、`site init fail` 等）报 `E5001`，任务失败但不影响网站。`site` 参数必须与百度后台调用地址一致（带协议、不做 URL 编码，编码后会报 `site init fail`）。2026-11-22 实测每日额度 10 条。
- **安全**：令牌在请求地址里，报错信息不带原始错误（可能含地址），日志只打印推送的网址和成功数、剩余额度。
- **前置**：百度搜索资源平台添加并验证 `https://promptso.top`（`BAIDU_SITE_VERIFICATION`，国内站和镜像构建都会写进 `<head>`），见 README「提交到 Google 和百度」。
- **测试**：`pipeline/tests/tools/baidu-push.test.ts`（sitemap 解析、选网址与轮换、接口格式、错误不泄露令牌、未配置时跳过）。

### 3.30 每日任务汇总：失败告警 + 公众号草稿提醒（1.5）

- **为什么**：以前要自己去 GitHub Actions 看哪一步失败；公众号草稿存好后也没人提醒（个人主体未认证订阅号没有群发 / 发布接口，2025-07 起发布接口也被回收，只能在「公众号助手」里手动群发）。
- **做法**：`daily.yml` 最后的 `summary` 任务（`needs` 全部五个任务，`if: always()`，ubuntu-latest）运行 `pnpm pipeline notify:summary`（`notify/run-summary.ts`）：
  - 读 `needs.<job>.result`（`JOB_*` 环境变量）、`wechat` 任务输出的草稿标题（`draft_title`）、`baidu-push` 任务输出的推送结果（`result`）；
  - 国内站健康检查：读 `${CN_SITE_URL}/api/v1/status.json` 的 `run.finishedAt`，换算成北京时间后必须是今天；
  - 有任务失败 / 取消或国内站不正常 → 飞书红色告警（列出失败项和运行链接）；草稿存好了 → 蓝色提醒（标题 + 「公众号助手 → 草稿箱 → 群发」）；全部正常又没有草稿 → 不发。
- **复用**：飞书发送抽成 `notify/feishu.ts` 的 `sendFeishuCard`（签名、错误处理与日报推送相同）。没配置飞书时只打印。
- **安全**：草稿标题来自数据，经环境变量传入，不用 `${{ }}` 拼进脚本（`workflows.test.ts` 守卫）。
- **测试**：`pipeline/tests/notify/run-summary.test.ts`、`pipeline/tests/workflows.test.ts`。

### 3.31 公众号周报（1.5）

- **为什么**：日报内容零碎、很多天没有官方变动；周报信息集中，更适合转发和涨粉。
- **内容**（`notify/wechat-weekly.ts`）：上周一到上周日的变动（同一报价一周内多次变价合并成「周初价 → 周末价」，来回抵消的不算；不收 OpenRouter 聚合价），外加「国内最便宜的大模型」前 10：国内站官方（`official-cn`）、在售、文本、非免费、人民币报价，按 (3×输入 + 输出) / 4 混合价升序；去掉 OCR / 翻译 / 向量 / 语音等专用模型，带日期快照和 `-latest` 别名与主版本同价时只留主版本。一周没有变动也照常出（只写「这周各家的价格都没动」+ 排行）。
- **写法与日报一致**（2026-12-08 改，和 §3.24 共用看点、小节、卡片）：
  - 小节：新模型 → 图像和视频（读 `data/media/changes`）→ 官方降价 → 官方涨价 → 官方下架 → 国内最便宜排行 → 第三方平台（一行一条、标出比官方便宜）；标题那件事所在的小节排第一；官方和第三方分开，第三方不计入官方涨降价。
  - 同一次调价的别名合成一张卡（`wechat-aliases.ts`）。
  - 不放统计卡和导语，摘要留空，价格单位说明放文末；排行价格用 `yuan()`（「0.2 元」），不加粗。
- **标题与封面**：标题「<这周最大的事>｜AI 价格周报 11/16-11/22」，看点按 §3.24 的打分选；放不下时后缀依次换成「｜价格周报 11/16-11/22」「｜AI 价格周报」「｜周报」、不带后缀；没有变动时为「国内最便宜的大模型排行｜…」。封面按看点生成（大字第一件、底行第二件，放不下时写「每周一汇总 AI 模型 API 价格」），预览同时写出 `.preview/wechat-weekly-<结束日>-cover.png`。
- **命令**：`pnpm pipeline wechat:weekly [运行日] [--preview] [--monday-only]`；`--preview` 写 `.preview/wechat-weekly-<结束日>.html`。排版卡片、配色与日报共用（`wechat-article.ts` 导出的组件），存草稿与日报共用 `saveWechatDraft`。
- **自动运行**：`daily.yml` 的 `wechat` 任务在日报之后加「存周报草稿（周一）」步骤（`--monday-only`，日报失败也运行；手动运行 daily 时勾选输入 `weekly` 可在任何一天存周报草稿，统计的仍是上一个完整的周一到周日：`gh workflow run daily.yml -f weekly=true`），标题经任务输出 `weekly_title` 交给 `summary`，飞书提醒同时列出日报和周报标题，并提示订阅号每天只能群发一次（建议周一发周报）。
- **测试**：`pipeline/tests/notify/wechat-weekly.test.ts`、`run-summary.test.ts`、`workflows.test.ts`。

### 3.32 国内 vs 海外对比页（1.5）

- **页面**：`/cn-vs-intl/`（英文 `/en/cn-vs-intl/`），导航「国内外」，首页「国内外价差」榜单右上角「查看全部对比 →」进入，已加入 sitemap。`views/CnIntlView.astro`，构建时渲染，不增加前端 JS。
- **口径**（`lib/cn-intl.ts`）：国内官方人民币价（与 §3.17 相同的 `domesticOffering`）分别对比 OpenRouter 价和海外官方价（`official:` 平台、美元标价），都按混合价 3:1 换算成美元比较，价差 = (国内 − 海外) / 海外。OpenRouter 价异常低（V9）时不比。阿里的 `official:` 是国际站文档里的北京地域美元价，不算海外官方价。只要有一边可比就列出；有 OpenRouter 价的排前面，按国内便宜多少从多到少。
- **内容**：三个统计（可对比模型数、国内比 OpenRouter 便宜的个数、国内外官方价差在 ±5% 内的个数）+ 一句结论 + 全量表格（国内官方 | OpenRouter | 国内 vs OpenRouter 徽章 | 海外官方及其价差），价格跟随币种切换（`GapPrices`）。
- **2026-11-22 实测**：52 个模型可比；国内比 OpenRouter 便宜 28/48；Kimi、MiniMax 国内外官方价 11/11 基本一致（差价只有汇率），真正的差价来自 OpenRouter（智谱、通义多数国内便宜一半，混元国内贵近一倍；当时写的「DeepSeek V4 Pro 国内贵近一倍」是拿 0813 比 0423 的错配，2026-12-23 改为同版本比较后基本同价）。
- **接口**：`/api/v1/cn-vs-intl.json`（`cnIntlPayload`），价格换算成人民币；结构定义在 `shared/src/cn-intl.ts`（`CnIntlPayloadSchema`），网站和 pipeline 共用。
- **公众号专题**：`pnpm pipeline wechat:topic cn-intl [--preview] [--from <文件>]`（`notify/wechat-topic.ts`）读线上国内站的接口（`--from` 改读本地 `packages/site/dist/api/v1/cn-vs-intl.json`）生成文章：概览统计 → 国内买更便宜（前 8）→ 国内反而更贵（前 5）→ 官方价国内外基本一致；阅读原文指向 `/cn-vs-intl/`。存草稿要在腾讯云运行器上：手动运行 `wechat-topic` 工作流（`gh workflow run wechat-topic`），不进每日任务。
- **测试**：`site/tests/cn-intl.test.ts`、`theme-script.test.ts`（sitemap）、e2e「国内外对比页」和 `cn-vs-intl.json` 校验；`pipeline/tests/notify/wechat-topic.test.ts`、`workflows.test.ts`。

### 3.33 场景榜单（1.5）

- **页面**：入口 `/best/`（每个场景显示前 3 名），场景页 `/best/chinese/`（国产大模型）、`/best/long-context/`（百万上下文）、`/best/vision/`（能看图）、`/best/coding/`（编程专用）、`/best/free/`（免费可用），英文版在 `/en/best/…`。导航「榜单」，全部加入 sitemap（百度推送的轮换会自动带上）。`views/BestHubView.astro`、`views/BestView.astro`，构建时渲染，不增加前端 JS；页面底部互相链接。
- **目的**：接住「最便宜的编程大模型」「免费大模型 API」「国产大模型价格」这类长尾搜索，也可作公众号专题素材。
- **口径**（`lib/scenarios.ts`）：
  - 场景条件：国产 = 厂商 `region: cn`；百万上下文 = 上下文 ≥ 1,000,000；能看图 = modalities 含 image；编程 = 模型名含 coder / codex / codestral / devstral / `-code`（数据里没有能力标签，只能按名称）；免费 = 至少一个在售平台免费。
  - 只收有官方报价（official / official-cn）的模型；排除 LoRA、base、OCR、翻译（含混元 mt）、分析、向量、重排、语音、音乐 / 图像生成（lyria、imagen）、审核和 3B 及以下模型。
  - 每个模型取各平台中最便宜的在售报价（混合价 3:1、USD 比较），不含免费、过期（stale）和相对同模型其它平台异常低的价格（V9 的 `lowOutlierFields`）；同价时官方优先。
  - 日期快照版、`-latest` / `-preview` 与主版本合并（`baseSlug`），只留最便宜的一个；每榜最多 20 条（`SCENARIO_LIMIT`）。
  - 免费榜排序：官方免费在前 → 免费平台数多 → 上下文长。
- **新增场景**：在 `SCENARIOS` 加一项（`id`、`path`、`msg`、`match`），并在 zh.json / en.json 加 `best.<msg>.title|short|lead`（测试会检查文案齐全）。
- **2026-12-05 实测**：国产 20、百万上下文 20、能看图 20、编程 11、免费 17 条；「推理模型」场景因名称识别不准暂不做。
- **测试**：`site/tests/scenarios.test.ts`、`theme-script.test.ts`（sitemap）、e2e「场景榜单」。

### 3.34 模型两两对比页（1.6）

- **页面**：入口 `/vs/`（热门对比 24 组 + 按模型折叠列出全部对比），对比页 `/vs/<a>-vs-<b>/`，英文版 `/en/vs/…`。`views/VersusHubView.astro`、`views/VersusView.astro`，构建时渲染，不增加前端 JS。页脚「模型对比」、榜单入口页、模型详情页底部「常见对比」（最多 8 组）都链到这里；入口页和全部对比页进 sitemap。
- **目的**：程序化 SEO，接住「A vs B 价格」「A 和 B 哪个便宜」这类长尾搜索；每页内容由数据生成（结论、参数、月成本、平台排名、FAQ），不是空壳页。
- **对比页内容**：一句话结论（最低价混合价 3:1 的倍数，差距 < 10% 说「差不多」）→ 价格与参数表（最低价及平台、官方价、缓存价、上下文、最大输出、看图、平台数）→ 三种典型用量的月成本（聊天 1000 万入 + 300 万出、文档问答 1 亿入 + 500 万出、编程 2000 万入 + 1000 万出）→ 两边各自最便宜的 5 个平台 → FAQ（哪个便宜、哪个上下文长、各自去哪买；FAQ 价格按页面语言默认币种）→ 相关对比。可一键带入交互对比工具 `compare/?m=a,b`。
- **热门池口径**（`lib/versus.ts`）：
  - 候选模型与场景榜单同口径（`scenarios.ts` 的 `isGeneral`、`cheapestPaid`）：有官方报价、通用模型、有可比较的在售付费价。
  - 同系列只留最新版：系列名 = 去掉数字后的模型名（`familyOf`，claude-opus-4.5 / 5.5 → claude-opus），版本号按名称中的数字逐位比较（`versionOf`、`compareVersion`）。只按平台数挑会偏向老模型（开源老模型转售平台多），所以先按系列取最新版。
  - 系列在厂商内按「系列内最大平台数」排序；厂商按「候选模型平台数之和」排序；然后按厂商轮流取（每家第 1 名、再每家第 2 名…），凑满 `VERSUS_POOL_SIZE = 36` 个。池内任意两个生成一页（含同厂商），36 个 → 630 页 × 2 语言。
  - 网址 key = 小写模型名（只留字母数字、点、连字符），池内重名时加厂商前缀；一对模型按 key 字母序只生成一个路径。
  - `siteVersus(model)` 用 WeakMap 缓存，整次构建只算一次。
- **生成过的页面不消失**（2026-12-15 起）：热门池每天随数据变化，掉出池子的模型以前的对比页会变成 404（Search Console 里出现过 20 多个）。现在：
  - `data/versus-pairs.json`（schema `VersusPairsFileSchema`）记下生成过的每一对：path、两边的 modelSlug 和网址 key、首次日期，按 path 排序，只增不减。
  - 每天 workflow 在「运行价格管线」之后、「提交数据」之前跑 `pnpm versus:record`（`site/scripts/record-versus.ts`）把当天的对比合并进去；`DATA_DIR` / `VERSUS_FILE` 可对旧数据补记（上线时已补记 2026-12-07 起每天的数据，807 对）。
  - 构建时（`keptPairs`）：记录里不在当前池子的对比，两边模型都没下架、还有在售付费价（宽松口径，不要求官方价，数据过期的报价也算）就照常生成、进 sitemap，网址用记录里的 key；否则生成跳转页（`views/RedirectView.astro`，meta refresh 0 秒 + canonical + noindex）跳到 `/vs/`。
- **旧场景页** `/scene/1/`～`/scene/15/`（早期功能，已删除）同样用 `RedirectView` 跳到首页（`pages/scene/[n].astro`）。robots.txt 另加 `Disallow: /api/`，开放接口 JSON 不占搜索引擎抓网页的额度（不影响程序调用）。
- **2026-12-07 实测**：构建 2342 → 3604 页，耗时仍约 25 秒。
- **调整**：想多收模型就调大 `VERSUS_POOL_SIZE`（页数按 n² 增长，注意构建时间和薄内容风险）；想换用量示例改 `USAGE_EXAMPLES` 并补 `vs.usage.<id>` 文案。
- **测试**：`site/tests/versus.test.ts`、`theme-script.test.ts`（sitemap）、e2e「模型两两对比」。

### 3.35 MCP 服务与价格徽章（1.6）

- **MCP 服务**（`packages/mcp`，npm 包 `ai-api-price-mcp`，可发布，不依赖其它工作区包）：
  - `src/data.ts` 读取并用 zod 校验 `/api/v1/latest.json`；默认地址 `https://promptso.top/` → `https://mypicko.github.io/ai-api-price/`，依次尝试（`AIPB_SITE` 覆盖）；单次请求 15 秒超时；内存缓存 1 小时，刷新失败时继续用旧数据。请求带 `User-Agent: ai-api-price-mcp/<版本>`（`src/version.ts`，0.1.3 起），用来在 nginx 日志里区分 MCP 访问；Umami 只统计打开网页的访问，不含 MCP。0.1.2 及更早版本的标识是 `node`。
  - `src/query.ts` 纯函数：只看 `status = active` 且 `stale = false` 的报价；按 modelSlug 分组（不用 `Map.groupBy`，要支持 Node 20）；同模型按混合价（6 位有效数字，避免换算误差打乱「同价官方优先」）排序；模糊查找忽略大小写、空格、连字符、点，排序为完整名称 → 前缀 → 新版本优先 → 平台多。
  - `src/server.ts` 注册 5 个只读工具：`search_models`、`get_model_prices`、`find_cheapest`、`compare_models`、`estimate_cost`（参数和返回见 API 文档 §2.13）；工具内部出错返回 `isError` 文本，不抛到协议层。结果是给大模型读的英文短文本，每条附价格单位、数据日期和详情页链接。
  - `src/index.ts` stdio 入口（`bin`）。`pnpm --filter ai-api-price-mcp build` 用 `tsconfig.build.json`（NodeNext）编译到 `dist/`；相对导入统一写 `.js` 后缀。
  - **发布到 npm**（需要维护者自己的 npm 账号）：`cd packages/mcp && npm publish`（`prepublishOnly` 会先编译）。发布前同步改 `package.json`、`server.json`（两处）和 `src/version.ts` 的版本号，测试会核对是否一致。
  - 关于页「在 AI 助手里查价格（MCP）」给出安装命令。
- **价格徽章**（`site/src/lib/badge.ts`）：`/badge/<vendor>/<model>.svg`（USD、`/1M`）和 `/badge/cny/<vendor>/<model>.svg`（CNY、`/百万`），已下架模型不生成（2026-12-07 实测 2112 张）。价格口径与场景榜单相同（`cheapestPaid`）；只有免费价显示绿色「免费」，没有在售价显示灰色「暂无报价」。文字宽度按字符估算（全角 = 字号，窄字符 0.35，其它 0.6），模型名超过 40 字截断。模型详情页底部「在你的 README 里展示价格」给出 Markdown 代码（主站绝对地址，用 `canonicalSite`；中文页默认人民币版）。
- **测试**：`mcp/tests/mcp.test.ts`（含用官方 SDK 的 `InMemoryTransport` + `Client` 调用全部工具）、`site/tests/badge.test.ts`。覆盖率统计包含 `packages/mcp/src/**`（不含入口 `index.ts`）。
- **2026-12-07 实测**：编译后的服务用 stdio 连上线上数据，三个工具返回正常。

### 3.36 推广（返佣）链接（1.6）

- **配置**：`config/affiliates.yaml`（`AFFILIATES_FILE` 可改路径；文件不存在 / 空列表 = 不用推广）。每项 `key`（`v-<厂商>` 对应官方报价，`p-<平台>` 对应第三方平台，ID 见 providers.yaml）、`url`（https）、`program`（推广计划名，关于页公开）、可选 `hosts`（跟踪域名白名单）。schema 在 `shared/src/schema.ts`（`AffiliatesConfigSchema`），由 `load-data.ts` 的 `loadAffiliates` 读进 `SiteData.affiliates`。
- **生效方式**（`lib/go.ts`）：只替换站外跳转页 `/go/<key>/` 的目标地址，所以统计口径不变（一次点击 = 一次 /go/ 访问）。`GoTarget` 增加 `sponsored`、`program`；`goRel` 给推广链接加 `rel="sponsored"`。
- **构建期校验**（配错就让构建失败，`AffiliateConfigError`）：key 必须对应已有厂商 / 平台；不能重复；推广链接主域名（`baseDomain`，com.cn 这类两段式后缀取三段）必须和该厂商 / 平台官网或定价页一致，或者主机名在 `hosts` 里显式列出。目的：防止手误把用户带到别的网站。
- **编程套餐**（2026-12-19）：key 用 `s-<提供方>`（`config/plans/*.yaml` 的 `provider.id`）。只有配置了推广链接的提供方才生成 `/go/s-<提供方>/`，套餐表多一个「去官网订阅」链接并标「推广」；「官方页面」仍指向价格来源，排序不变。阿里云链接必须用会上报 `bridge.aliyun.com/abs/amb/visit` 的页面：`benefit/scene/tokenplan`、`product/bailian` 可以；`help.aliyun.com` 不上报；`benefit/scene/codingplan` 跳转时会丢掉 userCode。
- **透明披露**：模型详情页平台名、对比页「去哪买最便宜」旁标「推广」（悬停说明）；跳转页显示中英文披露；关于页「推广链接说明」声明排序只按价格、列出全部在用的推广计划。**推广不影响任何价格、排序、榜单**——这些代码都不读 affiliates。
- **对比页「去哪买最便宜」**：平台名改成经 /go/ 的站外链接（转化入口）。
- **页面顶部佣金披露**（2026-12-16，DigitalOcean / Awin 审核要求）：只要 affiliates.yaml 里有推广链接，全站布局（`BaseLayout`）在每页 H1 上方显示一行小字（`components/AffiliateNotice.astro`，`showAffiliateNotice()`）。英文用对方要求的原句 "We earn commissions when you shop through the links below."，中文「通过下方链接注册或购买，我们会获得佣金；价格和排序不受影响。」，后面链到关于页 `#affiliates`。跳转页（`/go/`、旧场景页、media）不用 BaseLayout，不显示。
- **运营步骤**：在各平台申请推广 / 邀请计划（条款以平台为准，有的要求披露、有的禁止某些推广方式）→ 把专属链接填进 affiliates.yaml → 推送，下一次构建生效。点击量在 Umami（`https://stats.promptso.top`）里看 `/go/<key>/` 的访问数（2026-12-10 之前的在 Cloudflare Web Analytics）。
- **测试**：`site/tests/go.test.ts`（含仓库里的 affiliates.yaml 必须能通过校验）。

### 3.37 价格变动提醒（1.6）

- **思路**：纯静态站、不收集邮箱（不存个人信息、不需要发信服务），用「浏览器快照 + 按模型 RSS」实现提醒。
- **数据**：构建时生成 `/data/prices.json`（`lib/alert-data.ts`）：`slug → [展示名, 最低混合价 USD]`，口径同场景榜单（`cheapestPaid`），只有免费价 / 没有在售价的模型不收，价格保留 6 位有效数字。
- **打开网站时提醒**（`components/PriceAlertBanner.tsx`，放在 `BaseLayout` 的 `<main>` 顶部，`client:idle`）：
  - 没有收藏（`aipb.favorites` 为空）时什么都不做，不发请求。
  - 有收藏时空闲加载 prices.json（同一页面只取一次），和 localStorage `aipb.alerts` 里的快照（`{prices: {slug: 价格}, at}`）对比（`lib/alerts.ts` 的 `diffPrices`）：变化 ≥ 1% 才提醒，降价在前，最多显示 3 个。
  - 第一次（没有快照）静默存快照；新收藏的模型静默补进快照（已变动模型保留旧价）；点「知道了」用当前价格更新快照。模型暂时没有报价时快照保留旧值，恢复后还能对比。
- **提醒页** `/alerts/`（`views/AlertsView.astro` + `components/AlertsTool.tsx`）：搜索添加 / 取消关注（就是收藏列表）；列出每个模型的 RSS 地址（主站绝对地址，`canonicalSite`）；一键复制全部地址；下载 OPML（`buildOpml`）导入 RSS 阅读器，或填进 RSS 转邮件 / 群机器人服务实现推送。页脚「价格提醒」、模型详情页「🔔 价格变动提醒」链到这里，进 sitemap。
- **以后要做邮件订阅**：需要选一个邮件订阅服务（有自己的账号和隐私政策），在 pipeline 里按每日变动生成邮件内容；本节的 prices.json 和变动数据可以直接复用。
- **测试**：`site/tests/alerts.test.ts`、e2e「价格提醒」。

### 3.38 编程套餐专题页（1.6）

- **页面**：`/plans/under-50/`、`/plans/under-140/`、`/plans/china/`、`/plans/claude-code/`、`/plans/plan-or-api/`。套餐页 `/plans/`（中文）表格上方的「按问题找套餐」链到这 5 页，专题页之间互相链接。构建时渲染（`pages/plans/[topic].astro` + `views/PlanTopicView.astro`），不增加前端脚本；价格固定按原币种显示，美元套餐下面附折合人民币，不跟随币种切换。
- **收录规则**（`lib/plan-topics.ts`）：
  - `under-50`：月费 ≤ 50 元。
  - `under-140`：国内月费 ≤ 140 元，国际月费 ≤ 20 美元（按美元判断，避免汇率上涨时整批消失）。
  - `china`：国内提供方，每个提供方（同一公司的不同套餐分开算）只列月费最低的一档。
  - `claude-code`：国内套餐，且套餐文件里有 `claudeCode.docUrl`（官方文档写明支持，不从工具描述推断）。
  - `plan-or-api`：算得出回本次数的套餐，每个提供方（同一公司的不同套餐分开算）只列月费最低的一档；按回本次数从少到多排，其余专题按月费从低到高。
- **推荐规则**：最便宜 = 月费最低；公布了额度里最便宜 = 公布了数字额度（credits / points）的套餐里月费最低的（`TopicResult.clearest`）；最容易回本 = 回本次数最少的。同价按名称排序。选不出就不显示该行。收录、排序、推荐都不读推广配置和 `affiliateHref`。
- **回本次数的说明**：各套餐按各自的计价模型算，模型越贵次数越少，次数少不代表更便宜。页面在「最容易回本」卡片和按量对比结论里写明按哪个模型的官方价，「按情况选」下方给出公式和单次用量（`TOPIC_BREAK_EVEN_NOTE`，数字由 `DEFAULT_ASSUMPTIONS` 生成，常见问题同源）。
- **如实表述**：结论写「本站收录 N 个 / 种」；价格按原币种显示、美元套餐附折合人民币，表格下方注明。退订说明按提供方去重（`topicRefunds`），有提供方缺说明时注明是还没有整理到；全都没有时不显示该节。
- **核对日期**：取所列套餐中最早的一个，距数据日期超过 14 天时提示价格可能已变。
- **空页面**：没有符合条件的套餐时页面照常生成，只保留结论（说明情况）、常见问题、其他专题和全部套餐链接。显示哪些区块由纯函数 `topicSections` 决定（单测覆盖）。
- **只有中文版**：`BaseLayout` 传 `zhOnlyFallback="plans/"`，不输出 `data-alt-href`（英文偏好的读者不会被跳走）和英文 hreflang，语言按钮指向 `/en/plans/`；sitemap 只列中文网址（`lib/endpoints.ts` 的 `ZH_ONLY_PAGES`）。
- **来源标记**：专题页的推广链接是 `/go/s-<提供方>/?from=plans-<专题 id>`，用来在访问统计里区分点击来自哪一页；跳转页是静态页面，查询参数不改变推广目标地址。
- **文案**：标题、说明、常见问题和结论模板在 `lib/plan-topics-copy.ts`（专题没有英文版，不放进 zh.json / en.json）；手写文字不写套餐价格。
- **新增专题**要改两处：`PLAN_TOPICS`（及 `PlanTopicId`、收录规则 `RULES`）和 `TOPIC_COPY`。
- **测试**：`site/tests/plan-topics.test.ts`、e2e「编程套餐专题」。

### 3.39 模型页按版本归页（1.6）

- **问题**：DeepSeek 官方模型名是滚动别名，版本只写在展示名里（`deepseek-v4-pro` 现在是 0813，`deepseek-flash` 是 V4.1-Flash-1214）；其他平台每个版本一个 ID（`deepseek-v4-pro` 是 0423）。只按 `modelSlug` 分组时，同一张对比表混了不同版本，带版本的页面又没有官方价。
- **规则**（`lib/version-pages.ts`）：只看官方报价（`official` / `official-cn`）。展示名写了 ID 里没有的日期版本，并且「带版本的页面已存在」或「同 slug 下别的在售报价标的是另一个版本」时，归到带版本的页面。没写版本的报价无法核实，留在原页。
- **范围**：模型页、价格榜、场景榜单、热门对比、价格提醒、国内外价差、RSS 和变动链接都用归页后的 slug（`pageSlugOf`）。`data/`、报价 ID、公开接口里报价的 `modelSlug` 不变，不需要迁移。MCP 按接口的 `modelSlug` 分组，还没有按版本区分。
- **旧网址**：官方价移走后没有别的报价的旧名字（`deepseek-flash`）保留页面、接口、徽章和 RSS（`ModelInfo.aliasOf`），不进场景榜单和热门对比；旧收藏、旧筛选和对比链接用报价 ID 找到现在的页面（`resolveModelSlugs`）。页面上提示官方名字现在是哪个版本，并链接过去。
- **注意**：官方价历史按报价 ID 存，换版本前的价格点也会显示在新版本的页面上。
