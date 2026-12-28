// SPDX-License-Identifier: AGPL-3.0-only

// How the browser suite reads a code from the mail sink (stack.ts), in Node,
// against a made-up answer of the sink's web API: a code that it does not
// find would show only at the end of a compose run. The code is the line of
// six digits of the mail to a new personal e-mail address (issue #148, U3),
// in the text that the server writes (apps/server/src/mail/texts.ts).

import { sv, translator } from "@nortfox/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mailedCode } from "./stack.ts";

const { t } = translator("sv", sv);
const SINK = "http://sink.example";
const ADDRESS = "elin.ny@example.org";

/** The mail that the server sends with a code. */
const codeMail = (code: string) =>
  [t("mail.greeting", { name: "Elin 123456 Sten" }), "", t("mail.email-code.body"), "", code, "", t("mail.email-code.terms", { minutes: 20 }), "", t("mail.email-code.unexpected"), ""].join("\r\n");

/** A sink whose searches find these mails, one more at each search, the latest first. It gives the addresses that it was asked for. */
function sinkOf(...mails: readonly string[]): string[] {
  const asked: string[] = [];
  let searches = 0;
  vi.stubEnv("NORTFOX_E2E_MAIL", SINK);
  vi.stubGlobal("fetch", (address: string) => {
    asked.push(address);
    const { pathname } = new URL(address);
    if (pathname === "/api/v1/search") {
      searches += 1;
      return Promise.resolve(Response.json({ messages: mails.slice(0, searches).map((_, index) => ({ ID: `mail-${String(index)}` })).toReversed() }));
    }
    return Promise.resolve(Response.json({ Text: mails[Number(pathname.split("-").at(-1))] }));
  });
  return asked;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the code in the latest mail to an address", () => {
  it("is the line of six digits, and no other digits of the mail", async () => {
    const asked = sinkOf(codeMail("042917"));
    expect(await mailedCode(ADDRESS)).toBe("042917");
    expect(asked.map((address) => decodeURIComponent(address))).toEqual([`${SINK}/api/v1/search?query=to:"${ADDRESS}"`, `${SINK}/api/v1/message/mail-0`]);
  });

  it("comes with a later mail, when the latest holds none yet", async () => {
    sinkOf(t("mail.greeting", { name: "Elin Sten" }), codeMail("417305"));
    expect(await mailedCode(ADDRESS)).toBe("417305");
  });
});
