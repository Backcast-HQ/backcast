// An HTTP request connection into wh (ADR 0027): its stream sends the table connectors' rows, with
// each mapped field under its label, so it loads exactly as a sheet or CSV file does, into
// wh.custom_daily under the keys its labels make.
import { defineWhMapping } from "../wh.ts";
import { sheetsTableDaily } from "./sheets.ts";

export const httpTableDaily = defineWhMapping({ ...sheetsTableDaily, provider: "http" });
