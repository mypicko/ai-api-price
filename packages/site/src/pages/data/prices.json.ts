import type { APIRoute } from "astro";
import { alertPricesResponse } from "../../lib/alert-data";
import { getSiteModel } from "../../lib/site-data";

/** 价格提醒用的最低价数据（DEV §3.37），中英文共用一份 */
export const GET: APIRoute = () => alertPricesResponse(getSiteModel());
