/**
 * A held weekly check's reason (ADR 0041) for the Health page. The connector SDK writes it in
 * "records" and "the platform" (`checkLiveIds`); this names the stream's records ("deals") and the
 * connector ("HubSpot"), so the sentence reads in the platform's own words. Text only, never HTML.
 */
export function liveIdHoldMessage(reason: string, stream: string, platform: string): string {
  const records = stream.replaceAll("_", " ");
  return reason
    .replace(/^The weekly check found /, `The weekly check of ${records} found `)
    .replace(/\brecords\b/g, records)
    .replace(/\bthe platform\b/g, platform);
}
