// A local SMTP server for the browser tests: accepts every message (any login) and writes each to
// E2E_MAIL_DIR as <n>.eml, so specs can read what the app sent. Never for anything but tests.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SMTPServer } from "smtp-server";

const dir = process.env.E2E_MAIL_DIR ?? ".e2e-mail";
const port = Number(process.env.E2E_SMTP_PORT ?? 2525);
mkdirSync(dir, { recursive: true });
let n = 0;
const server = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS"],
  onAuth: (_auth, _session, done) => done(null, { user: "e2e" }),
  onData(stream, _session, done) {
    const chunks = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", () => {
      n += 1;
      writeFileSync(join(dir, `${Date.now()}-${n}.eml`), Buffer.concat(chunks));
      done();
    });
  },
});
server.listen(port, "127.0.0.1", () => console.log(`mail catcher on ${port}, writing to ${dir}`));
