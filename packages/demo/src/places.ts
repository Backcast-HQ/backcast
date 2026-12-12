// Where the demo's visitors and customers are (ADR 0031): every US state and DC by roughly its
// share of people, and a few places abroad, so the demo's maps are never empty. Codes and names
// are as Shopify and GA4 give them: ISO 3166-1 country codes, Shopify's province codes, English
// region names.
import type { Rng } from "./random.ts";

export interface Place {
  countryCode: string;
  /** Shopify's province code; null where the country has none (the UK). */
  regionCode: string | null;
  region: string | null;
  /** A relative weight, about the place's population in millions. */
  weight: number;
}

const US: [code: string, name: string, weight: number][] = [
  ["AL", "Alabama", 5.1],
  ["AK", "Alaska", 0.7],
  ["AZ", "Arizona", 7.4],
  ["AR", "Arkansas", 3.1],
  ["CA", "California", 39],
  ["CO", "Colorado", 5.9],
  ["CT", "Connecticut", 3.6],
  ["DE", "Delaware", 1],
  ["DC", "District of Columbia", 0.7],
  ["FL", "Florida", 22.6],
  ["GA", "Georgia", 11],
  ["HI", "Hawaii", 1.4],
  ["ID", "Idaho", 2],
  ["IL", "Illinois", 12.5],
  ["IN", "Indiana", 6.9],
  ["IA", "Iowa", 3.2],
  ["KS", "Kansas", 2.9],
  ["KY", "Kentucky", 4.5],
  ["LA", "Louisiana", 4.6],
  ["ME", "Maine", 1.4],
  ["MD", "Maryland", 6.2],
  ["MA", "Massachusetts", 7],
  ["MI", "Michigan", 10],
  ["MN", "Minnesota", 5.7],
  ["MS", "Mississippi", 2.9],
  ["MO", "Missouri", 6.2],
  ["MT", "Montana", 1.1],
  ["NE", "Nebraska", 2],
  ["NV", "Nevada", 3.2],
  ["NH", "New Hampshire", 1.4],
  ["NJ", "New Jersey", 9.3],
  ["NM", "New Mexico", 2.1],
  ["NY", "New York", 19.6],
  ["NC", "North Carolina", 10.8],
  ["ND", "North Dakota", 0.8],
  ["OH", "Ohio", 11.8],
  ["OK", "Oklahoma", 4],
  ["OR", "Oregon", 4.2],
  ["PA", "Pennsylvania", 13],
  ["RI", "Rhode Island", 1.1],
  ["SC", "South Carolina", 5.4],
  ["SD", "South Dakota", 0.9],
  ["TN", "Tennessee", 7.1],
  ["TX", "Texas", 30.5],
  ["UT", "Utah", 3.4],
  ["VT", "Vermont", 0.6],
  ["VA", "Virginia", 8.7],
  ["WA", "Washington", 7.8],
  ["WV", "West Virginia", 1.8],
  ["WI", "Wisconsin", 5.9],
  ["WY", "Wyoming", 0.6],
];

export const PLACES: readonly Place[] = [
  ...US.map(([regionCode, region, weight]) => ({
    countryCode: "US",
    regionCode,
    region,
    weight,
  })),
  { countryCode: "CA", regionCode: "ON", region: "Ontario", weight: 4 },
  { countryCode: "CA", regionCode: "BC", region: "British Columbia", weight: 2 },
  { countryCode: "GB", regionCode: null, region: null, weight: 3 },
  { countryCode: "AU", regionCode: "NSW", region: "New South Wales", weight: 1 },
];

const TOTAL = PLACES.reduce((n, p) => n + p.weight, 0);

/** A place drawn by weight. */
export function drawPlace(r: Rng): Place {
  let at = r.next() * TOTAL;
  for (const p of PLACES) {
    at -= p.weight;
    if (at < 0) return p;
  }
  return PLACES[PLACES.length - 1] as Place;
}

/**
 * Splits a whole count across the places by weight, each share jittered, so the parts add up to
 * `total` exactly (largest remainder first).
 */
export function splitByPlace(total: number, r: Rng): number[] {
  const shares = PLACES.map((p) => r.jitter(p.weight, 0.3));
  const sum = shares.reduce((n, s) => n + s, 0);
  const exact = shares.map((s) => (total * s) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((n, p) => n + p, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left-- <= 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
  }
  return parts;
}
