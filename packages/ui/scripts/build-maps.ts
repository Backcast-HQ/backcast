/**
 * Builds the outlines report maps draw on (ADR 0031), into apps/web/public/geo, served from the
 * app's own origin and fetched only by a page that draws a map:
 *
 * - us-states.json: US states and DC from us-atlas (US Census Bureau boundaries), already
 *   projected (Albers USA), so Alaska and Hawaii sit inset below the lower 48. Each feature is
 *   named as geo.region names the state ("California").
 * - world-countries.json: countries from world-atlas (Natural Earth, 1:110m), in longitude and
 *   latitude. Each feature is named by the ISO 3166-1 alpha-2 code geo.country holds ("US").
 *
 *   pnpm --filter @backcast/ui build:maps
 *
 * The output depends only on the pinned packages, so building twice writes the same bytes; a test
 * checks the committed files are this script's output.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { feature } from "topojson-client";

/** World-atlas ids are ISO 3166-1 numeric codes; geo.country holds alpha-2 codes. */
// prettier-ignore
export const NUMERIC_TO_ALPHA2: Readonly<Record<string, string>> = {
  "004": "AF", "008": "AL", "010": "AQ", "012": "DZ", "024": "AO", "031": "AZ", "032": "AR",
  "036": "AU", "040": "AT", "044": "BS", "050": "BD", "051": "AM", "056": "BE", "064": "BT",
  "068": "BO", "070": "BA", "072": "BW", "076": "BR", "084": "BZ", "090": "SB", "096": "BN",
  "100": "BG", "104": "MM", "108": "BI", "112": "BY", "116": "KH", "120": "CM", "124": "CA",
  "140": "CF", "144": "LK", "148": "TD", "152": "CL", "156": "CN", "158": "TW", "170": "CO",
  "178": "CG", "180": "CD", "188": "CR", "191": "HR", "192": "CU", "196": "CY", "203": "CZ",
  "204": "BJ", "208": "DK", "214": "DO", "218": "EC", "222": "SV", "226": "GQ", "231": "ET",
  "232": "ER", "233": "EE", "238": "FK", "242": "FJ", "246": "FI", "250": "FR", "260": "TF",
  "262": "DJ", "266": "GA", "268": "GE", "270": "GM", "275": "PS", "276": "DE", "288": "GH",
  "300": "GR", "304": "GL", "320": "GT", "324": "GN", "328": "GY", "332": "HT", "340": "HN",
  "348": "HU", "352": "IS", "356": "IN", "360": "ID", "364": "IR", "368": "IQ", "372": "IE",
  "376": "IL", "380": "IT", "384": "CI", "388": "JM", "392": "JP", "398": "KZ", "400": "JO",
  "404": "KE", "408": "KP", "410": "KR", "414": "KW", "417": "KG", "418": "LA", "422": "LB",
  "426": "LS", "428": "LV", "430": "LR", "434": "LY", "440": "LT", "442": "LU", "450": "MG",
  "454": "MW", "458": "MY", "466": "ML", "478": "MR", "484": "MX", "496": "MN", "498": "MD",
  "499": "ME", "504": "MA", "508": "MZ", "512": "OM", "516": "NA", "524": "NP", "528": "NL",
  "540": "NC", "548": "VU", "554": "NZ", "558": "NI", "562": "NE", "566": "NG", "578": "NO",
  "586": "PK", "591": "PA", "598": "PG", "600": "PY", "604": "PE", "608": "PH", "616": "PL",
  "620": "PT", "624": "GW", "626": "TL", "630": "PR", "634": "QA", "642": "RO", "643": "RU",
  "646": "RW", "682": "SA", "686": "SN", "688": "RS", "694": "SL", "703": "SK", "704": "VN",
  "705": "SI", "706": "SO", "710": "ZA", "716": "ZW", "724": "ES", "728": "SS", "729": "SD",
  "732": "EH", "740": "SR", "748": "SZ", "752": "SE", "756": "CH", "760": "SY", "762": "TJ",
  "764": "TH", "768": "TG", "780": "TT", "784": "AE", "788": "TN", "792": "TR", "795": "TM",
  "800": "UG", "804": "UA", "807": "MK", "818": "EG", "826": "GB", "834": "TZ", "840": "US",
  "854": "BF", "858": "UY", "860": "UZ", "862": "VE", "887": "YE", "894": "ZM",
};

/**
 * Natural Earth areas with no ISO numeric code. Kosovo has the user-assigned alpha-2 code XK,
 * which GA4 and Shopify both use. The others have no code a source reports: they're drawn as
 * land and never shaded, named here so nothing is dropped unseen.
 */
export const BY_NAME: Readonly<Record<string, string>> = { Kosovo: "XK" };
export const UNMAPPED: readonly string[] = ["N. Cyprus", "Somaliland"];
/**
 * Left off the world map: Antarctica, whose outline wraps the pole and would draw as a band
 * across the bottom, and where no brand has customers.
 */
export const LEFT_OUT: readonly string[] = ["Antarctica"];

/**
 * A ring that crosses the antimeridian (Fiji, Russia's far east) is drawn on the east side: its
 * points past 180° west move to 180° east, so no edge runs across the whole map. At 1:110m that
 * flattens only a sliver of Chukotka and a few of Fiji's islets onto the line.
 */
function eastOfAntimeridian(c: unknown): unknown {
  if (!Array.isArray(c)) return c;
  const ring = c as unknown[];
  const isRing = ring.every((p) => Array.isArray(p) && typeof p[0] === "number");
  if (!isRing) return ring.map(eastOfAntimeridian);
  const points = ring as [number, number][];
  const crosses = points.some(
    (p, i) => i > 0 && Math.abs(p[0] - (points[i - 1]?.[0] ?? p[0])) > 180,
  );
  return crosses ? points.map(([x, y]) => [x < 0 ? 180 : x, y]) : points;
}

interface Topology {
  type: "Topology";
  objects: Record<string, { type: "GeometryCollection"; geometries: Geometry[] }>;
}
interface Geometry {
  id?: string;
  properties: { name: string };
}
interface Feature {
  type: "Feature";
  id?: string | number;
  properties: { name: string };
  geometry: { type: string; coordinates: unknown } | null;
}
interface Collection {
  type: "FeatureCollection";
  features: Feature[];
}

const require = createRequire(import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(require.resolve(path), "utf8")) as Topology;

/** Coordinates rounded to `scale` (10: a tenth), and y flipped when the source points down. */
function rounded(c: unknown, scale: number, flipY: boolean): unknown {
  if (!Array.isArray(c)) return c;
  if (typeof c[0] === "number" && typeof c[1] === "number") {
    const y = flipY ? -c[1] : c[1];
    return [Math.round(c[0] * scale) / scale, Math.round(y * scale) / scale];
  }
  return c.map((x) => rounded(x, scale, flipY));
}

function features(topo: Topology, object: string): Feature[] {
  const objects = topo.objects[object];
  if (!objects) throw new Error(`No ${object} in the topology.`);
  return (feature(topo as never, objects as never) as unknown as Collection).features;
}

/**
 * US states, named as geo.region names them. The Albers coordinates point down; ECharts reads the
 * second coordinate as latitude, so y is flipped. A tenth of a unit on a 975-wide canvas.
 */
export function usStates(): Collection {
  const topo = read("us-atlas/states-albers-10m.json");
  return {
    type: "FeatureCollection",
    features: features(topo, "states")
      .map((f) => ({
        type: "Feature" as const,
        properties: { name: f.properties.name },
        geometry: f.geometry && {
          type: f.geometry.type,
          coordinates: rounded(f.geometry.coordinates, 10, true),
        },
      }))
      .sort((a, b) => a.properties.name.localeCompare(b.properties.name, "en")),
  };
}

/** Countries, named by alpha-2 code, or by Natural Earth's name for the few with none. */
export function worldCountries(): { map: Collection; unmapped: string[] } {
  const topo = read("world-atlas/countries-110m.json");
  const unmapped: string[] = [];
  const out = features(topo, "countries")
    .filter((f) => !LEFT_OUT.includes(f.properties.name))
    .map((f) => {
      const id = f.id === undefined ? undefined : String(f.id);
      const code = (id && NUMERIC_TO_ALPHA2[id]) ?? BY_NAME[f.properties.name];
      if (!code) unmapped.push(f.properties.name);
      return {
        type: "Feature" as const,
        properties: { name: code ?? f.properties.name },
        geometry: f.geometry && {
          type: f.geometry.type,
          coordinates: eastOfAntimeridian(rounded(f.geometry.coordinates, 100, false)),
        },
      };
    });
  out.sort((a, b) => a.properties.name.localeCompare(b.properties.name, "en"));
  return { map: { type: "FeatureCollection", features: out }, unmapped: unmapped.sort() };
}

export const OUT_DIR = fileURLToPath(new URL("../../../apps/web/public/geo/", import.meta.url));

/** The files, by name, as this script writes them. */
export function mapFiles(): Record<string, string> {
  const world = worldCountries();
  const expected = [...UNMAPPED].sort();
  if (JSON.stringify(world.unmapped) !== JSON.stringify(expected)) {
    throw new Error(
      `Countries without a code changed: ${world.unmapped.join(", ")}. Map them or list them in UNMAPPED.`,
    );
  }
  return {
    "us-states.json": `${JSON.stringify(usStates())}\n`,
    "world-countries.json": `${JSON.stringify(world.map)}\n`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const [name, text] of Object.entries(mapFiles())) {
    writeFileSync(`${OUT_DIR}${name}`, text);
    console.log(`${name}: ${text.length} bytes`);
  }
  console.log(`Drawn as land, never shaded: ${UNMAPPED.join(", ")}`);
}
