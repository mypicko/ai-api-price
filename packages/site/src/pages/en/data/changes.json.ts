import type { APIRoute } from "astro";
import { changesDataResponse } from "../../../lib/endpoints";

export const GET: APIRoute = () => changesDataResponse("en");
