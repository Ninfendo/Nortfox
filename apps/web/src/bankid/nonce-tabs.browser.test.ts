// SPDX-License-Identifier: AGPL-3.0-only

// The nonce of a BankID order for this device, between the tab that the
// BankID app opened and the tab that holds the order (issue #153, section 9,
// "This device", items 3 and 4): what counts as a nonce in an address, who
// hears it, and what the first tab learns. The channel is the browser's own,
// and the test holds the wait for an answer (test/bankid-tabs.ts). The whole
// pages are nonce-return.browser.test.tsx's.

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { allHeard, anotherBankIdTab, holdAnswerWait } from "../../test/bankid-tabs.ts";
import { nonceOfOrder } from "../../test/bankid.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
import { NONCE_CHANNEL, giveNonce, hearNonce, nonceIn, remindOrders, type NoncePurpose } from "./nonce-tabs.ts";

const NONCE = nonceOfOrder(1);

afterEach(() => {
  vi.restoreAllMocks();
});

/** A tab, or a part of this one, that hears the nonces of `purpose` and its reminders until the test ends, or until `stop`. */
function hears(purpose: NoncePurpose) {
  const taken: string[] = [];
  const reminded = vi.fn();
  const stop = hearNonce(
    purpose,
    (nonce) => {
      taken.push(nonce);
    },
    reminded,
  );
  onTestFinished(stop);
  return { taken, reminded, stop };
}

describe("the nonce in an address", () => {
  it("is what stands after #nonce= in the server's own form", () => {
    expect(NONCE).toMatch(/^nfn_.{43}$/u);
    expect(nonceIn(`#nonce=${NONCE}`)).toBe(NONCE);
    expect(nonceIn(`#nonce=nfn_${"aZ09-_".repeat(7)}a`)).toBe(`nfn_${"aZ09-_".repeat(7)}a`);
  });

  it.each([
    ["no fragment", ""],
    ["the place that the skip link goes to", "#content"],
    ["an empty nonce", "#nonce="],
    ["a nonce that is a character short", `#nonce=${NONCE.slice(0, -1)}`],
    ["a nonce that is a character long", `#nonce=${NONCE}0`],
    ["another kind of token", `#nonce=nfb_${NONCE.slice(4)}`],
    ["a character that no token has", `#nonce=${NONCE.slice(0, -1)}%`],
    ["something after the nonce", `#nonce=${NONCE}&x=1`],
    ["a line end after the nonce", `#nonce=${NONCE}\n`],
    ["another name", `#Nonce=${NONCE}`],
    ["the nonce with no name", `#${NONCE}`],
  ])("is none for %s", (_what, hash) => {
    expect(nonceIn(hash)).toBeUndefined();
  });
});

describe("a nonce that a tab gives", () => {
  it("comes to whoever waits for one of its purpose, in this tab or another, and the tab learns so at once", async () => {
    const wait = holdAnswerWait();
    const login = hears("login");
    const verification = hears("verification");
    await expect(giveNonce("login", NONCE)).resolves.toBe(true);
    expect(login.taken).toEqual([NONCE]);
    await expect(giveNonce("verification", nonceOfOrder(2))).resolves.toBe(true);
    await allHeard();
    expect(login.taken).toEqual([NONCE]);
    expect(verification.taken).toEqual([nonceOfOrder(2)]);
    expect(wait.running()).toEqual([]);
  });

  it("is taken by no one when nobody has answered within a second", async () => {
    const wait = holdAnswerWait();
    const other = anotherBankIdTab();
    const verification = hears("verification");
    const taken = vi.fn();
    const given = giveNonce("login", NONCE).then(taken);
    await expect.poll(() => other.heard).toEqual([{ purpose: "login", nonce: NONCE }]);
    await allHeard();
    expect(taken).not.toHaveBeenCalled();
    expect(wait.running()).toEqual([1_000]);
    wait.pass();
    await given;
    expect(taken).toHaveBeenCalledExactlyOnceWith(false);
    expect(verification.taken).toEqual([]);
  });

  it("is over with the page's own clock, too", async () => {
    const from = performance.now();
    await expect(giveNonce("login", NONCE)).resolves.toBe(false);
    expect(performance.now() - from).toBeGreaterThan(900);
  });

  it("is not taken by a part that has stopped waiting", async () => {
    const wait = holdAnswerWait();
    const login = hears("login");
    login.stop();
    const given = giveNonce("login", NONCE);
    await allHeard();
    wait.pass();
    await expect(given).resolves.toBe(false);
    expect(login.taken).toEqual([]);
  });

  it("comes also to a tab that the browser held still for longer than the wait for its answer", async () => {
    const wait = holdAnswerWait();
    const login = hears("login");
    const given = giveNonce("login", NONCE);
    wait.pass();
    await expect(given).resolves.toBe(false);
    await expect.poll(() => login.taken).toEqual([NONCE]);
  });

  it("is answered to the tab that gave it: another tab's nonce is another answer", async () => {
    const wait = holdAnswerWait();
    const other = anotherBankIdTab();
    const taken = vi.fn();
    void giveNonce("login", NONCE).then(taken);
    for (const answer of [{ taken: nonceOfOrder(2) }, { taken: true }, { news: "signed-in" }, "taken", null, 7]) {
      other.say(answer);
    }
    await allHeard();
    expect(taken).not.toHaveBeenCalled();
    other.say({ taken: NONCE });
    await expect.poll(() => taken.mock.calls).toEqual([[true]]);
    expect(wait.running()).toEqual([]);
  });

  it("goes on a channel of its own, so no part that hears the session's news hears it", async () => {
    const session = new BroadcastChannel(TAB_CHANNEL);
    onTestFinished(() => {
      session.close();
    });
    const news = vi.fn();
    session.addEventListener("message", news);
    hears("login");
    await giveNonce("login", NONCE);
    await allHeard();
    expect(news).not.toHaveBeenCalled();
    expect(NONCE_CHANNEL).not.toBe(TAB_CHANNEL);
  });
});

describe("a tab that waits for the one that took its nonce", () => {
  it("reminds each order of its purpose once a second, with no nonce, and hears no answer, until it stops", async () => {
    const other = anotherBankIdTab();
    const login = hears("login");
    const verification = hears("verification");
    const from = performance.now();
    const stop = remindOrders("login");
    onTestFinished(stop);
    await allHeard();
    expect(login.reminded).not.toHaveBeenCalled();
    await expect.poll(() => login.reminded.mock.calls.length, { timeout: 10_000 }).toBe(2);
    expect(performance.now() - from).toBeGreaterThan(1_900);
    stop();
    await allHeard();
    const reminders = login.reminded.mock.calls.length;
    await new Promise((resolve) => {
      setTimeout(resolve, 1_300);
    });
    await allHeard();
    expect(login.reminded).toHaveBeenCalledTimes(reminders);
    expect(login.taken).toEqual([]);
    expect(verification.reminded).not.toHaveBeenCalled();
    expect(other.heard.filter((data) => typeof data === "object")).toEqual(Array.from({ length: reminders }, () => ({ purpose: "login", waits: true })));
  });
});

describe("a part that waits for a nonce", () => {
  it("takes only a message that holds a nonce in the server's form and its own purpose, and answers no other", async () => {
    const other = anotherBankIdTab();
    const login = hears("login");
    for (const message of [{ nonce: NONCE }, { purpose: "login" }, { purpose: "login", nonce: "" }, { purpose: "login", nonce: 7 }, { purpose: "login", nonce: `${NONCE}0` }, { purpose: "verification", nonce: NONCE }, { purpose: "company", nonce: NONCE }, { purpose: "verification", waits: true }, { waits: true }, { taken: NONCE }, { news: "signed-in" }, NONCE, null]) {
      other.say(message);
    }
    await allHeard();
    expect(login.taken).toEqual([]);
    expect(login.reminded).not.toHaveBeenCalled();
    expect(other.heard.filter((data) => typeof data === "object")).toEqual([]);
    other.say({ purpose: "login", nonce: NONCE });
    await expect.poll(() => other.heard).toContainEqual({ taken: NONCE });
    expect(login.taken).toEqual([NONCE]);
  });
});
