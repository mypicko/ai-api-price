import { expect, test, type Page } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

/**
 * 打开页面并等待 island 水合完成，避免水合前的点击/输入不生效（DEV §14 #9）。
 * client:visible 的 island（如价格走势图）滚动到视口才水合，首屏以下时不等它们，要用时先滚动过去。
 */
async function gotoHydrated(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('astro-island[ssr]:not([client="visible"])')).toHaveCount(0);
}

const bodyRows = (page: Page) => page.getByTestId("price-table").locator("tbody tr");

test.describe("首页", () => {
  test("加载价格榜和今日变动，没有控制台错误（含 CSP）", async ({ page }) => {
    const errors = collectErrors(page);
    await gotoHydrated(page, "/");
    await expect(page).toHaveTitle(/AI API 价格榜/);
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page.getByTestId("today-changes").locator("> ul > li")).toHaveCount(6);
    // 默认按模型聚合：27 个模型、34 条报价
    await expect(bodyRows(page)).toHaveCount(27);
    await expect(page.getByTestId("result-count")).toHaveText("共 27 个模型 · 34 个报价");
    await expect(page.locator('link[hreflang="en"]')).toHaveAttribute("href", /\/en\/$/);
    await expect(page.locator('meta[http-equiv="content-security-policy"]')).toHaveCount(1);
    // 抓来的文本按纯文本渲染（S5）
    await expect(page.getByText('Llama 3.3 70B <Instruct> & "Free"').first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  test("默认按混合价升序，点击表头切换升序 → 降序 → 默认", async ({ page }) => {
    await gotoHydrated(page, "/");
    const header = page.locator("th", { has: page.getByRole("button", { name: /^输出/ }) });
    await expect(header).toHaveAttribute("aria-sort", "none");
    // 默认排序中免费模型排在付费模型之后
    await expect(bodyRows(page).first()).not.toContainText("免费");
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect(bodyRows(page).first()).toContainText("Claude Opus 4.1");
    await expect(page).toHaveURL(/sort=output&dir=desc/);
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "none");
    await expect(page).toHaveURL(/\/$/);
  });

  test("筛选：搜索、地区、仅免费、厂商，并同步到 URL（按报价视图）", async ({ page }) => {
    await gotoHydrated(page, "/?view=offers");
    await page.getByPlaceholder(/搜索模型/).fill("deepseek v3");
    await expect(bodyRows(page)).toHaveCount(3);
    await expect(page).toHaveURL(/q=deepseek\+v3/);
    await page.getByPlaceholder(/搜索模型/).fill("");
    await page.getByRole("button", { name: "国内" }).click();
    await expect(page.getByTestId("result-count")).toHaveText("共 19 个报价");
    await page.getByLabel("仅免费").check();
    await expect(bodyRows(page)).toHaveCount(2);
    await expect(page).toHaveURL(/region=cn.*free=1/);
    await page.reload();
    await expect(bodyRows(page)).toHaveCount(2);
    await expect(page.getByLabel("仅免费")).toBeChecked();
    await page.goto("/?view=offers&vendor=openai");
    await expect(bodyRows(page)).toHaveCount(4);
    await page.getByTestId("vendor-filter").locator("summary").click();
    await page.getByTestId("vendor-filter").getByLabel("Anthropic").check();
    await expect(bodyRows(page)).toHaveCount(8);
  });

  test("按模型聚合：显示最低价和平台数，可展开各平台报价，可切到按报价", async ({ page }) => {
    const errors = collectErrors(page);
    await gotoHydrated(page, "/");
    await page.getByPlaceholder(/搜索模型/).fill("deepseek v3");
    await expect(bodyRows(page)).toHaveCount(1);
    const count = page.getByTestId("platform-count");
    await expect(count).toHaveText(/3 个平台/);
    await expect(count).toHaveAttribute("aria-expanded", "false");
    await count.click();
    await expect(count).toHaveAttribute("aria-expanded", "true");
    const nested = page.getByTestId("price-table").locator('tbody tr[data-nested="true"]');
    await expect(nested).toHaveCount(3);
    // 展开的子行按价格从低到高，第一条就是代表行的平台
    const bestPlatform = await bodyRows(page).first().locator("td").nth(1).innerText();
    await expect(nested.first()).toContainText(bestPlatform.replace(/\s*3 个平台.*$/s, "").trim());
    await count.click();
    await expect(nested).toHaveCount(0);
    // 切到按报价：3 条
    await page.getByTestId("view-toggle").getByRole("button", { name: "按报价" }).click();
    await expect(page).toHaveURL(/view=offers/);
    await expect(bodyRows(page)).toHaveCount(3);
    await expect(page.getByTestId("result-count")).toHaveText("共 3 个报价");
    // 选定平台后，每个模型显示的就是该平台的价格
    await page.getByTestId("view-toggle").getByRole("button", { name: "按模型" }).click();
    await page.getByLabel("平台", { exact: true }).selectOption({ label: "OpenRouter" });
    await expect(bodyRows(page)).toHaveCount(1);
    await expect(bodyRows(page).first()).toContainText("OpenRouter");
    await expect(page.getByTestId("platform-count")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  test("模型筛选：下拉框盖在表头之上，跟随厂商联动并同步到 URL", async ({ page }) => {
    await gotoHydrated(page, "/");
    const picker = page.getByTestId("model-filter");
    await picker.locator("summary").click();
    // 下拉列表中心点上方的元素必须属于下拉框，而不是被表格的 sticky 表头盖住
    const list = picker.locator("fieldset");
    const box = await list.boundingBox();
    expect(box).not.toBeNull();
    const onTop = await page.evaluate(
      ([x, y]) =>
        document.elementFromPoint(x ?? 0, y ?? 0)?.closest("[data-testid=model-filter]") !== null,
      [(box?.x ?? 0) + 40, (box?.y ?? 0) + 20],
    );
    expect(onTop).toBe(true);
    await picker.getByPlaceholder("输入名称过滤").fill("deepseek");
    await picker.getByLabel(/DeepSeek-V3/).check();
    await expect(page).toHaveURL(/model=deepseek%2Fdeepseek-chat/);
    const count = await bodyRows(page).count();
    expect(count).toBeGreaterThan(0);
    for (const row of await bodyRows(page).all()) await expect(row).toContainText("DeepSeek-V3");
    // 点击外部关闭下拉框
    await page.locator("h1").click();
    await expect(picker).not.toHaveAttribute("open", "");
    // 换成别的厂商时，已选的 DeepSeek 模型被自动清掉
    await page.getByTestId("vendor-filter").locator("summary").click();
    await page.getByTestId("vendor-filter").getByLabel("OpenAI").check();
    await expect(page).not.toHaveURL(/model=/);
    await expect(page).toHaveURL(/vendor=openai/);
  });

  test("币种切换：价格换算，选择保存在 localStorage", async ({ page }) => {
    await page.goto("/?q=gpt-4o");
    const cell = bodyRows(page).first().locator("td").nth(2);
    await expect.poll(() => cell.innerText()).toBe("≈ ¥1.07");
    await page.getByTestId("currency-toggle").getByRole("button", { name: /USD/ }).click();
    await expect.poll(() => cell.innerText()).toBe("$0.150");
    await expect(page.locator("html")).toHaveAttribute("data-currency", "USD");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-currency", "USD");
    await expect.poll(() => cell.innerText()).toBe("$0.150");
  });

  test("语言切换：跳转到英文页并保存偏好", async ({ page }) => {
    // 等交互组件水合后再点：水合前点击只是普通链接跳转，不会保存偏好（偶发失败的原因）
    await gotoHydrated(page, "/calculator/");
    await page.getByTestId("lang-toggle").click();
    await expect(page).toHaveURL(/\/en\/calculator\/$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cost calculator");
    expect(await page.evaluate(() => localStorage.getItem("aipb.lang"))).toBe("en");
    // 英文页默认 USD
    await page.goto("/en/?q=deepseek");
    await expect(page.locator("html")).toHaveAttribute("data-currency", "USD");
  });

  test("暗色模式：切换后加 html.dark，刷新不闪白", async ({ page }) => {
    await gotoHydrated(page, "/");
    await page.getByTestId("theme-toggle").getByRole("button", { name: "深色" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe("rgb(11, 13, 16)");
    await page.reload({ waitUntil: "commit" });
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByTestId("theme-toggle").getByRole("button", { name: "浅色" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });
});

test.describe("其他页面", () => {
  test("计算器：修改用量后重新排名，支持 2k / 1m 写法", async ({ page }) => {
    await gotoHydrated(page, "/calculator/");
    const results = page.getByTestId("calc-results").locator("tbody tr");
    await expect(results).toHaveCount(20);
    await expect(page.getByTestId("calc-usage")).toContainText("6,000 万 tokens");
    await page.getByLabel("每次请求输入 token").fill("1m");
    await expect(page.getByTestId("calc-usage")).toContainText("300 亿 tokens");
    await page.getByLabel("每次请求输入 token").fill("abc");
    await expect(page.getByText("请输入有效的非负数字")).toBeVisible();
    await page.getByLabel("每次请求输入 token").fill("2k");
    await page.getByRole("form", { name: "成本计算器" }).getByText("Anthropic", { exact: true }).click();
    await expect(results).toHaveCount(4);
    // Claude Sonnet 4.5：60M × $3 + 15M × $15 = $405
    await page.getByTestId("currency-toggle").getByRole("button", { name: /USD/ }).click();
    const cost = results.filter({ hasText: "Claude Sonnet 4.5" }).first().locator("td").last();
    await expect.poll(() => cost.innerText()).toBe("$405");
  });

  test("详情页：报价对比、阶梯价、走势图渲染", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/models/deepseek/deepseek-chat/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("DeepSeek-V3");
    await expect(page.getByTestId("offering-row")).toHaveCount(3);
    await page.getByTestId("price-chart").scrollIntoViewIfNeeded();
    await expect(page.locator(".aipb-chart canvas")).toHaveCount(1);
    await expect(page.locator(".aipb-chart .u-legend .u-series")).toHaveCount(7);
    await page.getByRole("button", { name: "30 天" }).click();
    await expect(page.locator(".aipb-chart canvas")).toHaveCount(1);
    await page.goto("/models/alibaba/qwen3-max/");
    await expect(page.getByTestId("tier-table")).toHaveCount(1);
    await page.goto("/models/bytedance/doubao-seed-1.6/");
    await expect(page.getByRole("status").first()).toContainText("官方（8 天前）");
    await expect(page.getByTestId("offering-row").first().getByTestId("stale-tag")).toHaveText("缓存价");
    await page.goto("/models/openai/gpt-5/");
    await expect(page.getByTestId("chart-unchanged")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("变动日志：按类型和厂商筛选", async ({ page }) => {
    await page.goto("/changes/");
    // ChangeLog 是 client:idle，并行跑测试时水合可能晚于第一次 selectOption
    await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
    const items = page.getByTestId("change-log").locator("ol > li");
    const total = await items.count();
    expect(total).toBeGreaterThan(10);
    await page.getByLabel("类型").selectOption("price_down");
    await expect(items.first()).toContainText("降价");
    expect(await items.count()).toBeLessThan(total);
    await page.getByLabel("厂商").selectOption("deepseek");
    await expect(items).toHaveCount(3);
  });

  test("关于页：显示失败的数据源、连续失败次数和隔离区", async ({ page }) => {
    await page.goto("/about/");
    const failed = page.getByTestId("source-health").locator('tr[data-status="failed"]');
    await expect(failed).toContainText("volcengine");
    await expect(failed).toContainText("8");
    await expect(failed).toContainText("E1003");
    await expect(page.getByTestId("quarantine")).toContainText("Qwen Plus");
    const contact = page.getByTestId("about-contact").getByRole("link", { name: "feedback@promptso.top" });
    await expect(contact).toHaveAttribute("href", /^mailto:feedback@promptso\.top\?subject=/);
    await expect(page.getByTestId("footer-contact")).toHaveAttribute("href", /\/about\/#contact$/);
  });

  test("价格榜标签：文本 / 视频 / 图像在同一位置切换，按秒 / 按张计价，同步到 URL", async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoHydrated(page, "/");
    // 导航里不再有单独的视频/图像页
    await expect(page.getByRole("link", { name: "视频/图像" })).toHaveCount(0);
    const tabs = page.getByTestId("board-tabs");
    await expect(tabs.getByRole("tab", { name: /^文本模型/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await tabs.getByRole("tab", { name: /^视频/ }).click();
    await expect(page).toHaveURL(/\/\?kind=video$/);
    const table = page.getByTestId("media-table");
    await expect(table).toHaveAttribute("data-kind", "video");
    await expect(page.getByTestId("price-table")).toHaveCount(0);
    await expect(table.locator("tbody tr")).toHaveCount(5);
    await expect(table.locator("thead")).toContainText("每秒");
    const h3 = table.locator('tr[data-id="official:minimax/minimax-h3"]');
    await expect(h3).toContainText("MiniMax-H3");
    await expect(h3).toContainText("768p");
    await expect(h3).toContainText("2k");
    await page.getByRole("button", { name: "$ USD" }).click();
    // 列：厂商 · 平台 · 每秒 …
    await expect(h3.locator("td").nth(1)).toHaveText("官方");
    await expect(h3.locator("td").nth(2).locator(".cur-USD")).toHaveText("$0.0800");
    await expect(h3.locator("td").nth(2).locator(".cur-CNY")).toBeHidden();
    // 默认按每秒价格升序
    await expect(table.locator("tbody tr").first()).toContainText("MiniMax-H3");
    await tabs.getByRole("tab", { name: /^图像/ }).click();
    await expect(page).toHaveURL(/kind=image/);
    await expect(table).toHaveAttribute("data-kind", "image");
    await expect(table.locator("thead")).toContainText("每张");
    await expect(table.locator("tbody tr")).toHaveCount(5);
    await page.getByPlaceholder("搜索模型或厂商").fill("stability");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await page.reload();
    await expect(tabs.getByRole("tab", { name: /^图像/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByPlaceholder("搜索模型或厂商")).toHaveValue("stability");
    // 切回文本：关键字保留，视频/图像的参数清掉
    await tabs.getByRole("tab", { name: /^文本模型/ }).click();
    await expect(page).toHaveURL(/\/\?q=stability$/);
    await expect(page.getByTestId("price-table")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  test("编程套餐：月费、额度价值、回本次数（固定按典型用量计算）", async ({ page }) => {
    const errors = collectErrors(page);
    // 旧链接里的单次用量参数会被忽略并清掉
    await gotoHydrated(page, "/?kind=plans&in=5000&cache=10");
    const tabs = page.getByTestId("board-tabs");
    await expect(tabs.getByRole("tab", { name: /^Coding Plan/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const table = page.getByTestId("plans-table");
    await expect(table.locator("tbody tr")).toHaveCount(4);
    const pro = table.locator('tr[data-id="copilot-pro"]');
    await expect(pro).toContainText("×1.50");
    const cell = pro.getByTestId("break-even");
    await expect(cell).toContainText(/每月 [\d,]+ 次/);
    // 没有公开额度的套餐如实标注
    await expect(table.locator('tr[data-id="glm-unknown"]')).toContainText("官方未公开具体额度");
    // 单次用量输入区已移除，说明文字写明了假设
    await expect(page.getByTestId("plan-assumptions")).toHaveCount(0);
    await expect(page.getByText(/输入 3 万 tokens、输出 1,500 tokens、缓存命中 80%/)).toBeVisible();
    await expect(page).not.toHaveURL(/in=|cache=/);
    await page.reload();
    await expect(cell).toContainText(/每月 [\d,]+ 次/);
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  test("编程套餐筛选：关键字、地区、只看公开额度、排序，并同步到 URL", async ({ page }) => {
    await gotoHydrated(page, "/?kind=plans");
    const table = page.getByTestId("plans-table");
    const filters = page.getByTestId("plan-filters");
    const ids = () =>
      table.locator("tbody tr").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-id")));
    await expect(page.getByTestId("plan-count")).toHaveText("共 4 个套餐");
    await filters.getByPlaceholder(/搜索套餐/).fill("copilot");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(page).toHaveURL(/q=copilot/);
    await filters.getByPlaceholder(/搜索套餐/).fill("");
    await filters.getByRole("button", { name: "国内" }).click();
    await expect(page).toHaveURL(/region=cn/);
    expect(await ids()).toEqual(["glm-lite", "glm-unknown"]);
    await filters.getByLabel("只看公开额度").check();
    expect(await ids()).toEqual(["glm-lite"]);
    await expect(page).toHaveURL(/quota=published/);
    await filters.getByRole("button", { name: "全部" }).click();
    await filters.getByLabel("排序").selectOption({ label: "额度价值从高到低" });
    await expect(page).toHaveURL(/psort=credits/);
    expect((await ids()).slice(0, 2)).toEqual(["copilot-max", "copilot-pro"]);
    await page.reload();
    await expect(filters.getByLabel("只看公开额度")).toBeChecked();
    await expect(filters.getByLabel("排序")).toHaveValue("credits");
    expect((await ids()).slice(0, 2)).toEqual(["copilot-max", "copilot-pro"]);
    // 没有结果时可以一键重置
    await filters.getByPlaceholder(/搜索套餐/).fill("不存在的套餐");
    await page.getByRole("button", { name: "清除筛选" }).click();
    await expect(page.getByTestId("plan-count")).toHaveText("共 4 个套餐");
  });

  test("纠错与提交报价：链接到 GitHub Issue 表单并预填字段", async ({ page }) => {
    await page.goto("/models/deepseek/deepseek-chat/");
    const report = page.getByTestId("offering-compare").getByTestId("report-price").first();
    const href = await report.getAttribute("href");
    const url = new URL(href ?? "");
    expect(url.pathname).toMatch(/\/issues\/new$/);
    expect(url.searchParams.get("template")).toBe("price-correction.yml");
    expect(url.searchParams.get("title")).toMatch(/^\[纠错\] /);
    expect(url.searchParams.get("current")).toMatch(/每百万 tokens/);
    expect(url.searchParams.get("evidence")).toMatch(/^https:\/\//);
    expect(url.searchParams.get("page")).toContain("/models/deepseek/deepseek-chat/");
    await expect(report).toHaveAttribute("target", "_blank");
    // 页脚：提交报价
    const submit = await page.getByTestId("submit-price").getAttribute("href");
    expect(submit).toMatch(/issues\/new\?template=submit-price\.yml$/);
    // 编程套餐表每行都有纠错
    await gotoHydrated(page, "/?kind=plans");
    const planReport = page.locator('tr[data-id="copilot-pro"]').getByTestId("report-plan");
    const planUrl = new URL((await planReport.getAttribute("href")) ?? "");
    expect(planUrl.searchParams.get("item")).toBe("GitHub Copilot · Pro");
    expect(planUrl.searchParams.get("current")).toBe("$10.00/月");
    expect(planUrl.searchParams.get("page")).toContain("kind=plans");
  });

  test("编程套餐独立页：要点、表格可筛选、问答，首页标签和导航都能进入", async ({ page }) => {
    const errors = collectErrors(page);
    await gotoHydrated(page, "/?kind=plans");
    await page.getByTestId("plans-full-page").click();
    await expect(page).toHaveURL(/\/plans\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("AI Coding Plan 价格对比");
    const summary = page.getByTestId("plans-summary");
    await expect(summary).toContainText("2 家 · 4 个");
    await expect(summary).toContainText("智谱 GLM Coding Plan Lite");
    await expect(summary).toContainText("GitHub Copilot Pro");
    await expect(page.getByTestId("plans-full-page")).toHaveCount(0);
    const table = page.getByTestId("plans-table");
    await expect(table.locator("tbody tr")).toHaveCount(4);
    const promo = page.locator('tr[data-id="glm-lite"]');
    await expect(promo).toContainText("推广");
    await expect(promo.getByTestId("plan-affiliate")).toHaveAttribute("href", /\/go\/s-zhipu\/$/);
    await expect(promo.getByTestId("plan-affiliate")).toHaveAttribute("rel", /sponsored/);
    await expect(page.locator('tr[data-id="copilot-pro"]').getByTestId("plan-affiliate")).toHaveCount(0);
    await page.getByTestId("plan-filters").getByPlaceholder(/搜索套餐/).fill("copilot");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(page).toHaveURL(/\/plans\/\?q=copilot/);
    const planUrl = new URL(
      (await page.locator('tr[data-id="copilot-pro"]').getByTestId("report-plan").getAttribute("href")) ?? "",
    );
    expect(planUrl.searchParams.get("page")).toMatch(/\/plans\/$/);
    await expect(page.getByTestId("plans-faq").locator("h3")).toHaveCount(4);
    await page.goto("/en/plans/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("AI Coding Plan Price Comparison");
    await expect(page.getByRole("navigation").getByRole("link", { name: "Coding plans" })).toHaveAttribute(
      "href",
      /\/en\/plans\/$/,
    );
    expect(errors).toEqual([]);
  });

  test("国内外价差：首页榜单和模型详情页说明，方向用文字和箭头标出", async ({ page }) => {
    await page.goto("/");
    const board = page.getByTestId("gap-board");
    await expect(board.locator("li")).toHaveCount(3);
    await expect(board.getByTestId("gap-badge").first()).toHaveText(
      /^[▼▲]国内(便宜|贵) \d+(\.\d)?%$/,
    );
    await page.goto("/models/deepseek/deepseek-chat/");
    const note = page.getByTestId("gap-note");
    await expect(note).toContainText("OpenRouter");
    await expect(note.getByTestId("gap-badge")).toHaveText(/国内(便宜|贵)/);
    // 没有国内价的国际模型不显示
    await page.goto("/models/openai/gpt-5/");
    await expect(page.getByTestId("gap-note")).toHaveCount(0);
  });

  test("国内外对比页：首页「查看全部」进入，列出全部可比模型，有统计、价差和英文版", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByTestId("gap-view-all").click();
    await expect(page).toHaveURL(/\/cn-vs-intl\/$/);
    await expect(page.locator("h1")).toContainText("国内 vs 海外");
    await expect(page.getByTestId("cn-intl-row")).toHaveCount(3);
    await expect(page.getByTestId("cn-intl-table").getByTestId("gap-badge").first()).toHaveText(
      /国内(便宜|贵)/,
    );
    await page.goto("/en/cn-vs-intl/");
    await expect(page.locator("h1")).toContainText("China vs. overseas");
  });

  test("场景榜单：导航进入入口页，进入国产榜按价格排序，免费榜显示免费，有英文版", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("link", { name: "榜单" })
      .click();
    await expect(page).toHaveURL(/\/best\/$/);
    await expect(page.getByTestId("best-card")).toHaveCount(5);
    await page.getByRole("link", { name: "国产大模型", exact: true }).click();
    await expect(page).toHaveURL(/\/best\/chinese\/$/);
    await expect(page.locator("h1")).toContainText("国产大模型");
    const rows = page.getByTestId("best-row");
    expect(await rows.count()).toBeGreaterThan(3);
    await expect(rows.first()).toContainText("1");
    await rows.first().getByRole("link").click();
    await expect(page).toHaveURL(/\/models\/[^/]+\/[^/]+\/$/);
    await page.goto("/best/free/");
    await expect(page.getByTestId("best-row").first()).toContainText("免费");
    await page.goto("/en/best/long-context/");
    await expect(page.locator("h1")).toContainText("million-token");
  });

  test("模型两两对比：入口页进入对比页，有结论、参数表、月成本、去哪买和常见问题；模型页有入口；有英文版", async ({
    page,
  }) => {
    await page.goto("/vs/");
    await expect(page.locator("h1")).toContainText("两两对比");
    const popular = page.getByTestId("vs-popular");
    expect(await popular.count()).toBeGreaterThan(3);
    await popular.first().click();
    await expect(page).toHaveURL(/\/vs\/[a-z0-9.-]+-vs-[a-z0-9.-]+\/$/);
    await expect(page.locator("h1")).toContainText(" vs ");
    await expect(page.getByTestId("vs-verdict")).toContainText("按各平台最低价算");
    await expect(page.getByTestId("vs-cost").locator("tbody tr")).toHaveCount(3);
    await expect(page.getByTestId("vs-where")).toHaveCount(2);
    await expect(page.getByTestId("vs-faq").locator("dt")).toHaveCount(4);
    await page.getByTestId("vs-compare-tool").click();
    await expect(page).toHaveURL(/\/compare\/\?m=/);
    await page.goto("/models/openai/gpt-5/");
    const nav = page.getByTestId("model-vs");
    await expect(nav).toBeVisible();
    await nav.getByRole("link").first().click();
    await expect(page).toHaveURL(/\/vs\/.*gpt-5.*\/$/);
    await page.goto("/en/vs/");
    await expect(page.locator("h1")).toContainText("Head to Head");
  });

  test("价格提醒：收藏模型的价格和快照不同时页面顶部提示，点知道了后不再提示；提醒页能添加模型并下载 OPML", async ({
    page,
  }) => {
    await gotoHydrated(page, "/alerts/");
    await expect(page.getByTestId("alerts-empty")).toBeVisible();
    await page.getByTestId("alerts-search").fill("gpt-5");
    await page.getByTestId("alerts-suggestion").first().click();
    await expect(page.getByTestId("alerts-list").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("alerts-list")).toContainText("/rss.xml");
    const download = page.waitForEvent("download");
    await page.getByTestId("alerts-opml").click();
    expect((await download).suggestedFilename()).toBe("ai-api-price-alerts.opml");

    const slug = await page.evaluate(
      () => (JSON.parse(localStorage.getItem("aipb.favorites") ?? "[]") as string[])[0],
    );
    // 伪造一份旧快照：价格比现在高很多
    await page.evaluate((s) => {
      localStorage.setItem(
        "aipb.alerts",
        JSON.stringify({ prices: { [s as string]: 999 }, at: "2026-01-01T00:00:00Z" }),
      );
    }, slug);
    await page.goto("/");
    const banner = page.getByTestId("price-alert");
    await expect(banner).toContainText("价格有变动");
    await expect(banner).toContainText("↓");
    await page.getByTestId("price-alert-dismiss").click();
    await expect(banner).toHaveCount(0);
    await page.reload();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("price-alert")).toHaveCount(0);
  });

  test("单个模型的 RSS：详情页有订阅入口，订阅源只含该模型的变动", async ({ page, request }) => {
    await page.goto("/models/alibaba/qwen3-max/");
    const link = page.getByTestId("model-rss");
    await expect(link).toHaveAttribute("href", /\/models\/alibaba\/qwen3-max\/rss\.xml$/);
    await expect(
      page.locator('head link[rel="alternate"][type="application/rss+xml"]'),
    ).toHaveCount(2);
    const res = await request.get((await link.getAttribute("href")) ?? "");
    expect(res.ok()).toBe(true);
    expect(res.headers()["content-type"]).toContain("xml");
    const xml = await res.text();
    expect(xml).toContain("价格变动 · AI API 价格榜</title>");
    expect((xml.match(/<item>/g) ?? []).length).toBe(3);
    const en = await request.get("/en/models/alibaba/qwen3-max/rss.xml");
    expect(await en.text()).toContain("price changes · AI API Price Board");
  });

  test("首页全量数据单独加载：data/board.json 到达后去掉「正在加载」提示", async ({
    page,
    request,
  }) => {
    await gotoHydrated(page, "/");
    await expect(page.getByTestId("board-partial")).toHaveCount(0);
    const res = await request.get("/data/board.json");
    expect(res.ok()).toBe(true);
    const body = (await res.json()) as { packedRows: { count: number } };
    expect(body.packedRows.count).toBe(34);
    // 下拉框的选项只在展开时渲染
    await expect(page.getByTestId("vendor-filter").locator("input[type=checkbox]")).toHaveCount(0);
  });

  test("收藏：星标保存在本机，「只看收藏」只显示收藏的模型", async ({ page }) => {
    await gotoHydrated(page, "/");
    await expect(page.getByTestId("fav-only")).not.toBeChecked();
    const first = bodyRows(page).first();
    const star = first.getByTestId("fav-toggle");
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("fav-only").check();
    await expect(bodyRows(page)).toHaveCount(1);
    await page.reload();
    await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
    await expect(bodyRows(page).first().getByTestId("fav-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByText("只看收藏（1）")).toBeVisible();
  });

  test("对比：勾选 2 个模型后从对比栏进入对比页，链接可分享，最多 4 个", async ({
    page,
    browser,
  }) => {
    await gotoHydrated(page, "/");
    const checks = bodyRows(page).getByTestId("compare-toggle");
    await checks.nth(0).check();
    await expect(page.getByTestId("compare-tray")).toContainText("至少选 2 个模型");
    await checks.nth(1).check();
    await checks.nth(2).check();
    await checks.nth(3).check();
    await expect(checks.nth(4)).toBeDisabled();
    await checks.nth(3).uncheck();
    await checks.nth(2).uncheck();
    await page.getByTestId("compare-go").click();
    await expect(page).toHaveURL(/\/compare\/\?m=/);
    const table = page.getByTestId("compare-table");
    await expect(table.locator("thead th")).toHaveCount(3);
    await expect(table).toContainText("最低输入价");
    await expect(table).toContainText("平台数");
    // 分享出去的链接在没有本机记录的浏览器里也能打开
    const shared = page.url();
    const fresh = await browser.newContext({ baseURL: test.info().project.use.baseURL ?? "" });
    const other = await fresh.newPage();
    await other.goto(shared);
    await expect(other.getByTestId("compare-table").locator("thead th")).toHaveCount(3);
    await fresh.close();
    // 移出一个后地址栏同步
    await table
      .getByRole("button", { name: /移出对比/ })
      .first()
      .click();
    await expect(table.locator("thead th")).toHaveCount(2);
    await expect(page).toHaveURL(/\?m=[^,]+$/);
  });

  test("对比页：没有选择时给出引导；不存在的模型单独提示", async ({ page }) => {
    await gotoHydrated(page, "/compare/");
    await expect(page.getByTestId("compare-empty")).toBeVisible();
    await gotoHydrated(page, "/compare/?m=alibaba/qwen3-max,nobody/none");
    await expect(page.getByTestId("compare-missing")).toContainText("nobody/none");
    await expect(page.getByTestId("compare-table").locator("thead th")).toHaveCount(2);
  });

  test("模型页：收藏、加入对比，够 2 个时出现「去对比」", async ({ page }) => {
    await gotoHydrated(page, "/models/alibaba/qwen3-max/");
    await page.getByTestId("model-fav").click();
    await expect(page.getByTestId("model-fav")).toHaveText("★ 已收藏");
    await page.getByTestId("model-compare").click();
    await expect(page.getByTestId("model-go-compare")).toHaveCount(0);
    await gotoHydrated(page, "/");
    await bodyRows(page).locator("[data-testid=compare-toggle]:not(:checked)").first().check();
    await expect(page.getByTestId("compare-tray").locator("li")).toHaveCount(2);
    await gotoHydrated(page, "/models/alibaba/qwen3-max/");
    await expect(page.getByTestId("model-go-compare")).toHaveText("去对比（2）");
  });

  test("分享卡片：模型页有专属分享图，其他页面用全站分享图，图片是 1200×630 PNG", async ({
    page,
    request,
  }) => {
    await page.goto("/models/alibaba/qwen3-max/");
    const image = page.locator('meta[property="og:image"]');
    await expect(image).toHaveAttribute("content", /\/og\/models\/alibaba\/qwen3-max\.png$/);
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
    const res = await request.get(new URL((await image.getAttribute("content")) ?? "").pathname);
    expect(res.headers()["content-type"]).toContain("image/png");
    const png = await res.body();
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    await page.goto("/en/changes/");
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      /\/en\/og\/site\.png$/,
    );
    expect((await request.get("/en/og/site.png")).ok()).toBe(true);
  });

  test("视频/图像变动并入变动页；旧的 /media/ 链接跳转到价格榜视频标签", async ({ page }) => {
    await page.goto("/changes/");
    await expect(page.getByTestId("media-changes")).toContainText("MiniMax-H3");
    await page.goto("/media/");
    await expect(page).toHaveURL(/\/\?kind=video$/);
    await expect(page.getByTestId("media-table")).toHaveAttribute("data-kind", "video");
    await page.goto("/en/media/");
    await expect(page).toHaveURL(/\/en\/\?kind=video$/);
  });

  test("视频/图像不进入文本价格榜和计算器", async ({ page }) => {
    await gotoHydrated(page, "/");
    await expect(page.getByTestId("price-table")).not.toContainText("MiniMax-H3");
    await gotoHydrated(page, "/en/?kind=video");
    await expect(page.getByTestId("media-table").locator("thead")).toContainText("Per second");
  });

  test("统一搜索：文本标签下命中视频/图像模型时给出入口，点击切换标签并带上关键字", async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await gotoHydrated(page, "/");
    await expect(page.getByTestId("media-matches")).toHaveCount(0);
    await page.getByPlaceholder(/搜索模型/).fill("MiniMax H3");
    const matches = page.getByTestId("media-matches");
    await expect(matches).toContainText("2 个报价匹配「MiniMax H3」");
    await expect(matches).toContainText("MiniMax-H3");
    await expect(matches).toContainText("/秒");
    await expect(page.getByTestId("price-table")).not.toContainText("MiniMax-H3");
    await matches.getByRole("link", { name: /查看全部/ }).click();
    await expect(page).toHaveURL(/\/\?kind=video&q=MiniMax\+H3$/);
    await expect(
      page.getByTestId("board-tabs").getByRole("tab", { name: /^视频/ }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByPlaceholder("搜索模型或厂商")).toHaveValue("MiniMax H3");
    const table = page.getByTestId("media-table");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await page.getByPlaceholder("搜索模型或厂商").fill("");
    await expect(page).toHaveURL(/\/\?kind=video$/);
    await gotoHydrated(page, "/en/");
    await page.getByPlaceholder(/Search models/).fill("flux");
    await page
      .getByTestId("media-matches")
      .getByRole("link", { name: /View all/ })
      .click();
    await expect(page).toHaveURL(/\/en\/\?kind=image&q=flux$/);
    await expect(page.getByTestId("media-table")).toHaveAttribute("data-kind", "image");
    expect(errors).toEqual([]);
  });

  test("404 页面", async ({ page }) => {
    const res = await page.goto("/models/nope/nope/");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("页面不存在");
  });
});

const TOPIC_PAGES = [
  ["under-50", "50 元以内的 AI Coding Plan"],
  ["under-140", "20 美元能买什么 AI Coding Plan"],
  ["china", "国内 AI Coding Plan 买谁家"],
  ["claude-code", "Claude Code 能接哪些国产 Coding Plan"],
  ["plan-or-api", "AI 编程：买套餐还是按量付费"],
] as const;

test.describe("编程套餐专题", () => {
  test("编程套餐专题：套餐页进入，结论、推荐、推广标记和来源", async ({ page, request }) => {
    await page.goto("/plans/");
    const links = page.getByTestId("topic-links").getByRole("link");
    await expect(links).toHaveCount(5);
    await links.filter({ hasText: "50 元以内" }).click();
    await expect(page).toHaveURL(/\/plans\/under-50\/$/);
    const conclusion = page.getByTestId("topic-conclusion");
    await expect(conclusion).toContainText("本站收录 1 个");
    await expect(conclusion).toContainText("Lite");
    await expect(page.getByTestId("topic-picks")).toContainText("最便宜");
    await expect(page.getByTestId("topic-picks")).toContainText("先别急着买");
    await expect(page.getByTestId("topic-picks")).toContainText(/次（按 .+ 官方价）/);
    await expect(page.getByTestId("topic-refund")).toContainText("不支持退款");
    await expect(page.getByTestId("topic-links").getByRole("link")).toHaveCount(5);
    const affiliate = page
      .getByTestId("topic-table")
      .locator('tr[data-id="glm-lite"]')
      .getByRole("link", { name: "去官网订阅" });
    await expect(affiliate).toHaveAttribute("href", "/go/s-zhipu/?from=plans-under-50");
    await expect(affiliate).toHaveAttribute("rel", /sponsored/);
    const target = async (url: string) => {
      const res = await request.get(url);
      expect(res.status()).toBe(200);
      return /http-equiv="refresh" content="([^"]+)"/.exec(await res.text())?.[1];
    };
    const tagged = await target("/go/s-zhipu/?from=plans-under-50");
    expect(tagged).toBeDefined();
    expect(tagged).toBe(await target("/go/s-zhipu/"));
    await page.goto("/en/plans/");
    await expect(page.getByTestId("topic-links")).toHaveCount(0);
  });

  test("编程套餐专题：接入文档、美元套餐折合价和退订缺失提示", async ({ page }) => {
    await page.goto("/plans/claude-code/");
    const glm = page.getByTestId("topic-table").locator('tr[data-id="glm-lite"]');
    await expect(glm.getByRole("link", { name: "接入文档" })).toHaveAttribute(
      "href",
      "https://docs.bigmodel.cn/cn/coding-plan/overview",
    );
    const missing = "没列出的，是我们还没有整理到官方退订说明。";
    await expect(page.getByTestId("topic-refund")).not.toContainText(missing);
    await page.goto("/plans/under-140/");
    const copilot = page.getByTestId("topic-table").locator('tr[data-id="copilot-pro"]');
    await expect(copilot).toContainText("$10.00");
    await expect(copilot).toContainText(/≈ ¥\d/);
    await expect(page.getByTestId("topic-refund")).toContainText(missing);
    await expect(page.getByText("价格按原币种显示，美元套餐附折合人民币。")).toBeVisible();
  });

  test("编程套餐专题：英文偏好的读者留在中文页", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("aipb.lang", "en"));
    await gotoHydrated(page, "/plans/china/");
    await expect(page).toHaveURL(/\/plans\/china\/$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page.locator("html")).not.toHaveAttribute("data-alt-href");
    await expect(page.locator('link[hreflang="en"]')).toHaveCount(0);
    await expect(page.locator('link[hreflang="zh-CN"]')).toHaveCount(1);
    await expect(page.locator('link[hreflang="x-default"]')).toHaveCount(1);
    await expect(page.getByTestId("lang-toggle")).toHaveAttribute("href", "/en/plans/");
  });

  test.describe("关闭 JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("编程套餐专题：关闭 JavaScript 也能看", async ({ page }) => {
      for (const [id, title] of TOPIC_PAGES) {
        const res = await page.goto(`/plans/${id}/`);
        expect(res?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
        await expect(page.getByTestId("topic-table")).toBeVisible();
      }
    });
  });

  test("@mobile 编程套餐专题不用横向滚动", async ({ page }) => {
    for (const [id] of TOPIC_PAGES) {
      await page.goto(`/plans/${id}/`);
      const overflow = await page.getByTestId("topic-table").evaluate((el) => {
        const root = document.documentElement;
        const box = el.parentElement;
        return [
          root.scrollWidth - root.clientWidth,
          box ? box.scrollWidth - box.clientWidth : -1,
        ];
      });
      expect(overflow).toEqual([0, 0]);
    }
  });
});

test.describe("手机 375px @mobile", () => {
  test("表格第一列固定，其余列横向滚动；筛选收进抽屉 @mobile", async ({ page }) => {
    await gotoHydrated(page, "/");
    const scroll = page.getByTestId("table-scroll");
    const overflow = await scroll.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(overflow).toBe(true);
    const firstCell = bodyRows(page).first().locator("th");
    const before = await firstCell.boundingBox();
    await scroll.evaluate((el) => el.scrollBy(200, 0));
    const after = await firstCell.boundingBox();
    expect(after?.x).toBe(before?.x);
    await expect(page.getByLabel("仅免费")).toBeHidden();
    await page.getByRole("button", { name: "筛选" }).click();
    await expect(page.getByLabel("仅免费")).toBeVisible();
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(pageOverflow).toBe(false);
  });

  for (const width of [360, 375]) {
    for (const [path, testId] of [
      ["/calculator/", "calc-results"],
      ["/en/calculator/", "calc-results"],
      ["/cn-vs-intl/", "cn-intl-table"],
      ["/en/cn-vs-intl/", "cn-intl-table"],
      ["/plans/", "plans-table"],
      ["/en/plans/", "plans-table"],
      ["/models/deepseek/deepseek-chat/", "offering-compare"],
      ["/en/models/deepseek/deepseek-chat/", "offering-compare"],
    ] as const) {
      test(`${path} 宽 ${width}px：表格不用横向滚动就能看全 @mobile`, async ({ page }) => {
        await page.setViewportSize({ width, height: 812 });
        await page.goto(path);
        const table = page.getByTestId(testId);
        await expect(table).toBeVisible();
        const hidden = await table.evaluate((el) => {
          const box = el.parentElement;
          return box ? box.scrollWidth - box.clientWidth : -1;
        });
        expect(hidden).toBe(0);
      });
    }
  }

  test("手机端保留关键信息：平台、价差、套餐各项名称 @mobile", async ({ page }) => {
    await page.goto("/calculator/");
    const first = page.getByTestId("calc-results").locator("tbody tr").first();
    await expect(first.locator("th > div")).toBeVisible();
    await page.goto("/cn-vs-intl/");
    await expect(page.getByTestId("cn-intl-row").first().getByTestId("gap-badge").first()).toBeVisible();
    await page.goto("/plans/");
    const card = page.locator('tr[data-id="copilot-pro"]');
    for (const label of ["月费", "额度", "回本次数", "额度价值", "来源"]) {
      await expect(card.getByText(label, { exact: true })).toBeVisible();
    }
  });

  test("模型详情页报价表：手机上每个平台下面有上下文、更新时间、来源和纠错 @mobile", async ({
    page,
  }) => {
    await page.goto("/models/deepseek/deepseek-chat/");
    const detail = page.getByTestId("offering-detail").first();
    await expect(detail).toContainText("上下文");
    await expect(detail.locator("time")).toBeVisible();
    await expect(detail.getByRole("link", { name: "查看定价页" })).toBeVisible();
    await expect(detail.getByRole("link", { name: "纠错" })).toBeVisible();
  });
});

for (const device of ["桌面", "手机 @mobile"]) {
  test(`顶部导航：编程套餐紧跟价格榜并保持高亮 · ${device}`, async ({ page }) => {
    await page.goto("/");
    const links = page.locator("header nav a");
    const plans = links.nth(1);
    await expect(links.first()).toHaveText("价格榜");
    await expect(links.first()).toHaveAttribute("aria-current", "page");
    await expect(plans).toHaveText("Coding Plan");
    await expect(plans).toBeInViewport({ ratio: 1 });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(plans).toHaveCSS(
        "background-color",
        theme === "dark" ? "rgb(23, 37, 84)" : "rgb(239, 246, 255)",
      );
    }
    await plans.click();
    await expect(plans).toHaveAttribute("aria-current", "page");
    await expect(page.locator("header nav [aria-current=page]")).toHaveCount(1);
  });
}
