// What a SAML response must be to sign anyone in (ADR 0064), against an identity provider that signs
// good ones and bad ones. Every attack here must stay refused whatever version the library moves to.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  newSamlRequestId,
  readSamlResponse,
  samlMetadata,
  SamlRefusedError,
  samlRequestUrl,
} from "../src/index.ts";
import {
  assertionXml,
  encode,
  makeKeys,
  responseXml,
  sign,
  type AssertionFields,
  type SignOptions,
} from "./test-idp.ts";

const keys = makeKeys();
const others = makeKeys();
const idp = {
  entityId: "https://idp.customer.example",
  ssoUrl: "https://idp.customer.example/sso?tenant=1",
  certificate: keys.certificate,
};
const sp = {
  entityId: "https://app.example.com/auth/sso/metadata/p1",
  acsUrl: "https://app.example.com/auth/sso/acs/p1",
};
const requestId = newSamlRequestId();
const victim = "victim@customer.example";

const assertion = (over: Partial<AssertionFields> = {}) =>
  assertionXml({
    audience: sp.entityId,
    recipient: sp.acsUrl,
    inResponseTo: requestId,
    ...over,
  });
const signed = (over: Partial<AssertionFields> = {}, options: SignOptions = {}, by = keys) =>
  sign(assertion(over), by, options);
const read = (xml: string) => readSamlResponse(idp, sp, encode(xml));
const refused = async (xml: string, why?: RegExp) => {
  const result = read(xml);
  await expect(result).rejects.toThrow(SamlRefusedError);
  if (why) await expect(result).rejects.toThrow(why);
};
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

describe("asking a provider", () => {
  it("sends the browser to its address with our request, and nothing of where it's going", async () => {
    const url = new URL(await samlRequestUrl(idp, sp, requestId));
    expect(`${url.origin}${url.pathname}`).toBe("https://idp.customer.example/sso");
    expect([...url.searchParams.keys()].sort()).toEqual(["SAMLRequest", "tenant"]);
    const xml = inflateRawSync(
      Buffer.from(url.searchParams.get("SAMLRequest") ?? "", "base64"),
    ).toString();
    expect(xml).toContain(`ID="${requestId}"`);
    expect(xml).toContain(sp.acsUrl);
    expect(xml).toContain(sp.entityId);
    expect(newSamlRequestId()).not.toBe(requestId);
  });

  it("gives the customer what to set up", () => {
    const xml = samlMetadata(sp);
    expect(xml).toContain(`entityID="${sp.entityId}"`);
    expect(xml).toContain(`Location="${sp.acsUrl}"`);
    expect(xml).toContain('WantAssertionsSigned="true"');
  });
});

describe("a good response", () => {
  it("says whom the provider vouches for, and which request it answers", async () => {
    const answer = { email: "ada@customer.example", requestId };
    expect(await read(responseXml(signed()))).toEqual(answer);
    expect(await read(`<?xml version="1.0" encoding="UTF-8"?>\n${responseXml(signed())}`)).toEqual(
      answer,
    );
    const sha512 = {
      signature: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512",
      digest: "http://www.w3.org/2001/04/xmlenc#sha512",
    };
    expect(await read(responseXml(signed({}, sha512)))).toEqual(answer);
    // Signed both ways, as many providers do.
    const both = sign(responseXml(signed()), keys, { element: "Response" });
    expect(await read(both)).toEqual(answer);
    expect(await read(responseXml(signed({ email: " Ada@Customer.Example " })))).toEqual(answer);
  });
});

describe("a signature", () => {
  it("must be there, on the assertion, by the registered certificate", async () => {
    await refused(responseXml(assertion()));
    await refused(responseXml(signed({}, {}, others)));
    // The response signed around an assertion that isn't.
    await refused(sign(responseXml(assertion()), keys, { element: "Response" }));
    // A key in the message is never the one that counts.
    const own = signed({}, {}, others);
    expect(own).not.toContain(keys.certificate.split("\n")[1]);
    await refused(responseXml(own));
  });

  it("covers everything that's read: changing any of it breaks it", async () => {
    const good = responseXml(signed());
    for (const [from, to] of [
      ["ada@customer.example", victim],
      [sp.entityId, "https://evil.example"],
      [sp.acsUrl, "https://evil.example"],
      [requestId, newSamlRequestId()],
    ] as const) {
      const changed = good.replace(from, to);
      expect(changed).not.toBe(good);
      await refused(changed);
    }
  });

  it("can't be wrapped: a real one elsewhere in the message vouches for nothing else", async () => {
    // The provider's own genuine assertion for a person an attacker may be, moved about.
    const real = signed({ id: "_real" });
    const signature = /<Signature[\s\S]*<\/Signature>/.exec(real)?.[0] ?? "";
    expect(signature).not.toBe("");
    const evil = (extra = "", id = "_evil") => assertion({ email: victim, id, extra });
    const withSignature = (xml: string) =>
      xml.replace("</saml:Issuer>", `</saml:Issuer>${signature}`);
    for (const xml of [
      // XSW1 and 2: the original response or assertion beside a forged one.
      responseXml(evil() + real),
      responseXml(real + evil()),
      // XSW3 and 4: one inside the other.
      responseXml(evil(real)),
      responseXml(withSignature(evil(real))),
      // XSW5 and 6: the forged one wears the real signature.
      responseXml(withSignature(evil())),
      responseXml(withSignature(evil()) + real),
      // The same ID twice.
      responseXml(withSignature(evil("", "_real"))),
      responseXml(withSignature(evil(real, "_real"))),
      // XSW7 and 8: the real one in an extension or an object.
      responseXml(evil(), { extra: `<samlp:Extensions>${real}</samlp:Extensions>` }),
      responseXml(
        withSignature(evil()).replace("</Signature>", `<Object>${real}</Object></Signature>`),
      ),
      // Outside the response altogether.
      responseXml(evil()) + real,
      `<x>${responseXml(evil())}${real}</x>`,
    ]) {
      const result = await read(xml).catch((error: unknown) => error);
      expect(result, xml.slice(0, 200)).toBeInstanceOf(SamlRefusedError);
      // For the signature or the shape, never for something else about the forgery.
      expect((result as Error).message).toMatch(/Invalid signature|Only one element can be added/);
    }
  });

  it("can't use an algorithm that's weak, or named in a way to slip past", async () => {
    const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
    await refused(
      responseXml(signed({}, { signature: "http://www.w3.org/2000/09/xmldsig#rsa-sha1" })),
      /isn't allowed/,
    );
    await refused(
      responseXml(signed({}, { digest: "http://www.w3.org/2000/09/xmldsig#sha1" })),
      /isn't allowed/,
    );
    await refused(responseXml(signed({}, { canonicalization: c14n })), /isn't allowed/);
    const good = responseXml(signed());
    const hmac = "http://www.w3.org/2000/09/xmldsig#hmac-sha1";
    await refused(good.replace(/Algorithm="[^"]*rsa-sha256"/, `Algorithm="${hmac}"`), /allowed/);
    await refused(good.replace(/Algorithm="([^"]*rsa-sha256)"/, "Algorithm='$1'"), /oddly/);
    await refused(good.replace(/Algorithm="http:/, 'Algorithm="http&#58;'), /isn't allowed/);
    await refused(good.replace(/ Algorithm="/, ' x:Algorithm="'), /oddly/);
  });
});

describe("a message", () => {
  it("has no DTD, entity, comment, CDATA section or processing instruction", async () => {
    const good = responseXml(signed());
    for (const xml of [
      `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${good}`,
      `<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]>${good}`,
      // The comment that splits a name in two: "victim@customer.example<!---->.evil.example".
      responseXml(signed({ email: `${victim}<!---->.evil.example` })),
      responseXml(signed({ email: `<![CDATA[${victim}]]>` })),
    ]) {
      await refused(xml, /DTD, comment or CDATA/);
    }
    await refused(`<?xml version="1.0"?><?x y?>${good}`, /processing instruction/);
    await refused(responseXml(signed(), { extra: "<?x y?>" }), /processing instruction/);
  });

  it("is base64 of a small UTF-8 document", async () => {
    for (const odd of ["", "%%%", "PHg+", encode("nonsense"), encode("<x/>")]) {
      await expect(readSamlResponse(idp, sp, odd)).rejects.toThrow(SamlRefusedError);
    }
    const utf16 = Buffer.from(responseXml(signed()), "utf16le").toString("base64");
    await expect(readSamlResponse(idp, sp, utf16)).rejects.toThrow(SamlRefusedError);
    await expect(readSamlResponse(idp, sp, "/w==")).rejects.toThrow(/not UTF-8/);
    await refused(responseXml(signed(), { extra: "x".repeat(300_000) }), /too big/);
  });
});

describe("what the provider signed", () => {
  it.each<[string, RegExp, Partial<AssertionFields>]>([
    ["from another issuer", /Unknown SAML issuer/, { issuer: "https://idp.other.example" }],
    [
      "for another audience",
      /audience mismatch/,
      { audience: "https://app.example.com/auth/sso/metadata/p2" },
    ],
    ["for no audience", /no AudienceRestriction/, { audience: null }],
    [
      "for another address",
      /another recipient/,
      { recipient: "https://app.example.com/auth/sso/acs/p2" },
    ],
    [
      "for an address that only starts like ours",
      /another recipient/,
      { recipient: `${sp.acsUrl}.evil.example` },
    ],
    ["for no address", /another recipient/, { recipient: null }],
    [
      "answering no request, as when it's started at the provider",
      /answers no request/,
      { inResponseTo: null },
    ],
    ["answering a request that can't be ours", /answers no request/, { inResponseTo: "_x" }],
    [
      "by another method",
      /not a bearer/,
      { method: "urn:oasis:names:tc:SAML:2.0:cm:sender-vouches" },
    ],
    ["with no end", /parsing NotOnOrAfter/, { notOnOrAfter: null }],
    ["with no end to its confirmation", /parsing NotOnOrAfter/, { confirmNotOnOrAfter: null }],
    ["that has ended", /assertion expired/, { notOnOrAfter: minutes(-2) }],
    [
      "whose confirmation has ended",
      /No valid subject confirmation/,
      { confirmNotOnOrAfter: minutes(-2) },
    ],
    ["that hasn't begun", /not yet valid/, { notBefore: minutes(2) }],
    [
      "written long ago but still open",
      /No valid subject confirmation/,
      { issuedAt: minutes(-12), notOnOrAfter: minutes(600) },
    ],
    ["from the future", /in the future/, { issuedAt: minutes(3) }],
    ["about nobody", /isn't an email address/, { email: "" }],
    ["about a name that isn't an address", /isn't an email address/, { email: "ada" }],
    [
      "about two addresses",
      /isn't an email address/,
      { email: "a@customer.example,b@evil.example" },
    ],
    [
      "about an address with two domains",
      /isn't an email address/,
      { email: "a@evil.example@customer.example" },
    ],
    [
      "about an address with a space in it",
      /isn't an email address/,
      { email: "a @customer.example" },
    ],
    [
      "about an address in other letters",
      /isn't an email address/,
      { email: "а@customer.example" },
    ],
    [
      "with a second audience",
      /exactly one Audience/,
      {
        audience: `${sp.entityId}</saml:Audience><saml:Audience>https://evil.example`,
      },
    ],
    [
      "with a second subject",
      /exactly one Subject/,
      { extra: `<saml:Subject><saml:NameID>${victim}</saml:NameID></saml:Subject>` },
    ],
  ])("is refused %s", async (_, why, over) => {
    await refused(responseXml(signed(over)), why);
  });

  it("may be a minute out", async () => {
    const near = {
      issuedAt: new Date(Date.now() + 30_000),
      notBefore: new Date(Date.now() + 30_000),
    };
    expect(await read(responseXml(signed(near)))).toMatchObject({ requestId });
  });

  it("isn't quoted whole in what's logged", async () => {
    const error = await read(responseXml(signed({}, {}, others))).catch((e: unknown) => e);
    expect((error as Error).message.length).toBeLessThan(260);
    expect((error as Error).message).not.toContain("ada@customer.example");
  });
});

describe("the SAML library", () => {
  const load = createRequire(import.meta.url);
  const from = createRequire(load.resolve("@node-saml/node-saml"));
  const version = (name: string, resolve = from) => {
    const entry = resolve.resolve(name).replaceAll("\\", "/");
    const root = entry.slice(0, entry.lastIndexOf(`/${name}/`) + name.length + 1);
    const { version: v } = JSON.parse(readFileSync(`${root}/package.json`, "utf8")) as {
      version: string;
    };
    return v;
  };
  const atLeast = (v: string, floor: string) => {
    const [a, b] = [v, floor].map((x) => x.split(".").map(Number));
    for (let i = 0; i < 3; i++) {
      const by = (a?.[i] ?? 0) - (b?.[i] ?? 0);
      if (by !== 0) return by > 0;
    }
    return true;
  };

  it("is pinned, and past every advisory in ADR 0064, with what it depends on", () => {
    const { dependencies } = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(dependencies["@node-saml/node-saml"]).toBe(version("@node-saml/node-saml", load));
    for (const [name, floor] of [
      ["xml-crypto", "6.0.1"],
      ["@xmldom/xmldom", "0.8.15"],
      ["xml2js", "0.5.0"],
    ] as const) {
      expect(atLeast(version(name), floor), `${name} ${version(name)}`).toBe(true);
    }
    expect(atLeast(version("@node-saml/node-saml", load), "5.1.0")).toBe(true);
  });
});
