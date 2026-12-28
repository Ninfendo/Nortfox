// SPDX-License-Identifier: AGPL-3.0-only

// The install's SMTP mail (open point 11): its three settings, each refused
// when it is wrong, with a message that never holds the password; the
// options of nodemailer's SMTP transport that they give; and the mailer,
// which sends through nodemailer's JSON transport here, so no test reaches a
// mail server.

import { emailAddress } from "@nortfox/contract";
import * as fc from "fast-check";
import { domainToUnicode } from "node:url";
import nodemailer from "nodemailer";
import { describe, expect, it } from "vitest";
import { SmtpMailer, smtpMailer, smtpSettingsOf, smtpTransportOptions } from "./smtp.ts";

/** A password that a message must never hold. */
const PASSWORD = "hemligt-smtp-lösen";

/** A reader of files that knows one: the password's file. */
function files(content = `${PASSWORD}\n`): (path: string) => string {
  return (path) => {
    if (path !== "/run/secrets/smtp-password") {
      throw new Error(`no such file ${path}`);
    }
    return content;
  };
}

const ALL = {
  NORTFOX_SMTP_URL: "smtp://nortfox@mail.example:2525",
  NORTFOX_SMTP_PASSWORD_FILE: "/run/secrets/smtp-password",
  NORTFOX_MAIL_FROM: "NortFox <nortfox@mail.example>",
};

/** The error of the settings, after checking it never names the password. */
function refusal(env: Readonly<Record<string, string>>, read = files()): string {
  try {
    smtpSettingsOf(env, read);
  } catch (error) {
    const message = (error as Error).message;
    expect(message).not.toContain(PASSWORD);
    return message;
  }
  throw new Error("The settings were taken.");
}

describe("the SMTP settings", () => {
  it("are none when no mail setting is set, or each is empty", () => {
    expect(smtpSettingsOf({}, files())).toBeUndefined();
    expect(smtpSettingsOf({ NORTFOX_SMTP_URL: "", NORTFOX_SMTP_PASSWORD_FILE: "", NORTFOX_MAIL_FROM: "" }, files())).toBeUndefined();
  });

  it("take the server, the user, the password from its file and the sender", () => {
    expect(smtpSettingsOf(ALL, files())).toEqual({
      protocol: "smtp:",
      host: "mail.example",
      port: 2525,
      user: "nortfox",
      password: PASSWORD,
      from: { name: "NortFox", address: "nortfox@mail.example" },
    });
    expect(smtpSettingsOf({ ...ALL, NORTFOX_SMTP_PASSWORD_FILE: "/run/secrets/smtp-password" }, files(`${PASSWORD}\r\n`))?.password).toBe(PASSWORD);
    expect(smtpSettingsOf({ ...ALL, NORTFOX_SMTP_PASSWORD_FILE: "/run/secrets/smtp-password" }, files(PASSWORD))?.password).toBe(PASSWORD);
  });

  it("take the default port of each protocol, a user name with an escape, and no user", () => {
    expect(smtpSettingsOf({ NORTFOX_SMTP_URL: "smtp://mail.example", NORTFOX_MAIL_FROM: "nortfox@mail.example" }, files())).toEqual({
      protocol: "smtp:",
      host: "mail.example",
      port: 587,
      from: { name: "", address: "nortfox@mail.example" },
    });
    expect(
      smtpSettingsOf({ NORTFOX_SMTP_URL: "smtps://n%40x@mail.example/", NORTFOX_SMTP_PASSWORD_FILE: "/run/secrets/smtp-password", NORTFOX_MAIL_FROM: "nortfox@mail.example" }, files()),
    ).toEqual({
      protocol: "smtps:",
      host: "mail.example",
      port: 465,
      user: "n@x",
      password: PASSWORD,
      from: { name: "", address: "nortfox@mail.example" },
    });
  });

  it("take a sender's name in double quotes, with a comma, as nodemailer's parser reads it", () => {
    expect(smtpSettingsOf({ ...ALL, NORTFOX_MAIL_FROM: '"NortFox, Testbolaget Alfa AB" <nortfox@mail.example>' }, files())?.from).toEqual({
      name: "NortFox, Testbolaget Alfa AB",
      address: "nortfox@mail.example",
    });
    expect(smtpSettingsOf({ ...ALL, NORTFOX_MAIL_FROM: "\u00C5sa p\u00E5 NortFox <nortfox@mail.example>" }, files())?.from).toEqual({
      name: "\u00C5sa p\u00E5 NortFox",
      address: "nortfox@mail.example",
    });
  });

  it.each([
    ["no URL beside another setting", { NORTFOX_MAIL_FROM: "nortfox@mail.example" }, "NORTFOX_SMTP_URL is not set, but another mail setting is."],
    ["no URL beside the password's file", { NORTFOX_SMTP_PASSWORD_FILE: "/run/secrets/smtp-password" }, "NORTFOX_SMTP_URL is not set, but another mail setting is."],
    ["no sender", { NORTFOX_SMTP_URL: "smtp://mail.example" }, "NORTFOX_MAIL_FROM is not set."],
    ["a sender that is no address", { ...ALL, NORTFOX_MAIL_FROM: "NortFox" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender with a name and no brackets", { ...ALL, NORTFOX_MAIL_FROM: "NortFox nortfox@mail.example" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender that nodemailer reads as two addresses", { ...ALL, NORTFOX_MAIL_FROM: "a,b@mail.example" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    // The first entry of each of the next two is a valid mailbox, so only the check for a second entry refuses it.
    ["a sender with a second entry after a semicolon", { ...ALL, NORTFOX_MAIL_FROM: "nortfox@mail.example;x" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender with a second entry after a comma", { ...ALL, NORTFOX_MAIL_FROM: "nortfox@mail.example,x" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender with a quote that is never closed", { ...ALL, NORTFOX_MAIL_FROM: '"NortFox <nortfox@mail.example>' }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    // Mail programs disagree on the domain of the next two: one stops at the quote, another reads on after it.
    ["a sender whose domain has an empty quoted text in it", { ...ALL, NORTFOX_MAIL_FROM: 'nortfox@mail.example"".other.example' }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender whose address is in quotes, with a domain after it", { ...ALL, NORTFOX_MAIL_FROM: '"nortfox@mail.example".other.example' }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender that nodemailer reads as a group", { ...ALL, NORTFOX_MAIL_FROM: "NortFox: <nortfox@mail.example>" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender of two mailboxes", { ...ALL, NORTFOX_MAIL_FROM: "NortFox <nortfox@mail.example>, Other <other@mail.example>" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender whose address the API would not take", { ...ALL, NORTFOX_MAIL_FROM: "NortFox <nort\u202Efox@mail.example>" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a sender whose name turns its text around", { ...ALL, NORTFOX_MAIL_FROM: "Nort\u202EFox <nortfox@mail.example>" }, "NORTFOX_MAIL_FROM must be one e-mail address"],
    ["a URL that is no URL", { ...ALL, NORTFOX_SMTP_URL: "mail.example:587" }, "NORTFOX_SMTP_URL must start with smtp:// or smtps://."],
    ["a URL of no form at all", { ...ALL, NORTFOX_SMTP_URL: "smtp://[" }, "NORTFOX_SMTP_URL is not a URL."],
    ["another protocol", { ...ALL, NORTFOX_SMTP_URL: "https://mail.example" }, "NORTFOX_SMTP_URL must start with smtp:// or smtps://."],
    ["a password in the URL", { ...ALL, NORTFOX_SMTP_URL: `smtp://nortfox:${PASSWORD}@mail.example` }, "NORTFOX_SMTP_URL holds a password."],
    ["no host", { ...ALL, NORTFOX_SMTP_URL: "smtp://" }, "NORTFOX_SMTP_URL names no host."],
    ["a path", { ...ALL, NORTFOX_SMTP_URL: "smtp://nortfox@mail.example/inbox" }, "NORTFOX_SMTP_URL must hold only the protocol"],
    ["a query", { ...ALL, NORTFOX_SMTP_URL: "smtp://nortfox@mail.example?tls=no" }, "NORTFOX_SMTP_URL must hold only the protocol"],
    ["a fragment", { ...ALL, NORTFOX_SMTP_URL: "smtp://nortfox@mail.example#x" }, "NORTFOX_SMTP_URL must hold only the protocol"],
    ["a password's file with no user", { ...ALL, NORTFOX_SMTP_URL: "smtp://mail.example" }, "NORTFOX_SMTP_PASSWORD_FILE is set, but NORTFOX_SMTP_URL names no user."],
    [
      "a user with no password's file",
      { NORTFOX_SMTP_URL: "smtp://nortfox@mail.example:587", NORTFOX_MAIL_FROM: "nortfox@mail.example" },
      "NORTFOX_SMTP_URL names a user, but NORTFOX_SMTP_PASSWORD_FILE is not set.",
    ],
  ])("refuse %s", (_case, env, message) => {
    expect(refusal(env)).toContain(message);
  });

  it("refuse a password's file that cannot be read, is empty, or holds more than one line", () => {
    expect(refusal({ ...ALL, NORTFOX_SMTP_PASSWORD_FILE: "/run/secrets/other" })).toBe("The SMTP password's file /run/secrets/other cannot be read.");
    expect(refusal(ALL, files("\n"))).toBe("The SMTP password's file /run/secrets/smtp-password must hold the password on one line.");
    expect(refusal(ALL, files(`${PASSWORD}\n${PASSWORD}\n`))).toBe("The SMTP password's file /run/secrets/smtp-password must hold the password on one line.");
  });
});

describe("the SMTP transport", () => {
  it("needs STARTTLS for a password over smtp, takes TLS from the start over smtps, and waits a few seconds at most", () => {
    const timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 };
    expect(smtpTransportOptions({ protocol: "smtp:", host: "mail.example", port: 587, user: "nortfox", password: PASSWORD, from: { name: "", address: "nortfox@mail.example" } })).toEqual({
      host: "mail.example",
      port: 587,
      secure: false,
      requireTLS: true,
      ...timeouts,
      auth: { user: "nortfox", pass: PASSWORD },
    });
    expect(smtpTransportOptions({ protocol: "smtps:", host: "mail.example", port: 465, user: "nortfox", password: PASSWORD, from: { name: "", address: "nortfox@mail.example" } })).toEqual({
      host: "mail.example",
      port: 465,
      secure: true,
      requireTLS: false,
      ...timeouts,
      auth: { user: "nortfox", pass: PASSWORD },
    });
    expect(smtpTransportOptions({ protocol: "smtp:", host: "mail.example", port: 25, from: { name: "", address: "nortfox@mail.example" } })).toEqual({
      host: "mail.example",
      port: 25,
      secure: false,
      requireTLS: false,
      ...timeouts,
    });
  });

  it("makes a mailer of the settings, which connects only when a mail goes", () => {
    expect(smtpMailer({ protocol: "smtp:", host: "mail.example", port: 587, from: { name: "", address: "nortfox@mail.example" } })).toBeInstanceOf(SmtpMailer);
  });
});

describe("the SMTP mailer", () => {
  it("sends a mail from the install's sender, with its address, subject and text", async () => {
    const sent: unknown[] = [];
    const json = nodemailer.createTransport({ jsonTransport: true });
    const mailer = new SmtpMailer(
      {
        sendMail: async (mail) => {
          const info = await json.sendMail(mail);
          sent.push(JSON.parse(info.message));
          return info;
        },
      },
      { name: "NortFox", address: "nortfox@mail.example" },
    );
    await mailer.send({ to: "karin.lund@example.com", subject: "Inbjudan till Testbolaget Alfa AB i NortFox", text: "Hej Karin Lund!" });
    expect(sent).toEqual([
      expect.objectContaining({
        from: { address: "nortfox@mail.example", name: "NortFox" },
        to: [{ address: "karin.lund@example.com", name: "" }],
        subject: "Inbjudan till Testbolaget Alfa AB i NortFox",
        text: "Hej Karin Lund!",
      }),
    ]);
  });

  it("sends from the sender of the settings, as nodemailer's parser read it, and from no other address", async () => {
    const sent: { from: unknown; envelope: unknown }[] = [];
    const json = nodemailer.createTransport({ jsonTransport: true });
    const settings = smtpSettingsOf({ ...ALL, NORTFOX_MAIL_FROM: '"NortFox, Testbolaget Alfa AB" <nortfox@mail.example>' }, files());
    const mailer = new SmtpMailer(
      {
        sendMail: async (mail) => {
          const info = await json.sendMail(mail);
          sent.push({ from: (JSON.parse(info.message) as { from: unknown }).from, envelope: info.envelope });
          return info;
        },
      },
      settings?.from ?? { name: "", address: "" },
    );
    await mailer.send({ to: "karin.lund@example.com", subject: "s", text: "t" });
    expect(sent).toEqual([
      { from: { address: "nortfox@mail.example", name: "NortFox, Testbolaget Alfa AB" }, envelope: { from: "nortfox@mail.example", to: ["karin.lund@example.com"] } },
    ]);
  });

  it("gives nodemailer the address as one mailbox, never as a list or with a name that it would read in it", async () => {
    const sent: { to: unknown; envelope: unknown }[] = [];
    const json = nodemailer.createTransport({ jsonTransport: true });
    const mailer = new SmtpMailer(
      {
        sendMail: async (mail) => {
          const info = await json.sendMail(mail);
          sent.push({ to: (JSON.parse(info.message) as { to: unknown }).to, envelope: info.envelope });
          return info;
        },
      },
      { name: "", address: "nortfox@mail.example" },
    );
    // The API takes no such address (address.ts); the mailer never reads one as two, or as a name and another address.
    await mailer.send({ to: "a,b@evil.example", subject: "s", text: "t" });
    await mailer.send({ to: "victim<x@evil.example>", subject: "s", text: "t" });
    expect(sent).toEqual([
      { to: [{ address: '"a,b"@evil.example', name: "" }], envelope: { from: "nortfox@mail.example", to: ['"a,b"@evil.example'] } },
      { to: [{ address: '"victim x"@evil.example', name: "" }], envelope: { from: "nortfox@mail.example", to: ['"victim x"@evil.example'] } },
    ]);
  });

  it("sends each address that the API takes to its domain as it is written, in the envelope and in To", async () => {
    const sent: { to: string; envelope: string }[] = [];
    const json = nodemailer.createTransport({ jsonTransport: true });
    const mailer = new SmtpMailer(
      {
        sendMail: async (mail) => {
          const info = await json.sendMail(mail);
          const [header] = (JSON.parse(info.message) as { to: { address: string }[] }).to;
          sent.push({ to: header?.address ?? "", envelope: info.envelope.to[0] ?? "" });
          return info;
        },
      },
      { name: "", address: "nortfox@mail.example" },
    );
    const labels = ["example", "Example", "exämple", "EXÄMPLE", "παράδειγμα", "bücher", "straße", "com", "test", "localhost", "ex\u00ADample", "\uFF45xample", "xn--bcher-kva", "\uFB01le", "42"];
    const address = fc.array(fc.constantFrom(...labels), { minLength: 1, maxLength: 3 }).map((parts) => `karin.lund@${parts.join(".")}`);
    const domainOf = (email: string): string => email.slice(email.lastIndexOf("@") + 1);
    let taken = 0;
    await fc.assert(
      fc.property(address, async (email) => {
        if (!emailAddress().safeParse(email).success) {
          return;
        }
        taken += 1;
        sent.length = 0;
        await mailer.send({ to: email, subject: "s", text: "t" });
        const written = domainOf(email).toLowerCase().normalize("NFC");
        for (const each of sent.flatMap((mail) => [mail.to, mail.envelope])) {
          expect(domainToUnicode(domainOf(each))).toBe(written);
        }
        expect(sent).toHaveLength(1);
      }),
      { numRuns: 300 },
    );
    expect(taken).toBeGreaterThan(50);
  });

  it("throws when the mail server refuses", async () => {
    const mailer = new SmtpMailer({ sendMail: () => Promise.reject(new Error("550 refused")) }, { name: "", address: "nortfox@mail.example" });
    await expect(mailer.send({ to: "karin.lund@example.com", subject: "s", text: "t" })).rejects.toThrow("550 refused");
  });
});
