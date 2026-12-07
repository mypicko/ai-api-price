import type { APIRoute, GetStaticPaths } from "astro";
import { badgeResponse } from "../../../../lib/badge";
import { getSiteModel } from "../../../../lib/site-data";
import type { ModelInfo } from "../../../../lib/site-model";

/** 价格徽章（DEV §3.35），已下架的模型不生成 */
export const getStaticPaths = (() =>
  getSiteModel()
    .models.filter((info) => info.status !== "removed")
    .map((info) => ({
      params: { vendor: info.vendor, model: info.model },
      props: { info },
    }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) =>
  badgeResponse((props as { info: ModelInfo }).info, "CNY");
