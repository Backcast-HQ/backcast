// A stand-in for Google's and Microsoft's token endpoints during sign-in, loaded into the browser
// checks' app with `node --import` (see playwright.config.ts and playwright.subdomains.config.ts). The
// spec answers the browser's trip to the provider itself, sending back a code that starts with CODE;
// this exchanges only such a code, for an unsigned ID token naming the email the code carries, vouched
// for unless the code ends ".unvouched". Every other request goes to the real fetch untouched.
// Test-only: nothing in the app loads it.

const CODE = "e2e-sign-in.";
const GOOGLE = "https://oauth2.googleapis.com/token";
const MICROSOFT = /^https:\/\/login\.microsoftonline\.com\/[^/]+\/oauth2\/v2\.0\/token$/;

const realFetch = globalThis.fetch;

/** An unsigned JWT: Better Auth reads the profile from it after its own exchange. */
function idToken(claims) {
  return (
    [{ alg: "none", typ: "JWT" }, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".") + "."
  );
}

const google = (email, vouched) => ({
  iss: "https://accounts.google.com",
  aud: process.env.BACKCAST_GOOGLE_CLIENT_ID ?? "",
  sub: `e2e-${email}`,
  email,
  email_verified: vouched,
  name: "E2E Google user",
});
const microsoft = (email, vouched) => ({
  iss: "https://login.microsoftonline.com/e2e/v2.0",
  aud: process.env.BACKCAST_MICROSOFT_CLIENT_ID ?? "",
  sub: `e2e-${email}`,
  oid: `e2e-${email}`,
  email,
  name: "E2E Microsoft user",
  // Only then has Microsoft checked whose the address is.
  ...(vouched ? { xms_edov: true } : {}),
});

globalThis.fetch = async function fetch(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const claims = url === GOOGLE ? google : MICROSOFT.test(url) ? microsoft : null;
  if (!claims) return realFetch(input, init);
  // Only the token endpoints are read here, and their body is a short form.
  const request = new Request(input, init);
  const code = new URLSearchParams(await request.clone().text()).get("code") ?? "";
  if (!code.startsWith(CODE)) return realFetch(request);
  const [encoded = "", unvouched] = code.slice(CODE.length).split(".");
  const email = Buffer.from(encoded, "base64url").toString();
  return Response.json({
    access_token: "e2e-access-token",
    token_type: "Bearer",
    expires_in: 3600,
    id_token: idToken(claims(email, unvouched !== "unvouched")),
  });
};
