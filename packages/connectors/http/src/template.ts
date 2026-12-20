// Placeholders in a configured request (ADR 0027): `{{start}}`, `{{end}}`, `{{page}}`,
// `{{offset}}`, `{{cursor}}` and `{{secret.<name>}}`, and nothing else. Read with indexOf, never a
// regular expression, so no configured text can make the reader backtrack. Filling is one pass over
// the configured text: a value put in (a date, a cursor from the response, a secret) is never read
// again for placeholders, so a response can't smuggle in a `{{secret.…}}` reference.

export type Placeholder =
  | { kind: "start" }
  | { kind: "end" }
  | { kind: "page" }
  | { kind: "offset" }
  | { kind: "cursor" }
  | { kind: "secret"; name: string };

export type Part = string | Placeholder;

/** A secret's name: lowercase letters, digits and underscores, starting with a letter. */
export function isSecretName(name: string): boolean {
  if (name.length < 1 || name.length > 40) return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    const lower = c >= 97 && c <= 122;
    const digit = c >= 48 && c <= 57;
    if (!(lower || (i > 0 && (digit || c === 95)))) return false;
  }
  return true;
}

/** Why a template can't be read, worded for the person who typed it. */
export class TemplateError extends Error {
  override readonly name = "TemplateError";
}

function placeholder(inner: string): Placeholder {
  const name = inner.trim();
  if (name === "start" || name === "end" || name === "page" || name === "offset") {
    return { kind: name };
  }
  if (name === "cursor") return { kind: "cursor" };
  if (name.startsWith("secret.") && isSecretName(name.slice("secret.".length))) {
    return { kind: "secret", name: name.slice("secret.".length) };
  }
  throw new TemplateError(
    `{{${inner.slice(0, 40)}}} isn't a placeholder Backcast fills: use {{start}}, {{end}}, {{page}}, {{offset}}, {{cursor}} or {{secret.<name>}}`,
  );
}

/** Splits text into literal runs and placeholders. A `{{` with no `}}` after it is text. */
export function parseTemplate(text: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf("{{", at);
    if (open < 0) break;
    const close = text.indexOf("}}", open + 2);
    if (close < 0) break;
    if (open > at) parts.push(text.slice(at, open));
    parts.push(placeholder(text.slice(open + 2, close)));
    at = close + 2;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

/** The placeholders a template uses. */
export function placeholdersIn(text: string): Placeholder[] {
  return parseTemplate(text).filter((p): p is Placeholder => typeof p !== "string");
}

export function hasPlaceholders(text: string): boolean {
  return placeholdersIn(text).length > 0;
}

/** The text a placeholder becomes, or undefined when it has no value here. */
export type Resolve = (p: Placeholder) => string | undefined;

/**
 * Fills a template in one pass. Each value goes through `encode` (percent-encoding in a URL path,
 * nothing in a header). A placeholder with no value is an error: a request is never sent half
 * filled.
 */
export function fillTemplate(
  text: string,
  resolve: Resolve,
  encode: (value: string) => string = (v) => v,
): string {
  let out = "";
  for (const part of parseTemplate(text)) {
    if (typeof part === "string") {
      out += part;
      continue;
    }
    const value = resolve(part);
    if (value === undefined) throw new TemplateError(`${describe(part)} has no value here`);
    out += encode(value);
  }
  return out;
}

export function describe(p: Placeholder): string {
  return p.kind === "secret" ? `{{secret.${p.name}}}` : `{{${p.kind}}}`;
}

/** The single placeholder a text is, with nothing around it, or null. */
export function onlyPlaceholder(text: string): Placeholder | null {
  const parts = parseTemplate(text);
  const [first] = parts;
  return parts.length === 1 && first !== undefined && typeof first !== "string" ? first : null;
}
