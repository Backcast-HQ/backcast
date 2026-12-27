import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { authErrorMessage, confirmedUrl, socialErrorMessage } from "../lib/auth-messages.ts";
import { verificationEmail } from "../lib/email-settings.ts";
import { emailVerificationOn, verificationEmailsPerHour } from "../lib/email-verification.ts";

const EMAIL = {
  BACKCAST_SMTP_URL: "smtp://user:pass@smtp.example.com:587",
  BACKCAST_EMAIL_FROM: "Backcast <backcast@example.com>",
  BACKCAST_BASE_URL: "https://backcast.example.com",
};

describe("emailVerificationOn", () => {
  it("is off unless set to on, so an install that never sets it is unchanged", () => {
    expect(emailVerificationOn({})).toBe(false);
    expect(emailVerificationOn({ BACKCAST_EMAIL_VERIFICATION: "" })).toBe(false);
    expect(emailVerificationOn({ BACKCAST_EMAIL_VERIFICATION: "off" })).toBe(false);
    // Off needs no email.
    expect(emailVerificationOn({ BACKCAST_EMAIL_VERIFICATION: "OFF" })).toBe(false);
  });

  it("is on with email set up", () => {
    expect(emailVerificationOn({ ...EMAIL, BACKCAST_EMAIL_VERIFICATION: "on" })).toBe(true);
    expect(emailVerificationOn({ ...EMAIL, BACKCAST_EMAIL_VERIFICATION: " On " })).toBe(true);
  });

  it("refuses to start when on without email, naming what to set", () => {
    expect(() => emailVerificationOn({ BACKCAST_EMAIL_VERIFICATION: "on" })).toThrow(
      "BACKCAST_EMAIL_VERIFICATION=on needs email: set BACKCAST_SMTP_URL and BACKCAST_EMAIL_FROM",
    );
    expect(() =>
      emailVerificationOn({
        BACKCAST_EMAIL_VERIFICATION: "on",
        BACKCAST_SMTP_URL: EMAIL.BACKCAST_SMTP_URL,
        BACKCAST_BASE_URL: EMAIL.BACKCAST_BASE_URL,
      }),
    ).toThrow(/BACKCAST_EMAIL_FROM/);
    // Emailed links need the app's full address.
    expect(() =>
      emailVerificationOn({
        BACKCAST_EMAIL_VERIFICATION: "on",
        BACKCAST_SMTP_URL: EMAIL.BACKCAST_SMTP_URL,
        BACKCAST_EMAIL_FROM: EMAIL.BACKCAST_EMAIL_FROM,
      }),
    ).toThrow(/BACKCAST_BASE_URL/);
  });

  it("refuses a value it doesn't know, rather than guessing", () => {
    for (const value of ["yes", "true", "1", "required"]) {
      expect(() => emailVerificationOn({ ...EMAIL, BACKCAST_EMAIL_VERIFICATION: value })).toThrow(
        'BACKCAST_EMAIL_VERIFICATION must be "on" or "off"',
      );
    }
  });
});

describe("verificationEmailsPerHour", () => {
  it("is 200 unless set to a positive whole number", () => {
    expect(verificationEmailsPerHour({})).toBe(200);
    expect(verificationEmailsPerHour({ BACKCAST_VERIFICATION_EMAILS_PER_HOUR: "1000" })).toBe(1000);
    for (const bad of ["0", "-5", "1.5", "lots", ""]) {
      expect(verificationEmailsPerHour({ BACKCAST_VERIFICATION_EMAILS_PER_HOUR: bad })).toBe(200);
    }
  });
});

describe("verificationEmail", () => {
  const link = "https://backcast.example.com/api/auth/verify-email?token=abc.def&callbackURL=%2F";

  it("carries the link, how long it works, and what to do if it wasn't you", () => {
    const message = verificationEmail({ to: "sam@example.com", link, hours: 24 });
    expect(message.to).toBe("sam@example.com");
    expect(message.subject).toBe("Confirm your email address for Backcast");
    expect(message.text).toContain(link);
    expect(message.text).toContain("24 hours");
    expect(message.text).toMatch(/If you didn't create an account, ignore this email/);
    // Escaped in the HTML: & becomes &amp; in the href and the text.
    expect(message.html).toContain(link.replace(/&/g, "&amp;"));
    expect(message.html).not.toContain(link);
  });
});

describe("messages", () => {
  it("tells an unverified account, after the right password, that a new link is on its way", () => {
    const error = new APIError("FORBIDDEN", {
      code: "EMAIL_NOT_VERIFIED",
      message: "Email not verified",
    });
    expect(authErrorMessage(error, "sign-in")).toMatch(/^Confirm your email address first:/);
  });

  it("still explains invitation-only sign-up when verification makes the refusal a 422", () => {
    const error = new APIError("UNPROCESSABLE_ENTITY", {
      code: "SIGN_UP_NOT_ALLOWED",
      message: "Sign-up is by invitation only",
    });
    expect(authErrorMessage(error, "sign-up")).toMatch(/^Sign-up needs an invitation link\./);
  });

  it("explains a confirmation link that didn't work", () => {
    for (const code of ["TOKEN_EXPIRED", "INVALID_TOKEN", "USER_NOT_FOUND"]) {
      expect(socialErrorMessage(code)).toMatch(/^That confirmation link has expired/);
    }
  });

  it("sends a confirmation link back to sign-in, on its way to a safe next", () => {
    expect(confirmedUrl("/invite/abc")).toBe("/sign-in?next=%2Finvite%2Fabc&confirmed=1");
    expect(confirmedUrl("/")).toBe("/sign-in?confirmed=1");
    expect(confirmedUrl("https://evil.example")).toBe("/sign-in?confirmed=1");
  });
});
