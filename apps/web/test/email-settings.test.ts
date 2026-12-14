import { describe, expect, it } from "vitest";
import { emailSettings, invitationEmail, sentNothing } from "../lib/email-settings.ts";

const BASE = "https://backcast.example.com";

describe("emailSettings", () => {
  it("is off without an SMTP URL", () => {
    expect(emailSettings({})).toBeNull();
    expect(emailSettings({ BACKCAST_SMTP_URL: "  " })).toBeNull();
  });

  it("takes any provider's SMTP URL with a sender", () => {
    for (const url of [
      "smtp://postmaster%40mg.example.com:secret@smtp.mailgun.org:587",
      "smtp://AKIAEXAMPLE:secret@email-smtp.us-east-1.amazonaws.com:587",
      "smtps://apikey:secret@smtp.sendgrid.net:465",
    ]) {
      expect(
        emailSettings({
          BACKCAST_SMTP_URL: url,
          BACKCAST_EMAIL_FROM: "Backcast <r@x.com>",
          BACKCAST_BASE_URL: BASE,
        }),
      ).toEqual({
        url,
        from: "Backcast <r@x.com>",
      });
    }
  });

  it("needs the app's full address, so emailed links open", () => {
    const smtp = { BACKCAST_SMTP_URL: "smtp://u:p@h:587", BACKCAST_EMAIL_FROM: "a@b.c" };
    expect(() => emailSettings(smtp)).toThrow("BACKCAST_BASE_URL");
    expect(() => emailSettings({ ...smtp, BACKCAST_BASE_URL: "/app" })).toThrow(
      "BACKCAST_BASE_URL",
    );
    expect(emailSettings({ ...smtp, BACKCAST_BASE_URL: BASE })).not.toBeNull();
  });

  it("names the variable that's wrong, without echoing the URL", () => {
    expect(() => emailSettings({ BACKCAST_SMTP_URL: "smtp://u:p@h:587" })).toThrow(
      "BACKCAST_EMAIL_FROM",
    );
    expect(() =>
      emailSettings({ BACKCAST_SMTP_URL: "https://u:hunter2@h", BACKCAST_EMAIL_FROM: "a@b.c" }),
    ).toThrow(/smtp:\/\/ or smtps:\/\//);
    const error = (() => {
      try {
        emailSettings({ BACKCAST_SMTP_URL: "not a url hunter2", BACKCAST_EMAIL_FROM: "a@b.c" });
      } catch (e) {
        return String(e);
      }
      return "";
    })();
    expect(error).toContain("BACKCAST_SMTP_URL");
    expect(error).not.toContain("hunter2");
  });
});

describe("invitationEmail", () => {
  const base = {
    to: "sam@example.com",
    workspace: "North Agency",
    inviter: "Jo",
    role: "member" as const,
    link: "https://b.example.com/invite/abc",
    days: 7,
  };

  it("says who invited them where, with the link in both parts", () => {
    const m = invitationEmail(base);
    expect(m.to).toBe("sam@example.com");
    // The address the inviter typed is the recipient, never part of the text.
    expect(m.text).not.toContain("sam@example.com");
    expect(m.html).not.toContain("sam@example.com");
    expect(m.subject).toBe("Jo invited you to North Agency on Backcast");
    expect(m.text).toContain("as a member");
    expect(m.text).toContain(base.link);
    expect(m.html).toContain(`href="${base.link}"`);
    expect(invitationEmail({ ...base, role: "admin" }).text).toContain("as an admin");
  });

  it("keeps names to one short line", () => {
    const m = invitationEmail({ ...base, workspace: `North\n\nURGENT: ${"x".repeat(200)}` });
    expect(m.subject).not.toContain("\n");
    expect(m.subject.length).toBeLessThan(110);
    expect(m.subject).toContain("…");
  });

  it("keeps web addresses out of names", () => {
    const m = invitationEmail({
      ...base,
      inviter: "Security alert: verify at evil.example/login",
      workspace: "Go to https://evil.example.co.uk?x=1 now",
    });
    for (const part of [m.subject, m.text, m.html]) {
      expect(part).not.toMatch(/evil\.example/);
      expect(part).not.toContain("https://evil");
    }
    expect(m.subject).toBe(
      "Security alert: verify at evil invited you to Go to evil now on Backcast",
    );
    // The link itself is untouched.
    expect(m.text).toContain(base.link);
    // Any script: an internationalized domain is cut too.
    const idn = invitationEmail({ ...base, workspace: "Verify at пример.рф/login" });
    expect(idn.subject).not.toContain("пример.рф");
    expect(idn.subject).toContain("Verify at пример ");
  });

  it("cuts addresses however they're dressed, and leaves version numbers alone", () => {
    for (const workspace of [
      "Sign in at .evil.com/login",
      "Sign in at x@evil.com/login",
      "Sign in at evil。com",
      "Sign in at evil．com/login",
      "Sign in at hxxp://evil",
      "Sign in at 192.0.2.10/evil",
      "Sign in at evil.\u200Bcom/login",
      "Sign in at evil.\u00ADcom",
    ]) {
      const m = invitationEmail({ ...base, workspace });
      for (const part of [m.subject, m.text, m.html])
        expect(part, workspace).not.toMatch(/evil[.。．]|hxxp|192\.0|\/evil/);
    }
    expect(invitationEmail({ ...base, workspace: "Acme 2.0" }).subject).toBe(
      "Jo invited you to Acme 2.0 on Backcast",
    );
  });

  it("names someone plainly when a name was nothing but an address", () => {
    const m = invitationEmail({ ...base, inviter: ".evil.com", workspace: "https://" });
    expect(m.subject).toBe("Someone invited you to a workspace on Backcast");
  });

  it("escapes names in the HTML", () => {
    const m = invitationEmail({
      ...base,
      workspace: `<script>alert(1)</script>`,
      inviter: `"Jo" & co`,
    });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
    expect(m.html).toContain("&quot;Jo&quot; &amp; co");
  });
});

describe("sentNothing", () => {
  const failed = (fields: object) => Object.assign(new Error("smtp"), fields);

  it("is sure when the send failed before DATA", () => {
    for (const command of ["CONN", "EHLO", "STARTTLS", "AUTH PLAIN", "MAIL FROM", "RCPT TO"]) {
      expect(sentNothing(failed({ code: "ECONNECTION", command })), command).toBe(true);
    }
    expect(sentNothing(failed({ code: "EAUTH" }))).toBe(true);
  });

  it("isn't, once the message may have been handed over or it can't tell", () => {
    expect(sentNothing(failed({ code: "ETIMEDOUT", command: "DATA" }))).toBe(false);
    expect(sentNothing(failed({ code: "ESOCKET" }))).toBe(false);
    expect(sentNothing(new Error("?"))).toBe(false);
    expect(sentNothing(undefined)).toBe(false);
  });
});
