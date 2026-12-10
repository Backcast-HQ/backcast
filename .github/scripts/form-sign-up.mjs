// Signs up through the app's sign-up form the way a browser without JavaScript does: read the
// form's hidden server-action fields from /sign-up, then post them with the person's details.
// Prints "created" when the form redirects (the account exists and is signed in), "refused" when
// the page comes back saying sign-up is by invitation, and fails on anything else. With --demo, it
// then opens home as the new person, who has no workspace yet, and prints "created demo" when home
// offers the demo workspace (the web app sees BACKCAST_DEMO=on) or "created no-demo" when it doesn't.
// Usage: node form-sign-up.mjs <base url> <email> [--demo]
const [base, email, flag] = process.argv.slice(2);
if (!base || !email || (flag !== undefined && flag !== "--demo")) {
  console.error("usage: node form-sign-up.mjs <base url> <email> [--demo]");
  process.exit(2);
}

const decode = (s) =>
  s
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

const page = await fetch(new URL("/sign-up", base));
if (!page.ok) throw new Error(`GET /sign-up answered ${page.status}`);
const html = await page.text();

const form = new FormData();
for (const [input] of html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
  const name = /name="([^"]*)"/.exec(input)?.[1];
  const value = /value="([^"]*)"/.exec(input)?.[1] ?? "";
  if (name) form.append(decode(name), decode(value));
}
if (![...form.keys()].some((k) => k.startsWith("$ACTION"))) {
  throw new Error("the sign-up page has no server-action form");
}
form.append("name", "Owner");
form.append("email", email);
// Test-only: the account lives only as long as the CI container.
form.append("password", "ci-only-password-not-secret");

const response = await fetch(new URL("/sign-up", base), {
  method: "POST",
  body: form,
  redirect: "manual",
});
if (response.status === 303 || response.status === 307) {
  if (flag === "--demo") {
    // The new person's session, as a browser would send it.
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const home = await fetch(new URL("/", base), { headers: { cookie }, redirect: "manual" });
    if (!home.ok) throw new Error(`GET / answered ${home.status}`);
    const offered = (await home.text()).includes("Open the demo workspace");
    console.log(offered ? "created demo" : "created no-demo");
  } else {
    console.log("created");
  }
} else if (response.status === 200 && (await response.text()).includes("by invitation only")) {
  console.log("refused");
} else {
  throw new Error(`POST /sign-up answered ${response.status}`);
}
