// What an outside email looks like on the wire (CR-25, ADR 0059): sent through the core's own
// sender to a real SMTP server, so the headers are the ones a mail program reads.
import { noticeEmail, senderAddress, sendEmail } from "@backcast/core/email";
import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const seen: { raw: string; from: string }[] = [];
const server = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS"],
  onData(stream, session, done) {
    const chunks: Buffer[] = [];
    stream.on("data", (c: Buffer) => chunks.push(c));
    stream.on("end", () => {
      const from = session.envelope.mailFrom;
      seen.push({ raw: Buffer.concat(chunks).toString(), from: from ? from.address : "" });
      done();
    });
  },
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.server.address() as AddressInfo;
  vi.stubEnv("BACKCAST_SMTP_URL", `smtp://127.0.0.1:${port}`);
  vi.stubEnv("BACKCAST_EMAIL_FROM", "Backcast <reports@install.example>");
  vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => server.close(resolve));
});

it("carries the name, the reply address, the opt-out headers and the PDF, from the install's address", async () => {
  await sendEmail({
    ...noticeEmail({
      to: "ana@client.example",
      subject: "November report",
      paragraphs: ["Hello."],
      footer: "Acme sent you this with Backcast.",
      brand: {
        name: "Harbor Tea",
        logo: { contentType: "image/png", content: Buffer.from("png"), background: null },
      },
      unsubscribeUrl: "https://app.example.com/unsubscribe/x",
    }),
    fromName: "Acme, Inc.",
    replyTo: "owner@acme.example",
    headers: {
      "List-Unsubscribe": "<https://app.example.com/api/unsubscribe/x>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    attachments: [
      { filename: "November.pdf", contentType: "application/pdf", content: Buffer.from("%PDF-") },
    ],
  });
  const [mail] = seen;
  const head = mail?.raw.split("\r\n\r\n")[0] ?? "";
  expect(mail?.from).toBe("reports@install.example");
  expect(head).toContain('From: "Acme, Inc." <reports@install.example>');
  expect(head).toContain("Reply-To: owner@acme.example");
  expect(head).toContain("List-Unsubscribe: <https://app.example.com/api/unsubscribe/x>");
  expect(head).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  expect(mail?.raw).toContain("Content-Disposition: attachment; filename=November.pdf");
});

it("keeps a name with a line break in one header, whoever let it through", async () => {
  seen.length = 0;
  await sendEmail({
    to: "ana@client.example",
    subject: "Hi",
    text: "Hi",
    fromName: "Acme\r\nBcc: someone@else.example",
  });
  expect(seen[0]?.raw.split("\r\n\r\n")[0]).not.toMatch(/^Bcc:/im);
});

it("reads the address out of either form of the sender setting", () => {
  expect(senderAddress("Backcast <a@b.example>")).toBe("a@b.example");
  expect(senderAddress(" a@b.example ")).toBe("a@b.example");
});
