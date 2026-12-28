// backcast reset-password <email>
// Prints a link that sets a new password for an account, for whoever runs the server to pass on: the
// way back in on an install that can't send email (ADR 0065). Runs as backcast_system through
// DATABASE_SYSTEM_URL. The link is a credential: it goes to standard output and nowhere else.
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { issuePasswordReset, PASSWORD_RESET_MINUTES, passwordResetUrl } from "./password-resets.ts";

const [email, ...rest] = process.argv.slice(2);
if (!email || rest.length > 0 || !email.includes("@")) {
  console.error(
    "Usage: backcast reset-password <email>\nPrints a link that sets a new password for that account.",
  );
  process.exit(64);
}
const url = process.env.DATABASE_SYSTEM_URL;
const baseURL = process.env.BACKCAST_BASE_URL;
if (!url || !baseURL) {
  console.error(
    "DATABASE_SYSTEM_URL and BACKCAST_BASE_URL must be set, as they are for the web app",
  );
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const made = await issuePasswordReset(drizzle(pool), email, { mailed: false });
  if (made) {
    console.log(`Send this link to whoever ${made.email} belongs to, and to nobody else:`);
    console.log("");
    console.log(`  ${passwordResetUrl(baseURL, made.token)}`);
    console.log("");
    console.log(
      `It works once, for ${PASSWORD_RESET_MINUTES} minutes. The new password signs them out everywhere else.`,
    );
    const { origin, hostname } = new URL(baseURL);
    if (/^(?:localhost|127\..*|\[::1\])$/.test(hostname)) {
      console.log("");
      console.log(
        `${origin} opens only on this machine. For anyone else, put the address they open Backcast at in its place, or set BACKCAST_BASE_URL to that address and run this again.`,
      );
    }
  } else {
    console.error(`There's no account for ${email.trim().toLowerCase()} on this install.`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
