import type { APIRoute } from "astro";
import { calculatorDataResponse } from "../../../lib/endpoints";

export const GET: APIRoute = () => calculatorDataResponse("en");
