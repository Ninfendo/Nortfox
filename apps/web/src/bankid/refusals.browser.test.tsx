// SPDX-License-Identifier: AGPL-3.0-only

// The refusals that end a BankID order on the login page
// (docs/design/screens/login.md, section 4; issue #153, section 9, W9): each
// shows its text as the view's message, with the focus on it, "Försök igen"
// and "Avbryt", and the page asks no more. The server's own text of an order
// that is unknown, used or past its end names those causes, and the view's
// names none.

import { sv, translator } from "@nortfox/i18n";
import { withBankIdTexts } from "@nortfox/i18n/bankid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bankId, openBankId } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { SIGNED_OUT, refusal } from "../../test/fake-client.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";

const { t } = withBankIdTexts(translator("sv", sv));

const SECOND = 1_000;

const FAILED = "Inloggningen misslyckades. Försök igen eller logga in på annat sätt.";

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The view after `at` was refused with `error`: its message has the focus. */
async function refused(at: "start" | "collect", error: Error): Promise<string | null> {
  const refuses = () => Promise.reject(error);
  if (at === "start") {
    server.start = refuses;
  } else {
    server.collect = refuses;
  }
  await openBankId(server);
  await clock.pass(SECOND);
  await expect.element(bankId.alert()).toHaveFocus();
  expect(bankId.alert().element().getAttribute("data-look")).toBe("refusal");
  expect(bankId.code().elements()).toEqual([]);
  await expect.element(bankId.retry()).toBeVisible();
  await expect.element(bankId.cancel()).toBeVisible();
  server.newCalls();
  await clock.pass(10 * SECOND);
  expect(server.newCalls()).toEqual([]);
  return bankId.alert().element().textContent;
}

describe("a refusal of a collect", () => {
  it("of a person whom no NortFox ID holds says so, and what to do", async () => {
    expect(await refused("collect", refusal(422, "bankid-unknown-person", "Made-up detail of bankid-unknown-person."))).toBe(
      "Inget NortFox ID har det här personnumret. Logga in på annat sätt och lägg till personnumret under Hantera NortFox ID.",
    );
  });

  it("of an order that is unknown, used or past its 10 minutes shows the login's failure text, which names no cause, and not the server's", async () => {
    expect(await refused("collect", refusal(422, "sign-in-failed", t("problem.sign-in-failed.bankid-order")))).toBe(FAILED);
  });

  it("with a code that the view does not know shows the server's text", async () => {
    expect(await refused("collect", refusal(400, "invalid-request", "Made-up detail of invalid-request."))).toBe("Made-up detail of invalid-request.");
  });

  it("with a 403 shows the server's text", async () => {
    expect(await refused("collect", refusal(403, "origin-not-allowed", "Made-up detail of origin-not-allowed."))).toBe("Made-up detail of origin-not-allowed.");
  });

  it("with a 401, which no BankID call gives, shows the login's failure text, never nothing", async () => {
    expect(await refused("collect", SIGNED_OUT())).toBe(FAILED);
  });
});

describe("a refusal of a start", () => {
  it("of an install that lost its provider meanwhile shows the server's text", async () => {
    expect(await refused("start", refusal(422, "bankid-not-configured", t("problem.bankid-not-configured")))).toBe(t("problem.bankid-not-configured"));
  });
});
