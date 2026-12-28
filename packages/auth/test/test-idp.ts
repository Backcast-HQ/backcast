// An identity provider for tests: it signs what a real one would, and what no honest one would, since
// the customer runs the real one. Signed with xml-crypto, which the library under test uses to check;
// a development dependency only. The key is made for each run and never saved to the repo.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignedXml } from "xml-crypto";

export interface Keys {
  /** PEM. */
  certificate: string;
  privateKey: string;
}

/** A fresh key and a self-signed certificate for it. */
export function makeKeys(): Keys {
  const dir = mkdtempSync(join(tmpdir(), "backcast-idp-"));
  try {
    const [cert, key] = [join(dir, "c.pem"), join(dir, "k.pem")];
    execFileSync(
      "openssl",
      [
        ..."req -x509 -nodes -newkey rsa:2048 -days 2 -subj /CN=test-idp".split(" "),
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    return { certificate: readFileSync(cert, "utf8"), privateKey: readFileSync(key, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface AssertionFields {
  issuer: string;
  email: string;
  audience: string | null;
  recipient: string | null;
  inResponseTo: string | null;
  method: string;
  issuedAt: Date;
  notBefore: Date | null;
  notOnOrAfter: Date | null;
  confirmNotOnOrAfter: Date | null;
  id: string;
  /** More, put before the assertion's end. */
  extra: string;
}

const iso = (d: Date) => d.toISOString();
const attr = (name: string, value: string | null) => (value === null ? "" : ` ${name}="${value}"`);
const SAML = `xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"`;

/** An assertion as a provider writes one, unsigned; `over` changes any part of it. */
export function assertionXml(over: Partial<AssertionFields> = {}): string {
  const now = Date.now();
  const f: AssertionFields = {
    issuer: "https://idp.customer.example",
    email: "ada@customer.example",
    audience: "",
    recipient: "",
    inResponseTo: null,
    method: "urn:oasis:names:tc:SAML:2.0:cm:bearer",
    issuedAt: new Date(now),
    notBefore: new Date(now - 30_000),
    notOnOrAfter: new Date(now + 300_000),
    confirmNotOnOrAfter: new Date(now + 300_000),
    id: `_a${now.toString(16)}${Math.random().toString(16).slice(2)}`,
    extra: "",
    ...over,
  };
  const audience =
    f.audience === null
      ? ""
      : `<saml:AudienceRestriction><saml:Audience>${f.audience}</saml:Audience></saml:AudienceRestriction>`;
  return (
    `<saml:Assertion ${SAML} ID="${f.id}" Version="2.0" IssueInstant="${iso(f.issuedAt)}">` +
    `<saml:Issuer>${f.issuer}</saml:Issuer>` +
    `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${f.email}</saml:NameID>` +
    `<saml:SubjectConfirmation Method="${f.method}"><saml:SubjectConfirmationData` +
    `${attr("InResponseTo", f.inResponseTo)}${attr("Recipient", f.recipient)}` +
    `${attr("NotOnOrAfter", f.confirmNotOnOrAfter && iso(f.confirmNotOnOrAfter))}/>` +
    `</saml:SubjectConfirmation></saml:Subject>` +
    `<saml:Conditions${attr("NotBefore", f.notBefore && iso(f.notBefore))}` +
    `${attr("NotOnOrAfter", f.notOnOrAfter && iso(f.notOnOrAfter))}>${audience}</saml:Conditions>` +
    `<saml:AuthnStatement AuthnInstant="${iso(f.issuedAt)}"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
    `${f.extra}</saml:Assertion>`
  );
}

export interface SignOptions {
  /** Which element is signed, by its local name. */
  element?: "Assertion" | "Response";
  signature?: string;
  digest?: string;
  canonicalization?: string;
}

/** Signs an element of the document, putting the signature after its issuer as SAML has it. */
export function sign(xml: string, { privateKey, certificate }: Keys, options: SignOptions = {}) {
  const { element = "Assertion" } = options;
  const path = `//*[local-name(.)='${element}']`;
  const canonicalization = options.canonicalization ?? "http://www.w3.org/2001/10/xml-exc-c14n#";
  const signer = new SignedXml({
    privateKey,
    publicCert: certificate,
    signatureAlgorithm: options.signature ?? "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: canonicalization as never,
  });
  signer.addReference({
    xpath: path,
    transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", canonicalization],
    digestAlgorithm: options.digest ?? "http://www.w3.org/2001/04/xmlenc#sha256",
  });
  signer.computeSignature(xml, {
    location: { reference: `${path}/*[local-name(.)='Issuer']`, action: "after" },
  });
  return signer.getSignedXml();
}

/** A response around whatever is given, unsigned. */
export function responseXml(
  assertions: string,
  { inResponseTo = null as string | null, destination = null as string | null, extra = "" } = {},
): string {
  return (
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ${SAML} ID="_r${Math.random().toString(16).slice(2)}" Version="2.0" IssueInstant="${iso(new Date())}"${attr("InResponseTo", inResponseTo)}${attr("Destination", destination)}>` +
    `<saml:Issuer>https://idp.customer.example</saml:Issuer>` +
    `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
    `${extra}${assertions}</samlp:Response>`
  );
}

export const encode = (xml: string) => Buffer.from(xml, "utf8").toString("base64");
