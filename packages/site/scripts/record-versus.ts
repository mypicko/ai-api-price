/**
 * 把这次会生成的模型两两对比页记进 data/versus-pairs.json（DEV §3.34）。
 * 每天跑完价格管线、提交数据之前运行（.github/workflows/daily.yml）：`pnpm versus:record`。
 * 记过的页面以后掉出热门池也继续生成（或跳到对比入口页），已收录的网址不会变成 404。
 *
 * DATA_DIR 读另一份数据（例如补记以前某天的数据），VERSUS_FILE 指定写到哪个记录文件。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { VersusPairsFileSchema } from "@aipb/shared";
import { loadSiteData, parseWith, resolveLoadOptions, versusFile } from "../src/lib/load-data";
import { buildSiteModel } from "../src/lib/site-model";
import { mergeVersusHistory, siteVersus } from "../src/lib/versus";

const options = resolveLoadOptions(process.env, process.cwd());
const out = process.env["VERSUS_FILE"]
  ? resolve(process.cwd(), process.env["VERSUS_FILE"])
  : versusFile(options.dataDir);
const history = existsSync(out)
  ? parseWith(VersusPairsFileSchema, JSON.parse(readFileSync(out, "utf8")), out).pairs
  : [];

const model = buildSiteModel({ ...loadSiteData(options), versusHistory: history });
const merged = mergeVersusHistory(history, siteVersus(model).pairs, model.dataDate);
writeFileSync(out, `${JSON.stringify({ pairs: merged }, null, 2)}\n`);
process.stdout.write(`versus-pairs: ${history.length} → ${merged.length}（${out}）\n`);
