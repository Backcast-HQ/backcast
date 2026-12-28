"use client";

import { Alert, Button, cn, Field, Icon, Input, Select } from "@backcast/ui";
import { useState, type ReactNode } from "react";
import {
  connectHttpAction,
  testHttpRequestAction,
  type HttpConnectState,
  type HttpTestState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import {
  checkMapping,
  roleOf,
  suggestedMapping,
  type ColumnRole,
  type Mapping,
  type PreviewColumn,
} from "../lib/table-mapping.ts";
import { useFormAction } from "../lib/use-action.ts";

interface Target {
  slug: string;
  brandId: string;
  provider: string;
  loginId: string;
}

interface Pair {
  name: string;
  value: string;
}

type Mode = "none" | "page" | "offset" | "cursor" | "next_url";

interface RequestState {
  method: "GET" | "POST" | "PUT" | "PATCH";
  url: string;
  headers: Pair[];
  query: Pair[];
  bodyType: "none" | "json" | "form";
  json: string;
  form: Pair[];
  dateFormat: string;
  endExclusive: boolean;
  daysPerRequest: string;
  earliestDate: string;
  mode: Mode;
  pageParam: string;
  first: "0" | "1";
  offsetParam: string;
  limitParam: string;
  limit: string;
  path: string;
  nextFrom: "body" | "link";
  recordsPath: string;
  pauseSeconds: string;
}

const DATE_FORMATS: { value: string; label: string }[] = [
  { value: "YYYY-MM-DD", label: "2026-12-31" },
  { value: "YYYYMMDD", label: "20261231" },
  { value: "MM/DD/YYYY", label: "12/31/2026" },
  { value: "DD/MM/YYYY", label: "31/12/2026" },
  { value: "iso", label: "2026-12-31T00:00:00Z, the day's start" },
  { value: "unix", label: "Unix seconds, the day's start" },
  { value: "unix_ms", label: "Unix milliseconds, the day's start" },
];

const MODES: { value: Mode; label: string }[] = [
  { value: "none", label: "One page" },
  { value: "page", label: "Page numbers" },
  { value: "offset", label: "Offset and limit" },
  { value: "cursor", label: "A cursor from the response" },
  { value: "next_url", label: "A next page's URL" },
];

const filled = (pairs: Pair[]) => pairs.filter((p) => p.name.trim() !== "" || p.value !== "");
const opt = (name: string, value: string) => (value.trim() ? { [name]: value.trim() } : {});

/** The request as the connector's schema reads it. Empty optional fields are left out. */
function requestOf(r: RequestState) {
  const pagination =
    r.mode === "page"
      ? { mode: "page", first: Number(r.first), ...opt("param", r.pageParam) }
      : r.mode === "offset"
        ? {
            mode: "offset",
            limit: Number(r.limit),
            ...opt("param", r.offsetParam),
            ...opt("limitParam", r.limitParam),
          }
        : r.mode === "cursor"
          ? { mode: "cursor", path: r.path, ...opt("param", r.pageParam) }
          : r.mode === "next_url"
            ? {
                mode: "next_url",
                from: r.nextFrom,
                ...(r.nextFrom === "body" ? { path: r.path } : {}),
              }
            : { mode: "none" };
  const body =
    r.method === "GET" || r.bodyType === "none"
      ? { type: "none" }
      : r.bodyType === "json"
        ? { type: "json", text: r.json }
        : { type: "form", fields: filled(r.form) };
  return {
    method: r.method,
    url: r.url.trim(),
    headers: filled(r.headers),
    query: filled(r.query),
    body,
    dateFormat: r.dateFormat,
    endExclusive: r.endExclusive,
    daysPerRequest: Number(r.daysPerRequest),
    ...opt("earliestDate", r.earliestDate),
    pagination,
    recordsPath: r.recordsPath.trim(),
    pauseSeconds: Number(r.pauseSeconds || "0"),
  };
}

function post(target: Target, payload: unknown): FormData {
  const data = new FormData();
  for (const [k, v] of Object.entries(target)) data.set(k, v);
  data.set("payload", JSON.stringify(payload));
  return data;
}

/** Name and value rows, such as headers or query parameters, each with its own remove button. */
function PairRows({
  legend,
  noun,
  rows,
  onChange,
  help,
}: {
  legend: string;
  noun: string;
  rows: Pair[];
  onChange: (rows: Pair[]) => void;
  help?: ReactNode;
}) {
  const id = noun.toLowerCase().replace(/[^a-z]+/g, "-");
  const set = (i: number, p: Partial<Pair>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-[13px] font-medium">{legend}</legend>
      {help ? <p className="text-xs text-muted">{help}</p> : null}
      {rows.map((r, i) => (
        <div key={i} className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            aria-label={`${noun} ${i + 1} name`}
            id={`${id}-${i}-name`}
            value={r.name}
            onChange={(e) => set(i, { name: e.target.value })}
            placeholder="Name"
            autoComplete="off"
            spellCheck={false}
            className="sm:w-48"
          />
          <Input
            aria-label={`${noun} ${i + 1} value`}
            id={`${id}-${i}-value`}
            value={r.value}
            onChange={(e) => set(i, { value: e.target.value })}
            placeholder="Value"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 font-mono sm:flex-1"
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-start sm:self-center"
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
            aria-label={`Remove ${noun.toLowerCase()} ${i + 1}`}
          >
            Remove
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() => onChange([...rows, { name: "", value: "" }])}
      >
        Add a {noun.toLowerCase()}
      </Button>
    </fieldset>
  );
}

/**
 * Building an HTTP request (ADR 0027), in steps on one page: the request, its dates, its pages and
 * where its records are; a test request that shows what came back; then what each field holds,
 * the rows that makes, and connecting it. Every request runs on the server with the saved login;
 * the browser sees only the secrets' names.
 */
export function HttpWizard({
  origin,
  secretNames,
  start,
  brandZone,
  zones,
  ...target
}: Target & {
  origin: string | null;
  secretNames: string[];
  start: { url: string; headers: Pair[]; query: Pair[] };
  brandZone: string;
  zones: string[];
}) {
  const [r, setR] = useState<RequestState>({
    method: "GET",
    url: start.url,
    headers: start.headers,
    query:
      start.query.length > 0
        ? start.query
        : [
            { name: "start", value: "{{start}}" },
            { name: "end", value: "{{end}}" },
          ],
    bodyType: "none",
    json: "",
    form: [],
    dateFormat: "YYYY-MM-DD",
    endExclusive: false,
    daysPerRequest: "31",
    earliestDate: "",
    mode: "none",
    pageParam: "",
    first: "1",
    offsetParam: "offset",
    limitParam: "limit",
    limit: "100",
    path: "",
    nextFrom: "body",
    recordsPath: "",
    pauseSeconds: "0",
  });
  const [zone, setZone] = useState(brandZone);
  const {
    state,
    pending,
    send: testRequest,
  } = useFormAction<HttpTestState>(testHttpRequestAction, { errors: "page" });
  const set = (p: Partial<RequestState>) => setR((old) => ({ ...old, ...p }));
  const request = requestOf(r);
  const run = () => testRequest(post(target, { request, timeZone: zone }));
  const test = state.test;
  const usesPage = r.mode === "page" || r.mode === "cursor";

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="http-request" className="flex min-w-0 flex-col gap-4">
        <h2 id="http-request" className="font-display text-base font-semibold">
          Request
        </h2>
        <p className="text-sm text-text-2">
          {secretNames.length > 0 ? (
            <>
              This login&apos;s secrets go only to{" "}
              <span className="font-mono break-all">{origin}</span>:{" "}
              {secretNames.map((n, i) => (
                <span key={n}>
                  {i > 0 ? ", " : ""}
                  <code className="font-mono text-xs break-all">{`{{secret.${n}}}`}</code>
                </span>
              ))}
              . Use them in a header, query parameter or body value, never the URL.
            </>
          ) : (
            "This login has no secrets: anything typed here is visible to everyone who sees the connection."
          )}{" "}
          <code className="font-mono text-xs">{"{{start}}"}</code> and{" "}
          <code className="font-mono text-xs">{"{{end}}"}</code> are the first and last day read.
        </p>
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row">
          <Field id="http-method" label="Method">
            <Select
              id="http-method"
              className="sm:w-32"
              value={r.method}
              onChange={(e) => set({ method: e.target.value as RequestState["method"] })}
            >
              {(["GET", "POST", "PUT", "PATCH"] as const).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          </Field>
          <div className="min-w-0 flex-1">
            <Field id="http-url" label="URL" help="https only, with no login or secret in it.">
              <Input
                id="http-url"
                type="text"
                inputMode="url"
                value={r.url}
                onChange={(e) => set({ url: e.target.value })}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                aria-describedby="http-url-help"
              />
            </Field>
          </div>
        </div>
        {r.method !== "GET" ? (
          <Alert tone="warning" role="note">
            A {r.method} request runs on every sync. If it changes data at the other end, it changes
            it every time: use it only where the API reads with {r.method}.
          </Alert>
        ) : null}
        <PairRows
          legend="Headers"
          noun="Header"
          rows={r.headers}
          onChange={(headers) => set({ headers })}
        />
        <PairRows
          legend="Query parameters"
          noun="Parameter"
          rows={r.query}
          onChange={(query) => set({ query })}
          help="Added to any already in the URL. A name may repeat."
        />
        {r.method !== "GET" ? (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">Body</legend>
            <div role="radiogroup" aria-label="Body type" className="flex flex-wrap gap-4 text-sm">
              {(["none", "json", "form"] as const).map((t) => (
                <label key={t} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="http-body"
                    checked={r.bodyType === t}
                    onChange={() => set({ bodyType: t })}
                  />
                  {t === "none" ? "None" : t === "json" ? "JSON" : "Form fields"}
                </label>
              ))}
            </div>
            {r.bodyType === "json" ? (
              <Field
                id="http-json"
                label="JSON body"
                help="Placeholders are filled inside its string values."
              >
                <textarea
                  id="http-json"
                  value={r.json}
                  onChange={(e) => set({ json: e.target.value })}
                  rows={6}
                  spellCheck={false}
                  className="w-full min-w-0 rounded-md border border-border-strong bg-surface p-3 font-mono text-sm text-text focus-visible:border-focus focus-visible:outline-none"
                  aria-describedby="http-json-help"
                />
              </Field>
            ) : null}
            {r.bodyType === "form" ? (
              <PairRows
                legend="Form fields"
                noun="Field"
                rows={r.form}
                onChange={(form) => set({ form })}
              />
            ) : null}
          </fieldset>
        ) : null}
      </section>

      <section
        aria-labelledby="http-dates"
        className="flex min-w-0 flex-col gap-4 border-t border-sunken pt-5"
      >
        <h2 id="http-dates" className="font-display text-base font-semibold">
          Dates
        </h2>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Field
            id="http-date-format"
            label="Date format"
            help="How {{start}} and {{end}} are written."
          >
            <Select
              id="http-date-format"
              value={r.dateFormat}
              onChange={(e) => set({ dateFormat: e.target.value })}
              aria-describedby="http-date-format-help"
            >
              {DATE_FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="http-zone"
            label="Time zone the API reports days in"
            help="The brand's, unless the API says otherwise."
          >
            <Select
              id="http-zone"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              aria-describedby="http-zone-help"
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="http-days"
            label="Days per request"
            help="1 to 31. Longer windows are split into several requests."
          >
            <Input
              id="http-days"
              type="number"
              min={1}
              max={31}
              value={r.daysPerRequest}
              onChange={(e) => set({ daysPerRequest: e.target.value })}
              aria-describedby="http-days-help"
            />
          </Field>
          <Field
            id="http-earliest"
            label="Earliest date (optional)"
            help="Days before it aren't requested."
          >
            <Input
              id="http-earliest"
              type="date"
              value={r.earliestDate}
              onChange={(e) => set({ earliestDate: e.target.value })}
              aria-describedby="http-earliest-help"
            />
          </Field>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={r.endExclusive}
            onChange={(e) => set({ endExclusive: e.target.checked })}
          />
          <span>
            {"{{end}}"} is the day after the last day read: the API&apos;s ranges stop before their
            end.
          </span>
        </label>
      </section>

      <section
        aria-labelledby="http-pages"
        className="flex min-w-0 flex-col gap-4 border-t border-sunken pt-5"
      >
        <h2 id="http-pages" className="font-display text-base font-semibold">
          Pages and records
        </h2>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Field id="http-mode" label="Pages">
            <Select
              id="http-mode"
              value={r.mode}
              onChange={(e) => set({ mode: e.target.value as Mode })}
            >
              {MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          </Field>
          {usesPage ? (
            <Field
              id="http-page-param"
              label={
                r.mode === "page" ? "Page parameter (optional)" : "Cursor parameter (optional)"
              }
              help={`The query parameter it goes in, or write {{${r.mode === "page" ? "page" : "cursor"}}} in a header or the body.`}
            >
              <Input
                id="http-page-param"
                value={r.pageParam}
                onChange={(e) => set({ pageParam: e.target.value })}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="http-page-param-help"
              />
            </Field>
          ) : null}
          {r.mode === "page" ? (
            <Field id="http-first" label="First page">
              <Select
                id="http-first"
                value={r.first}
                onChange={(e) => set({ first: e.target.value as "0" | "1" })}
              >
                <option value="1">1</option>
                <option value="0">0</option>
              </Select>
            </Field>
          ) : null}
          {r.mode === "offset" ? (
            <>
              <Field
                id="http-offset-param"
                label="Offset parameter (optional)"
                help="Or write {{offset}} in a header or the body."
              >
                <Input
                  id="http-offset-param"
                  value={r.offsetParam}
                  onChange={(e) => set({ offsetParam: e.target.value })}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="http-offset-param-help"
                />
              </Field>
              <Field id="http-limit-param" label="Limit parameter (optional)">
                <Input
                  id="http-limit-param"
                  value={r.limitParam}
                  onChange={(e) => set({ limitParam: e.target.value })}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Field id="http-limit" label="Records per page">
                <Input
                  id="http-limit"
                  type="number"
                  min={1}
                  max={10000}
                  value={r.limit}
                  onChange={(e) => set({ limit: e.target.value })}
                />
              </Field>
            </>
          ) : null}
          {r.mode === "next_url" ? (
            <Field id="http-next-from" label="Where the next page's URL is">
              <Select
                id="http-next-from"
                value={r.nextFrom}
                onChange={(e) => set({ nextFrom: e.target.value as "body" | "link" })}
              >
                <option value="body">A field in the response</option>
                <option value="link">The Link header</option>
              </Select>
            </Field>
          ) : null}
          {r.mode === "cursor" || (r.mode === "next_url" && r.nextFrom === "body") ? (
            <Field
              id="http-path"
              label={r.mode === "cursor" ? "Cursor's path" : "Next URL's path"}
              help="Such as meta.next_cursor."
            >
              <Input
                id="http-path"
                value={r.path}
                onChange={(e) => set({ path: e.target.value })}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                aria-describedby="http-path-help"
              />
            </Field>
          ) : null}
          <Field
            id="http-records"
            label="Records path"
            help="Where the list of records is, such as data.rows or results[0].items. Empty when the response is the list."
          >
            <Input
              id="http-records"
              value={r.recordsPath}
              onChange={(e) => set({ recordsPath: e.target.value })}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              aria-describedby="http-records-help"
            />
          </Field>
          <Field
            id="http-pause"
            label="Pause between requests, in seconds"
            help="0 to 60, for APIs with a low limit."
          >
            <Input
              id="http-pause"
              type="number"
              min={0}
              max={60}
              value={r.pauseSeconds}
              onChange={(e) => set({ pauseSeconds: e.target.value })}
              aria-describedby="http-pause-help"
            />
          </Field>
        </div>
      </section>

      <div className="flex min-w-0 flex-col gap-3 border-t border-sunken pt-5">
        {state.error ? (
          <Alert tone="danger" role="alert" id="http-error">
            {state.error}
          </Alert>
        ) : null}
        <Button
          type="button"
          onClick={run}
          pending={pending}
          variant={test ? "secondary" : "primary"}
          className="sm:self-start"
        >
          {pending ? "Testing…" : test ? "Test the request again" : "Test request"}
        </Button>
        <p className="text-xs text-muted">
          Sends one request for the last 7 complete days, first page only, with this login.
        </p>
      </div>
      {test ? <TestOutcome test={test} /> : null}
      {test && test.preview.columns.length > 0 ? (
        <HttpMapping
          key={test.preview.columns.map((c) => c.header).join("\u0000")}
          target={target}
          request={request}
          zone={zone}
          oneDay={request.daysPerRequest === 1}
          preview={test.preview}
        />
      ) : null}
    </div>
  );
}

function TestOutcome({ test }: { test: NonNullable<HttpTestState["test"]> }) {
  const { result } = test;
  const facts: [string, string][] = [
    ["Status", String(result.status)],
    ["Content type", result.contentType || "None"],
    ["Size", `${result.size.toLocaleString("en-US")} bytes`],
    ["Records found", result.records === null ? "None" : String(result.records)],
    ["Next page", result.nextPage ? "Found" : "None"],
  ];
  return (
    <section
      aria-labelledby="http-result"
      className="flex min-w-0 flex-col gap-3"
      aria-live="polite"
    >
      <h2 id="http-result" className="font-display text-base font-semibold">
        What came back
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-text-2">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {result.problem ? (
        <Alert tone="warning" role="status">
          {result.problem}
        </Alert>
      ) : null}
      {result.excerpt ? (
        <pre className="max-h-48 overflow-auto rounded-md bg-sunken p-3 font-mono text-xs break-all whitespace-pre-wrap">
          {result.excerpt}
        </pre>
      ) : null}
      {result.redacted > 0 ? (
        <Alert tone="warning" role="status">
          The response held this login&apos;s secrets in {result.redacted}{" "}
          {result.redacted === 1 ? "place" : "places"}, shown as [redacted]. Syncs redact them too,
          but check the API isn&apos;t echoing a secret into a field you map.
        </Alert>
      ) : null}
      {result.sample.length > 0 ? (
        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
            The first {result.sample.length} {result.sample.length === 1 ? "record" : "records"}
          </summary>
          <ol className="flex flex-col divide-y divide-sunken border-t border-sunken">
            {result.sample.map((rec, i) => (
              <li key={i} className="px-4 py-3">
                <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-0.5 text-xs sm:grid-cols-[minmax(0,14rem)_1fr]">
                  {rec.map((f) => (
                    <div key={f.field} className="contents">
                      <dt className="font-mono break-all text-text-2">{f.field}</dt>
                      <dd className="mb-1 min-w-0 font-mono break-all sm:mb-0">
                        {f.value ?? "null"}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </section>
  );
}

const ROLE_LABELS: Record<ColumnRole, string> = { skip: "Skip", text: "Text", number: "Number" };

/** The table connectors' words, said of fields. */
const fieldWords = (m: string) =>
  m
    .replaceAll("columns", "fields")
    .replaceAll("column", "field")
    .replaceAll("the sheet", "the response")
    .replaceAll("cells", "values")
    .replaceAll("rows read", "records read");

function Note({ id, message, blocking }: { id: string; message: string; blocking: boolean }) {
  return (
    <span
      id={id}
      className={cn(
        "flex items-start gap-1 text-xs",
        blocking ? "text-danger" : "text-warning-text",
      )}
    >
      <Icon name="alert" size={14} strokeWidth={2} className="mt-px shrink-0" />
      {fieldWords(message)}
    </span>
  );
}

/** What each field holds, the rows that makes, and connecting it. */
function HttpMapping({
  target,
  request,
  zone,
  oneDay,
  preview,
}: {
  target: Target;
  request: ReturnType<typeof requestOf>;
  zone: string;
  oneDay: boolean;
  preview: NonNullable<HttpTestState["test"]>["preview"];
}) {
  const [mapping, setMapping] = useState<Mapping>(() => suggestedMapping(preview));
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [fromRequest, setFromRequest] = useState(false);
  const [name, setName] = useState("");
  const {
    state: rows,
    pending: rowsPending,
    send: readRows,
  } = useFormAction<HttpTestState>(testHttpRequestAction, { errors: "page" });
  const {
    state: saved,
    pending: connecting,
    send: connect,
  } = useFormAction<HttpConnectState>(connectHttpAction, { errors: "page" });
  const byRequest = oneDay && fromRequest;
  const effective: Mapping = byRequest ? { ...mapping, dateColumn: "" } : mapping;
  const problems = checkMapping(preview, effective).filter(
    (p) => !(byRequest && p.column === null && p.message.startsWith("Choose the column")),
  );
  const general = problems.filter((p) => p.column === null);
  const about = (header: string) => problems.find((p) => p.column === header);
  const blocked = problems.some((p) => p.blocking);
  const usable = preview.columns.filter((c) => c.problem === null);
  const role = (c: PreviewColumn): ColumnRole => roleOf(mapping, c.header) ?? "skip";
  const pick = (r: ColumnRole) =>
    preview.columns
      .filter((c) => c.problem === null && c.header !== effective.dateColumn && role(c) === r)
      .map((c) => c.header);
  const payload = () => {
    const mapped = [...pick("text"), ...pick("number")];
    const kept = Object.fromEntries(
      Object.entries(labels).filter(([f, l]) => mapped.includes(f) && l.trim() !== ""),
    );
    return {
      request,
      timeZone: zone,
      name,
      mapping: {
        ...(byRequest ? { dateFromRequest: true } : { dateColumn: mapping.dateColumn }),
        dimensions: pick("text"),
        measures: pick("number"),
        labels: kept,
      },
    };
  };
  const test = rows.test;
  const keyOf = new Map(test?.keys.map((k) => [k.label, k.key]) ?? []);

  return (
    <section
      aria-labelledby="http-mapping"
      className="flex min-w-0 flex-col gap-5 border-t border-sunken pt-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="http-mapping" className="font-display text-base font-semibold">
          What each field holds
        </h2>
        <p className="text-sm text-text-2">
          {preview.columns.length} {preview.columns.length === 1 ? "field" : "fields"} in{" "}
          {preview.rows} {preview.rows === 1 ? "record" : "records"} on the first page. Fields
          inside lists aren&apos;t read.
        </p>
      </div>
      {oneDay ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={fromRequest}
            onChange={(e) => setFromRequest(e.target.checked)}
          />
          <span>
            Date each record by its request: the API returns one day&apos;s totals, with no date in
            them.
          </span>
        </label>
      ) : null}
      {byRequest ? null : (
        <Field
          id="http-date-field"
          label="Date field"
          help="Each record counts on the day in this field. Records without one are left out."
        >
          <Select
            id="http-date-field"
            value={mapping.dateColumn}
            onChange={(e) => {
              const header = e.target.value;
              setMapping((m) => {
                const old = preview.columns.find((c) => c.header === m.dateColumn);
                const roles = Object.fromEntries(
                  Object.entries({
                    ...m.roles,
                    ...(old ? { [old.header]: old.suggested } : {}),
                  }).filter(([h]) => h !== header),
                );
                return { dateColumn: header, roles };
              });
            }}
            aria-describedby="http-date-field-help"
          >
            <option value="">Choose a field…</option>
            {usable.map((c) => (
              <option key={c.index} value={c.header}>
                {c.header}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-[13px] font-medium">Other fields</legend>
        <p className="mb-1 text-xs text-muted">
          Text fields break rows down, such as by campaign. Number fields are added up in reports. A
          label renames a field: it&apos;s the metric&apos;s name, and its key.
        </p>
        <ul className="divide-y divide-sunken overflow-hidden rounded-lg border border-border bg-surface">
          {preview.columns
            .filter((c) => c.header !== effective.dateColumn || c.problem !== null)
            .map((c) => {
              const note = c.problem ? { message: c.problem, blocking: false } : about(c.header);
              const noteId = `field-${c.index}-note`;
              const r = role(c);
              return (
                <li key={c.index} className="flex min-w-0 flex-col gap-2 px-4 py-3">
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span
                        className="font-mono text-sm font-medium break-all"
                        id={`field-${c.index}`}
                      >
                        {c.header}
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {c.samples.length === 0 ? (
                          <span className="text-xs text-muted">Empty</span>
                        ) : (
                          c.samples.map((s, i) => (
                            <span
                              key={i}
                              className="max-w-full truncate rounded-sm bg-sunken px-1.5 py-0.5 font-mono text-xs text-text-2"
                            >
                              {s.text}
                            </span>
                          ))
                        )}
                      </span>
                      {note ? (
                        <Note id={noteId} message={note.message} blocking={note.blocking} />
                      ) : null}
                    </div>
                    {c.problem ? null : (
                      <div
                        role="radiogroup"
                        aria-labelledby={`field-${c.index}`}
                        aria-describedby={note ? noteId : undefined}
                        className="inline-flex shrink-0 self-start overflow-hidden rounded-md border border-border-strong"
                      >
                        {(["skip", "text", "number"] as const).map((x) => (
                          <label
                            key={x}
                            className={cn(
                              "flex h-9 cursor-pointer items-center px-3 text-[13px] font-medium",
                              "border-l border-border-strong first:border-l-0",
                              "has-[:focus-visible]:shadow-[inset_0_0_0_2px_var(--focus)]",
                              r === x
                                ? "bg-action text-action-text"
                                : "bg-surface text-text hover:bg-secondary-hover",
                            )}
                          >
                            <input
                              type="radio"
                              name={`role-${c.index}`}
                              value={x}
                              checked={r === x}
                              onChange={() =>
                                setMapping((m) => ({ ...m, roles: { ...m.roles, [c.header]: x } }))
                              }
                              className="sr-only"
                            />
                            {ROLE_LABELS[x]}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  {r !== "skip" && c.problem === null ? (
                    <Input
                      aria-label={`Label for ${c.header}`}
                      value={labels[c.header] ?? ""}
                      onChange={(e) => setLabels((l) => ({ ...l, [c.header]: e.target.value }))}
                      placeholder={`Label, such as ${c.header.slice(c.header.lastIndexOf(".") + 1)}`}
                      maxLength={100}
                      autoComplete="off"
                      className="sm:max-w-xs"
                    />
                  ) : null}
                </li>
              );
            })}
        </ul>
      </fieldset>
      {general.length > 0 ? (
        <ul className="flex flex-col gap-1" id="http-mapping-problems" aria-live="polite">
          {general.map((p) => (
            <li key={p.message}>
              <Note id={`problem-${p.message.length}`} message={p.message} blocking={p.blocking} />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-col gap-3">
        {rows.error ? (
          <Alert tone="danger" role="alert">
            {rows.error}
          </Alert>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          disabled={blocked}
          pending={rowsPending}
          className="sm:self-start"
          onClick={() => readRows(post(target, payload()))}
        >
          {rowsPending ? "Reading…" : "Show the rows this makes"}
        </Button>
      </div>
      {test?.result.mapped ? <MappedRows mapped={test.result.mapped} keyOf={keyOf} /> : null}
      <Field
        id="http-name"
        label="Connection name (optional)"
        help="Defaults to the URL's host and path."
      >
        <Input
          id="http-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          autoComplete="off"
          aria-describedby="http-name-help"
        />
      </Field>
      {saved.error ? (
        <Alert tone="danger" role="alert" id="http-connect-error">
          {saved.error}
        </Alert>
      ) : null}
      <p className="text-xs text-muted">
        Backcast sends the request once more before connecting. Each number field becomes a custom
        metric named after its label, such as <code className="font-mono">custom.spend</code>, that
        the query API reads. A sync re-reads the last 30 days.
      </p>
      <Button
        type="button"
        disabled={blocked}
        pending={connecting}
        aria-describedby={general.length > 0 ? "http-mapping-problems" : undefined}
        className="sm:self-start"
        onClick={() => connect(post(target, payload()))}
      >
        {connecting ? "Connecting…" : "Connect request"}
      </Button>
    </section>
  );
}

function MappedRows({
  mapped,
  keyOf,
}: {
  mapped: NonNullable<NonNullable<HttpTestState["test"]>["result"]["mapped"]>;
  keyOf: Map<string, string>;
}) {
  const left: string[] = [];
  if (mapped.undated > 0) left.push(`${mapped.undated} with no readable date`);
  if (mapped.outside > 0) left.push(`${mapped.outside} dated outside the days asked for`);
  if (mapped.unreadable > 0)
    left.push(`${mapped.unreadable} values that aren't numbers, read as blank`);
  const metrics = Object.keys(mapped.rows[0]?.measures ?? {});
  return (
    <section aria-labelledby="http-rows" className="flex min-w-0 flex-col gap-2" aria-live="polite">
      <h3 id="http-rows" className="text-sm font-semibold">
        {mapped.rows.length === 0
          ? "No rows"
          : `${mapped.rows.length} ${mapped.rows.length === 1 ? "row" : "rows"}`}{" "}
        from the first page
      </h3>
      {left.length > 0 ? (
        <p className="text-xs text-warning-text">Left out: {left.join("; ")}.</p>
      ) : null}
      {metrics.length > 0 ? (
        <p className="text-xs text-muted">
          Metrics:{" "}
          {metrics.map((m, i) => (
            <span key={m}>
              {i > 0 ? ", " : ""}
              {m} as <code className="font-mono">{keyOf.get(m) ?? "custom."}</code>
            </span>
          ))}
        </p>
      ) : null}
      <ul className="flex flex-col divide-y divide-sunken rounded-lg border border-border text-xs">
        {mapped.rows.slice(0, 10).map((row, i) => (
          <li key={i} className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 px-3 py-2 font-mono">
            <span className="font-medium">{row.date}</span>
            {Object.entries(row.dimensions).map(([k, v]) => (
              <span key={k} className="break-all text-text-2">
                {k}: {v ?? "blank"}
              </span>
            ))}
            {Object.entries(row.measures).map(([k, v]) => (
              <span key={k} className="break-all">
                {k}: {v ?? "no data"}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
