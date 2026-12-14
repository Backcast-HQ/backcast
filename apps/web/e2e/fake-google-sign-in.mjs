// A stand-in for Google's token endpoint during sign-in, loaded into the subdomain checks' app with
// `node --import` (see playwright.subdomains.config.ts). The spec answers the browser's trip to
// Google itself, sending back a code that starts with CODE; this exchanges only such a code, for
// an unsigned ID token naming the email the code carries. Every other request goes to the real
// fetch untouched. Test-only: nothing in the app loads it.

const CODE = "e2e-sign-in.";
const TOKEN = "https://oauth2.googleapis.com/token";

const realFetch = globalThis.fetch;

/** An unsigned JWT: Better Auth reads the profile from it after its own exchange. */
function idToken(email) {
  const claims = {
    iss: "https://accounts.google.com",
    aud: process.env.BACKCAST_GOOGLE_CLIENT_ID ?? "",
    sub: `e2e-${email}`,
    email,
    email_verified: true,
    name: "E2E Google user",
  };
  return (
    [{ alg: "none", typ: "JWT" }, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".") + "."
  );
}

globalThis.fetch = async function fetch(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url !== TOKEN) return realFetch(input, init);
  // Only Google's token endpoint is read here, and its body is a short form.
  const request = new Request(input, init);
  const code = new URLSearchParams(await request.clone().text()).get("code") ?? "";
  if (!code.startsWith(CODE)) return realFetch(request);
  const email = Buffer.from(code.slice(CODE.length), "base64url").toString();
  return Response.json({
    access_token: "e2e-google-access-token",
    token_type: "Bearer",
    expires_in: 3600,
    id_token: idToken(email),
  });
};
