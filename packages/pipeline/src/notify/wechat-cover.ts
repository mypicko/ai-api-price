/**
 * 公众号日报封面：每天按当天最大的看点生成一张 900×383 PNG（公众号封面 2.35:1）。
 * 排版和网站分享图一样用 satori → SVG → resvg → PNG；字体复用网站的 Noto Sans SC 粗体子集
 * （packages/site/assets/fonts/，常用 3755 个汉字 + ASCII）。
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import type { CoverText } from "./wechat-ui";

export const COVER_WIDTH = 900;
export const COVER_HEIGHT = 383;
const PAD_X = 52;
const PAD_Y = 40;
export const COVER_FONT = "packages/site/assets/fonts/noto-sans-sc-700-og.woff";

interface Node {
  readonly type: string;
  readonly props: { readonly style?: Record<string, unknown>; readonly children?: unknown };
}

const el = (style: Record<string, unknown>, children?: unknown): Node => ({
  type: "div",
  props: { style: { display: "flex", ...style }, children },
});

/** 看点越长字越小，保证两行内放得下 */
function headlineSize(text: string): number {
  if (text.length <= 14) return 58;
  if (text.length <= 22) return 48;
  return 40;
}

export function coverTree(cover: CoverText, siteHost: string): Node {
  return el(
    {
      // satori 按 content-box 计算：宽高要先减掉 padding，不然画布会被撑大、底行被裁掉
      width: COVER_WIDTH - PAD_X * 2,
      height: COVER_HEIGHT - PAD_Y * 2,
      flexDirection: "column",
      justifyContent: "space-between",
      padding: `${PAD_Y}px ${PAD_X}px`,
      background: "linear-gradient(135deg, #1d4ed8 0%, #4f46e5 100%)",
      color: "#ffffff",
      fontFamily: "Noto Sans SC",
    },
    [
      el({ fontSize: 26, opacity: 0.85, letterSpacing: 2 }, cover.kicker),
      el({ fontSize: headlineSize(cover.headline), lineHeight: 1.3 }, cover.headline),
      el({ justifyContent: "space-between", fontSize: 20, opacity: 0.8 }, [
        el({}, cover.sub),
        el({}, siteHost),
      ]),
    ],
  );
}

export async function renderCover(
  cover: CoverText,
  opts: { readonly rootDir: string; readonly siteUrl: string },
): Promise<Uint8Array<ArrayBuffer>> {
  const font = await readFile(path.join(opts.rootDir, COVER_FONT));
  const host = new URL(opts.siteUrl).host;
  const svg = await satori(coverTree(cover, host) as never, {
    width: COVER_WIDTH,
    height: COVER_HEIGHT,
    fonts: [{ name: "Noto Sans SC", data: font, weight: 700, style: "normal" }],
  });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: COVER_WIDTH } }).render().asPng();
  return new Uint8Array(png);
}
