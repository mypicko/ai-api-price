import { useState } from "react";
import { estimate, recommend } from "../lib/buying";
import { breakEven, DEFAULT_ASSUMPTIONS, type PlanRow } from "../lib/plans";
import type { MediaRow } from "../lib/media";
import type { Locale } from "../lib/locale";
import { eligible } from "../lib/eligibility";
function money(x: number, unit: "usd" | "cny") {
  return (
    (unit === "usd" ? "$" : "¥") +
    x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 5 })
  );
}
function unique(values: string[]) {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
function Link({
  row,
  zh,
}: {
  row: { affiliateHref?: string | null; sourceUrl: string };
  zh: boolean;
}) {
  return (
    <a
      className="link"
      href={row.affiliateHref || row.sourceUrl}
      target="_blank"
      rel={row.affiliateHref ? "noopener sponsored nofollow" : "noopener nofollow"}
    >
      {row.affiliateHref ? (zh ? "前往平台 · 推广" : "Visit · Ad") : zh ? "核对原价" : "Source"}
    </a>
  );
}
export function VideoBudget({
  rows,
  locale,
  initial,
}: {
  rows: readonly MediaRow[];
  locale: Locale;
  initial?: string;
}) {
  const zh = locale === "zh",
    videos = rows.filter((r) => eligible(r) && r.kind === "video" && r.unit === "per_second");
  const models = unique(videos.map((r) => r.slug ?? r.model));
  const [slug, setSlug] = useState(
    initial ?? models.find((m) => m.endsWith("/minimax-h3")) ?? models[0],
  );
  const matches = videos.filter((r) => (r.slug ?? r.model) === slug);
  const tiers = unique(
    matches.flatMap((r) => (r.tiers.length ? r.tiers.map((t) => t.label.toLowerCase()) : [""])),
  );
  const [choice, setChoice] = useState<string | null>(null);
  const tier = choice ?? tiers.find((t) => t === "768p") ?? tiers[0] ?? "";
  const [inputs, setInputs] = useState(["10", "1", "0", "0", "0", "0"]);
  const [unit, setUnit] = useState<"usd" | "cny">(zh ? "cny" : "usd");
  const fields = zh
    ? [
        "每条秒数",
        "生成条数",
        "单段上限（秒）",
        "每段最低计费秒数",
        "单价优惠（%）",
        "音频附加费 / 秒",
      ]
    : [
        "Seconds per clip",
        "Clips",
        "Max seconds per segment",
        "Minimum billed seconds",
        "Discount (%)",
        "Audio extra / s",
      ];
  function field(i: number) {
    return (
      <label key={i}>
        {fields[i]}
        <input
          type="number"
          step={i === 5 || i === 4 ? "any" : 1}
          min={i < 2 ? 1 : 0}
          value={inputs[i]}
          onChange={(e) => setInputs(inputs.map((v, j) => (j === i ? e.target.value : v)))}
        />
      </label>
    );
  }
  const results = matches
    .flatMap((row) => {
      const cost = estimate(
        row,
        tier,
        unit,
        ...(inputs.map((v) => (v === "" ? NaN : Number(v))) as [
          number,
          number,
          number,
          number,
          number,
          number,
        ]),
      );
      return cost ? [{ row, ...cost }] : [];
    })
    .sort((a, b) => a.total - b.total);
  if (!models.length) return null;
  return (
    <section className="buyer" data-entry="video">
      <div className="flex flex-wrap justify-between gap-2">
        <h2 className="text-h2">{zh ? "视频生成成本" : "Video cost estimator"}</h2>
        <select
          aria-label={zh ? "币种" : "Currency"}
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value === "cny" ? "cny" : "usd");
            setInputs(inputs.map((v, i) => (i === 5 ? "0" : v)));
          }}
        >
          <option value="cny">CNY</option>
          <option value="usd">USD</option>
        </select>
      </div>
      <div className="buyer-fields">
        <label>
          {zh ? "模型版本" : "Version"}
          <select
            value={slug}
            onChange={(e) => {
              setSlug(e.target.value);
              setChoice(null);
            }}
          >
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          {zh ? "生成档位" : "Generation tier"}
          <select value={tier} onChange={(e) => setChoice(e.target.value)}>
            {tiers.map((t) => (
              <option value={t} key={t}>
                {(zh
                  ? t
                  : t
                      .replace("有声", "Audio")
                      .replace("无声", "Silent")
                      .replace("续写", "Extend")
                      .replace("参考", "Reference")) || (zh ? "未分档" : "Unspecified")}
              </option>
            ))}
          </select>
        </label>
        {field(0)}
        {field(1)}
      </div>
      <details>
        <summary>{zh ? "调整分段、折扣与音频费用" : "Segments, discounts and audio"}</summary>
        <div className="buyer-fields">{[2, 3, 4, 5].map(field)}</div>
      </details>
      <p>
        {zh
          ? "仅比较同版本、同档位的有效秒价。附加条件由你填写，统一应用于本次比较，0 表示不调整。请核对生成方式和平台时长限制。"
          : "Exact versions and tiers only. Overrides apply to all results. Zero disables each adjustment. Check generation mode and duration limits."}
      </p>
      <div aria-live="polite">
        {results.length === 0 ? (
          <p>{zh ? "请检查输入或更换档位" : "Check inputs or choose a different tier"}</p>
        ) : (
          results.map(({ row, total, rate, billed, segments, each }) => (
            <div className="buyer-result" key={row.id}>
              <div>
                <strong>{row.platformName}</strong> · {money(rate, unit)}/s{" "}
                <p>
                  {segments}
                  {zh ? " 段 · 每条计费 " : " segments · billed per clip "}
                  {billed}s · {money(each, unit)}
                  {zh ? "/条" : "/clip"}
                </p>
                {zh && row.notes && <p>{row.notes}</p>}
              </div>
              <strong className="text-accent tabular">
                {zh ? "共 " : "Total "}
                {money(total, unit)}
              </strong>
              <Link row={row} zh={zh} />
            </div>
          ))
        )}
      </div>
    </section>
  );
}
export function PlanAdvisor({ rows, locale }: { rows: readonly PlanRow[]; locale: Locale }) {
  const zh = locale === "zh",
    unit = zh ? "cny" : "usd";
  const [budget, setBudget] = useState(zh ? "100" : "20"),
    [region, setRegion] = useState(""),
    [tool, setTool] = useState(""),
    [model, setModel] = useState(""),
    [hours, setHours] = useState("2"),
    [rate, setRate] = useState("10");
  const daily = Number(hours) * Number(rate);
  const valid = Number(hours) > 0 && Number(hours) <= 24 && Number(rate) > 0 && Number(budget) > 0;
  const picks = valid ? recommend(rows, unit, Number(budget), region, tool, model, daily) : [];
  const labels = zh
    ? { price: "月费最低", credit: "美元额度最高", fit: "达到回本次数", alternative: "预算内备选" }
    : {
        price: "Lowest price",
        credit: "Highest USD credits",
        fit: "Meets break-even",
        alternative: "Within budget",
      };
  return (
    <details className="buyer" data-entry="plans">
      <summary className="text-h2">{zh ? "帮我选 Coding Plan" : "Find a coding plan"}</summary>
      <div className="buyer-fields">
        <label>
          {zh ? "月预算（元）" : "Monthly budget ($)"}
          <input type="number" min="1" value={budget} onChange={(e) => setBudget(e.target.value)} />
        </label>
        <label>
          {zh ? "地区" : "Region"}
          <select value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">{zh ? "全部" : "All"}</option>
            <option value="cn">{zh ? "国内" : "China"}</option>
            <option value="intl">{zh ? "国际" : "Global"}</option>
          </select>
        </label>
        <label>
          {zh ? "工具关键词" : "Tool keyword"}
          <input value={tool} placeholder="Claude Code" onChange={(e) => setTool(e.target.value)} />
        </label>
        <label>
          {zh ? "偏好计价模型" : "Reference model"}
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">{zh ? "不限" : "Any"}</option>
            {unique(rows.flatMap((r) => (r.model ? [r.model.slug] : []))).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          {zh ? "每天小时数" : "Hours per day"}
          <input
            min="0"
            max="24"
            type="number"
            step="0.5"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
        </label>
        <label>
          {zh ? "每小时请求数" : "Requests per hour"}
          <input type="number" min="1" value={rate} onChange={(e) => setRate(e.target.value)} />
        </label>
      </div>
      <p>
        {zh
          ? "按月付价筛选，每次按 3 万输入、1500 输出、80% 缓存估算。计价模型仅用于对比按量成本，实际可用模型与限额请核对官网。"
          : "Monthly billing. Assumes 30k input, 1.5k output and 80% cache. Reference models estimate savings only. Verify access and quotas."}
      </p>
      <div aria-live="polite">
        {!picks.length && (
          <p>{zh ? "无匹配套餐，请检查预算或放宽条件" : "No matches. Check budget and filters."}</p>
        )}
        {picks.map(({ row: r, reason }) => {
          const b = breakEven(r, DEFAULT_ASSUMPTIONS);
          return (
            <div className="buyer-result" key={r.providerId + r.id}>
              <div>
                <strong>
                  {r.providerName} · {r.name}
                </strong>{" "}
                · {labels[reason]}
                <p>
                  {r.quota} · {r.tools}
                </p>
                <p>{r.notes}</p>
                {b && (
                  <p>
                    {zh ? "预计每日请求 / 回本门槛" : "Daily requests / break-even"}{" "}
                    {daily.toFixed(1)} / {b.perDay}
                  </p>
                )}
              </div>
              <strong className="text-accent">{money(r.monthly[unit], unit)}</strong>
              <Link row={r} zh={zh} />
            </div>
          );
        })}
      </div>
    </details>
  );
}
