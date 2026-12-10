/** Whether BACKCAST_REPORT_BUILDER is on: saved reports and the builder (ADR 0019), off by default. */
export function reportBuilderEnabled(value = process.env.BACKCAST_REPORT_BUILDER): boolean {
  return value === "on";
}
