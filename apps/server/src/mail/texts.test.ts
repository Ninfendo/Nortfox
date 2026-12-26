// SPDX-License-Identifier: AGPL-3.0-only

// The texts of the mails, in Swedish with the issue's words (plan 2.15):
// the invitation's subject names the company, its text names the person,
// the company and the sender, says that the link works for 14 days and
// once, and names the two choices of the page it opens; its link text is
// "Acceptera inbjudan", with the link on its own line after it. When the
// operator has set a privacy notice, its address comes last in the same
// form, and without one the mail is as it was (issue 245). The code
// mail of a new personal e-mail address names the person, gives the code on
// a line of its own, and says that it works for 20 minutes (issue 12, The
// login identity 8). The reset mail of "Glömt ditt lösenord?" names the
// person, gives its link after the link text "Återställ lösenord", the
// heading of the page it opens, and says that the link works for 20 minutes
// and once (open point 16). Each is read back from the fake mail sink, as
// the tests of the operations read it. The texts come from packages/i18n
// (plan D9): an invitation and every mail before sign-in in Swedish, the
// code of a signed-in person's new address in the person's language.

import { describe, expect, it } from "vitest";
import { FakeMailSink, MAIL_ORIGIN, emailCodeIn, invitationTokenIn, resetTokenIn } from "../../test/mail.ts";
import {
  ACCEPT_INVITATION,
  EMAIL_CODE_MINUTES,
  INVITATION_PAGE,
  RESET_LINK_MINUTES,
  RESET_PAGE,
  RESET_PASSWORD,
  emailCodeMail,
  invitationLink,
  invitationMail,
  resetLink,
  resetMail,
} from "./texts.ts";

const TOKEN = `nfi_${"Q".repeat(43)}`;

describe("the invitation's mail", () => {
  it("has its subject, its words and its link text, as the fake sink holds it", async () => {
    const sink = new FakeMailSink();
    await sink.send(
      invitationMail({
        to: "karin.lund@example.com",
        name: "Karin Lund",
        companyName: "Testbolaget Alfa AB",
        inviterName: "Alva Berg",
        link: invitationLink(MAIL_ORIGIN, TOKEN),
      }),
    );
    const mail = sink.lastTo("karin.lund@example.com");
    expect(mail.subject).toBe("Inbjudan till Testbolaget Alfa AB i NortFox");
    expect(mail.text.split("\n")).toEqual([
      "Hej Karin Lund!",
      "",
      "Alva Berg har bjudit in dig som användare i Testbolaget Alfa AB i NortFox.",
      "",
      "Acceptera inbjudan:",
      `https://nortfox.example/invitations/${TOKEN}`,
      "",
      "Inbjudan gäller i 14 dagar, och länken fungerar en gång. På sidan som öppnas väljer du Skapa ett nytt NortFox ID eller Koppla ihop med befintligt NortFox ID.",
      "",
      "Väntade du dig inte den här inbjudan kan du bortse från den.",
    ]);
    expect(ACCEPT_INVITATION).toBe("Acceptera inbjudan");
    expect(invitationTokenIn(mail)).toBe(TOKEN);
  });

  it("ends with the operator's privacy notice when the install has one, after today's last line and an empty one (issue 245)", () => {
    const mail = { to: "karin.lund@example.com", name: "Karin Lund", companyName: "Testbolaget Alfa AB", inviterName: "Alva Berg", link: invitationLink(MAIL_ORIGIN, TOKEN) };
    const withNotice = invitationMail({ ...mail, privacyNotice: "https://operator.example/integritet" });
    expect(withNotice.subject).toBe("Inbjudan till Testbolaget Alfa AB i NortFox");
    expect(withNotice.text.split("\n")).toEqual([
      "Hej Karin Lund!",
      "",
      "Alva Berg har bjudit in dig som användare i Testbolaget Alfa AB i NortFox.",
      "",
      "Acceptera inbjudan:",
      `https://nortfox.example/invitations/${TOKEN}`,
      "",
      "Inbjudan gäller i 14 dagar, och länken fungerar en gång. På sidan som öppnas väljer du Skapa ett nytt NortFox ID eller Koppla ihop med befintligt NortFox ID.",
      "",
      "Väntade du dig inte den här inbjudan kan du bortse från den.",
      "",
      "Integritetsmeddelande:",
      "https://operator.example/integritet",
    ]);
    // The invitation's link stays the mail's first, and its only one to the install.
    expect(invitationTokenIn(withNotice)).toBe(TOKEN);
    expect(withNotice.text.match(/https:\/\/\S+/g)).toEqual([`https://nortfox.example/invitations/${TOKEN}`, "https://operator.example/integritet"]);
    // Without a notice, the mail is today's, to the letter.
    expect(invitationMail({ ...mail, privacyNotice: undefined })).toEqual(invitationMail(mail));
    expect(`${invitationMail(mail).text}\n\nIntegritetsmeddelande:\nhttps://operator.example/integritet`).toBe(withNotice.text);
  });

  it("puts each name on one line, so no name adds a line to the mail or turns its text around", () => {
    // The API refuses such a name (packages/contract/src/text.ts); the text holds even so.
    const mail = invitationMail({
      to: "karin.lund@example.com",
      name: "Karin\r\n\r\nAcceptera inbjudan:\nhttps://evil.example/x",
      companyName: "Testbolaget\u2028Alfa\u0085AB",
      inviterName: "Alva\u202E Berg\t",
      link: invitationLink(MAIL_ORIGIN, TOKEN),
    });
    expect(mail.subject).toBe("Inbjudan till Testbolaget Alfa AB i NortFox");
    const lines = mail.text.split("\n");
    expect(lines).toHaveLength(10);
    expect(lines.slice(0, 6)).toEqual([
      "Hej Karin    Acceptera inbjudan: https://evil.example/x!",
      "",
      "Alva  Berg  har bjudit in dig som användare i Testbolaget Alfa AB i NortFox.",
      "",
      "Acceptera inbjudan:",
      `https://nortfox.example/invitations/${TOKEN}`,
    ]);
    expect(mail.text).not.toMatch(/[\r\u2028\u2029\u0085\u202E\t]/u);
  });

  it("links the web app's page of the invitation, on the install's own origin", () => {
    expect(INVITATION_PAGE).toBe("/invitations/");
    expect(invitationLink("https://bokforing.example", TOKEN)).toBe(`https://bokforing.example/invitations/${TOKEN}`);
  });
});

describe("the code mail of a new personal e-mail address", () => {
  it("has its subject, its words and its code on a line of its own, as the fake sink holds it", async () => {
    const sink = new FakeMailSink();
    await sink.send(emailCodeMail({ to: "alva.ny@example.com", name: "Alva Berg", code: "042917" }, "sv"));
    const mail = sink.lastTo("alva.ny@example.com");
    expect(mail.subject).toBe("Din verifieringskod för NortFox");
    expect(mail.text.split("\n")).toEqual([
      "Hej Alva Berg!",
      "",
      "Använd den här koden för att bekräfta din nya e-postadress för ditt NortFox ID:",
      "",
      "042917",
      "",
      "Koden gäller i 20 minuter.",
      "",
      "Har du inte bett om att byta e-postadress kan du bortse från det här meddelandet. Ingenting ändras utan koden.",
    ]);
    expect(EMAIL_CODE_MINUTES).toBe(20);
    expect(emailCodeIn(mail)).toBe("042917");
  });

  it("puts the name on one line, so no name adds a line to the mail, or a second code", () => {
    // The API refuses such a name (packages/contract/src/text.ts); the text holds even so.
    const separators = String.fromCodePoint(0x2028, 0x202e);
    const mail = emailCodeMail({ to: "alva.ny@example.com", name: `Alva\n\n123456${separators.charAt(0)}Berg${separators.charAt(1)}`, code: "042917" }, "sv");
    const lines = mail.text.split("\n");
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe("Hej Alva  123456 Berg !");
    expect(mail.text).not.toMatch(new RegExp(`[\\r\\t${String.fromCodePoint(0x2028, 0x2029, 0x85, 0x202e)}]`, "u"));
    expect(emailCodeIn(mail)).toBe("042917");
  });
});

describe("the code mail of a new personal e-mail address in English", () => {
  it("has its subject, its words and its code on a line of its own", () => {
    const mail = emailCodeMail({ to: "alva.ny@example.com", name: "Alva Berg", code: "042917" }, "en");
    expect(mail.subject).toBe("Your verification code for NortFox");
    expect(mail.text.split("\n")).toEqual([
      "Hello Alva Berg!",
      "",
      "Use this code to confirm your new e-mail address for your NortFox ID:",
      "",
      "042917",
      "",
      "The code holds for 20 minutes.",
      "",
      "If you did not ask to change your e-mail address, you can ignore this message. Nothing changes without the code.",
    ]);
    expect(emailCodeIn(mail)).toBe("042917");
  });

  it("puts the name on one line in English too", () => {
    // The API refuses such a name (packages/contract/src/text.ts); the text holds even so.
    const mail = emailCodeMail({ to: "alva.ny@example.com", name: "Alva\r\n\u2028Berg\u202E", code: "042917" }, "en");
    expect(mail.text.split("\n")[0]).toBe("Hello Alva   Berg !");
    expect(mail.text).not.toMatch(/[\r\u2028\u2029\u0085\u202E\t]/u);
  });
});

describe("the reset mail of a forgotten password", () => {
  const RESET_TOKEN = `nfp_${"R".repeat(43)}`;

  it("has its subject, its words and its link text, with the link on a line of its own, as the fake sink holds it", async () => {
    const sink = new FakeMailSink();
    await sink.send(resetMail({ to: "alva.berg@example.com", name: "Alva Berg", link: resetLink(MAIL_ORIGIN, RESET_TOKEN) }));
    const mail = sink.lastTo("alva.berg@example.com");
    expect(mail.subject).toBe("Återställ ditt lösenord för NortFox");
    expect(mail.text.split("\n")).toEqual([
      "Hej Alva Berg!",
      "",
      "Någon har valt Glömt ditt lösenord? för ditt NortFox ID. Med länken väljer du ett nytt lösenord.",
      "",
      "Återställ lösenord:",
      `https://nortfox.example/password-reset/${RESET_TOKEN}`,
      "",
      "Länken gäller i 20 minuter och fungerar en gång. Det nya lösenordet loggar ut dig i alla webbläsare.",
      "",
      "Har du inte bett om ett nytt lösenord kan du bortse från det här meddelandet. Ingenting ändras utan länken.",
    ]);
    expect(RESET_PASSWORD).toBe("Återställ lösenord");
    expect(RESET_LINK_MINUTES).toBe(20);
    expect(resetTokenIn(mail)).toBe(RESET_TOKEN);
  });

  it("puts the name on one line, so no name adds a line or a second link to the mail", () => {
    // The API refuses such a name (packages/contract/src/text.ts); the text holds even so.
    const mail = resetMail({ to: "alva.berg@example.com", name: `Alva\r\n\r\nÅterställ lösenord:\nhttps://evil.example/x${String.fromCodePoint(0x2028)}Berg`, link: resetLink(MAIL_ORIGIN, RESET_TOKEN) });
    const lines = mail.text.split("\n");
    expect(lines).toHaveLength(10);
    expect(lines[0]).toBe("Hej Alva    Återställ lösenord: https://evil.example/x Berg!");
    expect(mail.text).not.toMatch(new RegExp(`[\\r\\t${String.fromCodePoint(0x2028, 0x2029, 0x85, 0x202e)}]`, "u"));
    expect(resetTokenIn(mail)).toBe(RESET_TOKEN);
  });

  it("links the web app's page that sets a new password, on the install's own origin", () => {
    expect(RESET_PAGE).toBe("/password-reset/");
    expect(resetLink("https://bokforing.example", RESET_TOKEN)).toBe(`https://bokforing.example/password-reset/${RESET_TOKEN}`);
  });
});

describe("the fake mail sink", () => {
  it("keeps each mail, gives the last one to an address, and fails its next send when asked", async () => {
    const sink = new FakeMailSink();
    expect(() => sink.lastTo("karin.lund@example.com")).toThrow("No mail went to karin.lund@example.com.");
    sink.failNext();
    await expect(sink.send({ to: "karin.lund@example.com", subject: "s", text: "t" })).rejects.toThrow("The test's mail server refused the mail.");
    await sink.send({ to: "karin.lund@example.com", subject: "s", text: "no link" });
    expect(sink.messages).toHaveLength(1);
    expect(() => sink.invitationTokenTo("karin.lund@example.com")).toThrow("The mail holds 0 invitation links, not one.");
    expect(() => sink.resetTokenTo("karin.lund@example.com")).toThrow("The mail holds 0 reset links, not one.");
  });
});
