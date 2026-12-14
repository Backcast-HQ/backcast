// A CSV file into wh (ADR 0015): its stream reads a kept table exactly as Google Sheets' does, so
// it loads the same way, into wh.custom_daily under the keys its headers make.
import { defineWhMapping } from "../wh.ts";
import { sheetsTableDaily } from "./sheets.ts";

export const csvTableDaily = defineWhMapping({ ...sheetsTableDaily, provider: "csv" });
