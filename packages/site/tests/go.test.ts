import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { robotsResponse } from "../src/lib/endpoints";
import {
  AffiliateConfigError,
  baseDomain,
  goHref,
  goKey,
  goRel,
  goTarget,
  goTargets,
  planGoHref,
  showAffiliateNotice,
} from "../src/lib/go";
import { loadAffiliates, loadPlans, type SiteData } from "../src/lib/load-data";
import { toPlanRows } from "../src/lib/plans";
import { buildSiteModel } from "../src/lib/site-model";
import { fixtureData, fixtureModel, NOW, REPO_ROOT } from "./helpers";

const model = fixtureModel();

describe("站外跳转页 /go/<key>/（点击统计）", () => {
  it("官方报价按厂商分，第三方平台按平台分", () => {
    expect(goKey({ platform: "official", vendor: "deepseek" })).toBe("v-deepseek");
    expect(goKey({ platform: "official-cn", vendor: "deepseek" })).toBe("v-deepseek");
    expect(goKey({ platform: "openrouter", vendor: "deepseek" })).toBe("p-openrouter");
  });

  it("厂商跳到定价页（没有就跳官网），平台同理；没有地址的不生成", () => {
    const targets = goTargets(model);
    const keys = targets.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const [id, vendor] of model.vendors) {
      const target = targets.find((t) => t.key === `v-${id}`);
      expect(target?.url).toBe(vendor.pricingUrl ?? vendor.website);
    }
    for (const [id, platform] of model.platforms) {
      const target = targets.find((t) => t.key === `p-${id}`);
      if (platform.category === "official" || id.startsWith("official"))
        expect(target).toBeUndefined();
      else expect(target?.url ?? null).toBe(platform.pricingUrl ?? platform.website ?? null);
    }
    for (const t of targets) expect(t.url).toMatch(/^https?:\/\//);
  });

  it("goHref：有跳转目标时返回带 base 的站内路径，否则 null", () => {
    const vendor = [...model.vendors.keys()][0] ?? "";
    expect(goHref(model, "/x/", { platform: "official", vendor })).toBe(`/x/go/v-${vendor}/`);
    expect(goHref(model, "/x/", { platform: "no-such-platform", vendor })).toBeNull();
  });

  it("robots.txt 不让搜索引擎抓取跳转页", async () => {
    expect(await robotsResponse(new URL("https://a.github.io")).text()).toContain("Disallow: /go/");
    expect(await robotsResponse(new URL("https://a.github.io")).text()).toContain(
      "Disallow: /api/",
    );
  });
});

describe("推广链接（DEV §3.36）", () => {
  const withAffiliates = (affiliates: SiteData["affiliates"]) =>
    buildSiteModel({ ...fixtureData(), affiliates }, NOW);

  it("配置了推广链接才在每页顶部显示佣金披露", () => {
    expect(showAffiliateNotice(withAffiliates([]))).toBe(false);
    expect(
      showAffiliateNotice(
        withAffiliates([
          { key: "p-siliconflow", url: "https://cloud.siliconflow.cn/i/abc", program: "SF" },
        ]),
      ),
    ).toBe(true);
  });

  it("主域名：两段式后缀取三段", () => {
    expect(baseDomain("cloud.siliconflow.cn")).toBe("siliconflow.cn");
    expect(baseDomain("www.example.com.cn")).toBe("example.com.cn");
    expect(baseDomain("OpenRouter.ai.")).toBe("openrouter.ai");
  });

  it("配置了推广链接的改跳推广地址并标记 sponsored，rel 加 sponsored；其它不变", () => {
    const m = withAffiliates([
      { key: "p-siliconflow", url: "https://cloud.siliconflow.cn/i/abc", program: "SF 邀请" },
    ]);
    const sf = goTargets(m).find((t) => t.key === "p-siliconflow");
    expect(sf).toMatchObject({
      url: "https://cloud.siliconflow.cn/i/abc",
      sponsored: true,
      program: "SF 邀请",
    });
    const or = goTarget(m, { platform: "openrouter", vendor: "x" });
    expect(or?.sponsored).toBe(false);
    expect(goRel(sf ?? null)).toBe("noopener nofollow sponsored");
    expect(goRel(or)).toBe("noopener nofollow");
    expect(goRel(null)).toBe("noopener nofollow");
    expect(goTargets(model).every((t) => !t.sponsored)).toBe(true);
  });

  it("域名和官网对不上时构建失败；在 hosts 里显式允许就可以", () => {
    const bad = withAffiliates([
      { key: "p-openrouter", url: "https://evil.example/ref", program: "x" },
    ]);
    expect(() => goTargets(bad)).toThrow(AffiliateConfigError);
    expect(() => goTargets(bad)).toThrow(/evil\.example/);
    const ok = withAffiliates([
      {
        key: "p-openrouter",
        url: "https://track.partner.io/r?x=1",
        program: "x",
        hosts: ["track.partner.io"],
      },
    ]);
    expect(goTarget(ok, { platform: "openrouter", vendor: "x" })?.url).toBe(
      "https://track.partner.io/r?x=1",
    );
  });

  it("key 不存在或重复时构建失败", () => {
    expect(() =>
      goTargets(withAffiliates([{ key: "p-nope", url: "https://nope.com", program: "x" }])),
    ).toThrow(/p-nope/);
    const dup = { key: "p-openrouter", url: "https://openrouter.ai/?ref=a", program: "x" };
    expect(() => goTargets(withAffiliates([dup, dup]))).toThrow(/重复/);
  });

  it("编程套餐：只有配置了推广链接的提供方才生成跳转页，表格行带上跳转路径", () => {
    const plans = loadPlans(join(__dirname, "fixtures", "plans"));
    const build = (affiliates: SiteData["affiliates"]) =>
      buildSiteModel({ ...fixtureData(), plans, affiliates }, NOW);
    const none = build([]);
    expect(goTargets(none).some((t) => t.key.startsWith("s-"))).toBe(false);
    expect(planGoHref(none, "/x/", "zhipu")).toBeNull();

    const source = plans.find((f) => f.provider.id === "zhipu")?.sourceUrl ?? "";
    const url = `${new URL(source).origin}/?ref=a`;
    const m = build([{ key: "s-zhipu", url, program: "x" }]);
    expect(goTargets(m).find((t) => t.key === "s-zhipu")).toMatchObject({ url, sponsored: true });
    const rows = toPlanRows(m, plans, "zh", "/x/");
    for (const r of rows)
      expect(r.affiliateHref).toBe(r.providerId === "zhipu" ? "/x/go/s-zhipu/" : null);
    expect(rows.map((r) => r.id)).toEqual(toPlanRows(none, plans, "zh").map((r) => r.id));

    const bad = build([{ key: "s-zhipu", url: "https://evil.example/", program: "x" }]);
    expect(() => goTargets(bad)).toThrow(/evil\.example/);
    expect(() => goTargets(build([{ key: "s-nope", url, program: "x" }]))).toThrow(/s-nope/);
  });

  it("配置文件：不存在为空；空列表 / null 为空；格式不对报错（只收 https）", () => {
    const dir = mkdtempSync(join(tmpdir(), "aff-"));
    expect(loadAffiliates(join(dir, "none.yaml"))).toEqual([]);
    expect(loadAffiliates(undefined)).toEqual([]);
    const file = join(dir, "a.yaml");
    writeFileSync(file, "affiliates: []\n");
    expect(loadAffiliates(file)).toEqual([]);
    writeFileSync(file, "affiliates:\n");
    expect(loadAffiliates(file)).toEqual([]);
    writeFileSync(file, "");
    expect(loadAffiliates(file)).toEqual([]);
    writeFileSync(
      file,
      "affiliates:\n  - key: p-openrouter\n    url: http://openrouter.ai\n    program: x\n",
    );
    expect(() => loadAffiliates(file)).toThrow(/https/);
    writeFileSync(
      file,
      "affiliates:\n  - key: openrouter\n    url: https://openrouter.ai\n    program: x\n",
    );
    expect(() => loadAffiliates(file)).toThrow();
  });

  it("仓库里的 config/affiliates.yaml 能通过校验", () => {
    const m = buildSiteModel(
      {
        ...fixtureData(),
        affiliates: loadAffiliates(join(REPO_ROOT, "config", "affiliates.yaml")),
        plans: loadPlans(join(REPO_ROOT, "config", "plans")),
      },
      NOW,
    );
    expect(() => goTargets(m)).not.toThrow();
  });
});
