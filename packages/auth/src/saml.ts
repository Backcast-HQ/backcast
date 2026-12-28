// SAML sign-in through a workspace's identity provider (ADR 0064): asking it, and reading what it
// answers. The only file that imports the SAML library, and nothing in the core parses XML another
// way. The library finds the assertion the registered certificate signed and reads only those bytes;
// the rules here are applied to what it read, never to the message.
//
// The provider's administrator can make it say anything. So this says only "this provider vouches
// for this address, in answer to that request": whose address it may be, and what it opens, is the
// caller's to decide.
import {
  generateServiceProviderMetadata,
  SAML,
  ValidateInResponseTo,
  type SamlConfig,
} from "@node-saml/node-saml";
import { randomBytes } from "node:crypto";
import { plainAddress } from "./address.ts";

/** The identity provider, as registered. */
export interface SamlProvider {
  entityId: string;
  ssoUrl: string;
  /** PEM: the one key whose signature counts, whatever a message says of its own. */
  certificate: string;
}

/** This install, as that provider knows it. */
export interface SamlServiceProvider {
  entityId: string;
  acsUrl: string;
}

/** What a provider vouched for. */
export interface SamlAnswer {
  /** Lowercase. Only the provider's word: check that the domain is its own. */
  email: string;
  /** The request it answers: check that it was made, for this provider, and spend it. */
  requestId: string;
}

/** A response that isn't good enough. Its message is for the server's log, never for the page. */
export class SamlRefusedError extends Error {
  override readonly name = "SamlRefusedError";
}

/** How long a sign-in may take at the provider, and how old an answer may be. */
export const SAML_MINUTES = 10;
/** How far a provider's clock may be from ours. */
const SKEW_MS = 60_000;
const MAX_BYTES = 256 * 1024;

const ALGORITHMS: ReadonlySet<string> = new Set([
  // Signatures, digests, canonicalization and the one transform.
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
  "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512",
  "http://www.w3.org/2001/04/xmlenc#sha256",
  "http://www.w3.org/2001/04/xmlenc#sha512",
  "http://www.w3.org/2001/10/xml-exc-c14n#",
  "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
]);
const EMAIL_FORMAT = "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress";
const BEARER = "urn:oasis:names:tc:SAML:2.0:cm:bearer";
const REQUEST_ID = /^_[0-9a-f]{40}$/;
/** One plain address, with nothing a parser further on could read two ways. */
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9.-]{3,253}$/;

const refuse = (why: string): never => {
  throw new SamlRefusedError(why);
};

function library(idp: SamlProvider, sp: SamlServiceProvider, over: Partial<SamlConfig> = {}): SAML {
  return new SAML({
    idpCert: idp.certificate,
    idpIssuer: idp.entityId,
    entryPoint: idp.ssoUrl,
    issuer: sp.entityId,
    callbackUrl: sp.acsUrl,
    audience: sp.entityId,
    identifierFormat: EMAIL_FORMAT,
    // How the person proves who they are is the provider's business.
    disableRequestedAuthnContext: true,
    // The assertion itself, whatever signs the response around it.
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    acceptedClockSkewMs: SKEW_MS,
    maxAssertionAgeMs: SAML_MINUTES * 60_000,
    // Checked below, on the signed assertion, and spent in the database: the library's own store is
    // this process's memory.
    validateInResponseTo: ValidateInResponseTo.never,
    rejectReplayedAssertions: false,
    ...over,
  });
}

/** A new request's id: unguessable, and never starting with a digit, which XML doesn't allow. */
export function newSamlRequestId(): string {
  return `_${randomBytes(20).toString("hex")}`;
}

/** Where to send the browser to sign in. No RelayState: where to go after is saved with the request. */
export function samlRequestUrl(
  idp: SamlProvider,
  sp: SamlServiceProvider,
  requestId: string,
): Promise<string> {
  return library(idp, sp, { generateUniqueId: () => requestId }).getAuthorizeUrlAsync("", {});
}

/** What the customer's provider can be set up from. */
export function samlMetadata(sp: SamlServiceProvider): string {
  return generateServiceProviderMetadata({
    issuer: sp.entityId,
    callbackUrl: sp.acsUrl,
    identifierFormat: EMAIL_FORMAT,
    wantAssertionsSigned: true,
  });
}

/**
 * Turns away what no provider needs to send, by the message's text alone. It reads nothing from the
 * message, so it can only refuse: a way past it leads to the library's checks, not around them.
 */
function screen(encoded: string): string {
  if (encoded.length > MAX_BYTES * 1.4) refuse("too big");
  const packed = encoded.replace(/[\r\n\t ]+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(packed)) refuse("not base64");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(packed, "base64"));
  } catch {
    return refuse("not UTF-8");
  }
  if (text.length > MAX_BYTES) refuse("too big");
  // DTDs and entities, comments and CDATA sections all start so, and nothing else in XML does.
  if (text.includes("<!")) refuse("a DTD, comment or CDATA section");
  const rest = text.replace(/^\s*<\?xml [^?<>]*\?>/, "");
  if (rest.includes("<?")) refuse("a processing instruction");
  // Every algorithm named must be one allowed, and the word may appear no other way: in another
  // case or quotes, or with its value spelled in character references.
  const named = [...rest.matchAll(/\sAlgorithm="([^"]*)"/g)];
  if (named.length !== (rest.match(/algorithm/gi) ?? []).length)
    refuse("an algorithm oddly written");
  for (const [, algorithm = ""] of named) {
    if (!ALGORITHMS.has(algorithm)) refuse("an algorithm that isn't allowed");
  }
  return packed;
}

/** The assertion as the library parsed it: every element a list, attributes under `$`, text in `_`. */
interface Node {
  $?: Record<string, string>;
  _?: string;
  [child: string]: Node[] | Record<string, string> | string | undefined;
}

/** The only child of that name, or a refusal: two of anything is one too many to choose between. */
function only(parent: Node, name: string): Node {
  const found = parent[name];
  if (!Array.isArray(found) || found.length !== 1 || typeof found[0] !== "object") {
    return refuse(`not exactly one ${name}`);
  }
  return found[0];
}

/** A time that must be there, in milliseconds. */
function time(node: Node, name: string): number {
  const value = node.$?.[name] ?? "";
  // In UTC, as SAML says, so there's no zone to guess.
  const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)
    ? Date.parse(value)
    : NaN;
  return Number.isNaN(at) ? refuse(`no ${name}`) : at;
}

/** Every rule on the assertion, in the bytes the provider's certificate signed. */
function check(
  assertion: Node,
  idp: SamlProvider,
  sp: SamlServiceProvider,
  now: number,
): SamlAnswer {
  if (only(assertion, "Issuer")._ !== idp.entityId) refuse("another issuer");
  const issued = time(assertion, "IssueInstant");
  if (issued > now + SKEW_MS) refuse("issued in the future");
  if (issued < now - SAML_MINUTES * 60_000 - SKEW_MS) refuse("issued too long ago");

  const conditions = only(assertion, "Conditions");
  if (time(conditions, "NotOnOrAfter") <= now - SKEW_MS) refuse("its conditions have passed");
  if (conditions.$?.NotBefore !== undefined && time(conditions, "NotBefore") > now + SKEW_MS) {
    refuse("its conditions haven't begun");
  }
  if (only(only(conditions, "AudienceRestriction"), "Audience")._ !== sp.entityId) {
    refuse("another audience");
  }

  const subject = only(assertion, "Subject");
  const confirmation = only(subject, "SubjectConfirmation");
  if (confirmation.$?.Method !== BEARER) refuse("not a bearer confirmation");
  const data = only(confirmation, "SubjectConfirmationData");
  if (!data.$ || data.$.Recipient !== sp.acsUrl) return refuse("another recipient");
  if (time(data, "NotOnOrAfter") <= now - SKEW_MS) refuse("its confirmation has passed");
  if (data.$.NotBefore !== undefined && time(data, "NotBefore") > now + SKEW_MS) {
    refuse("its confirmation hasn't begun");
  }
  const requestId = data.$.InResponseTo ?? "";
  if (!REQUEST_ID.test(requestId)) refuse("it answers no request");

  const email = plainAddress(only(subject, "NameID")._) ?? "";
  if (!EMAIL.test(email)) refuse("its subject isn't an email address");
  return { email, requestId };
}

/**
 * What the provider vouched for in a posted SAMLResponse (base64). Throws SamlRefusedError for
 * anything less than one assertion, signed by the registered certificate, for this install, answering
 * a request, now. It can't tell whether that request was ours or was answered before.
 */
export async function readSamlResponse(
  idp: SamlProvider,
  sp: SamlServiceProvider,
  encoded: string,
  now: number = Date.now(),
): Promise<SamlAnswer> {
  const SAMLResponse = screen(encoded);
  let profile: Awaited<ReturnType<SAML["validatePostResponseAsync"]>>["profile"];
  try {
    ({ profile } = await library(idp, sp).validatePostResponseAsync({ SAMLResponse }));
  } catch (error) {
    // Its own words say which check failed, and can quote the message: the first line, cut short.
    const why = error instanceof Error ? (error.message.split("\n")[0] ?? "") : "";
    return refuse(`the library refused it: ${why.slice(0, 200)}`);
  }
  const parsed = profile?.getAssertion?.() as { Assertion?: Node } | undefined;
  if (typeof parsed?.Assertion !== "object") return refuse("no assertion");
  return check(parsed.Assertion, idp, sp, now);
}
