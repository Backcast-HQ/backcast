// OAuth2 client credentials (ADR 0027): the login's client ID and secret traded for an access token
// at its token URL, through the same guarded transport as every request. The token lives in memory
// for one read and is never stored; requests use it as `{{secret.access_token}}`.
import { PermanentError, ReauthRequiredError } from "@backcast/connectors-sdk";
import type { Credentials } from "./config.ts";
import { parseJson, walk } from "./records.ts";
import { send, type TransportOptions } from "./transport.ts";

/** An access token for the login's client, from its token URL. */
export async function clientCredentialsToken(
  login: Credentials,
  opts: TransportOptions,
): Promise<string> {
  const oauth = login.oauth;
  if (!oauth) throw new PermanentError("the login has no token URL");
  const id = login.secrets.client_id ?? "";
  const secret = login.secrets.client_secret ?? "";
  const form = new URLSearchParams({ grant_type: "client_credentials" });
  if (oauth.scope) form.set("scope", oauth.scope);
  const headers: [string, string][] = [
    ["Content-Type", "application/x-www-form-urlencoded"],
    ["Accept", "application/json"],
  ];
  if (oauth.clientAuth === "basic") {
    // RFC 6749 2.3.1: each part form-encoded before joining.
    const enc = (v: string) => new URLSearchParams({ v }).toString().slice(2);
    headers.push([
      "Authorization",
      `Basic ${Buffer.from(`${enc(id)}:${enc(secret)}`).toString("base64")}`,
    ]);
  } else {
    form.set("client_id", id);
    form.set("client_secret", secret);
  }
  const answer = await send(
    { method: "POST", url: oauth.tokenUrl, headers, body: form.toString(), sentSecret: true },
    opts,
    1024 * 1024,
  );
  const origin = new URL(oauth.tokenUrl).origin;
  // A refused client is the login's to fix (RFC 6749 5.2: 400 invalid_client, or 401).
  if (answer.status === 400 || answer.status === 401) {
    throw new ReauthRequiredError(`${origin} refused the client credentials (${answer.status})`);
  }
  if (answer.status < 200 || answer.status >= 300) {
    throw new PermanentError(`${origin} answered ${answer.status} for a token`);
  }
  const token = walk(parseJson(answer.text), ["access_token"]);
  if (typeof token !== "string" || token === "") {
    throw new PermanentError(`${origin} sent no access token`);
  }
  return token;
}
