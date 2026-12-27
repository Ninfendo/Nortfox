// SPDX-License-Identifier: AGPL-3.0-only

// Two changes of the person that run at the same time (issue #148, U2 and
// U3; docs/design/screens/profile.md, An answer that may be old): the first
// one's answer is slow, so the person closes its dialog and sends another
// one. Of two values of the same thing the page shows the one that was sent
// last, whichever answer or read comes first, and never the one that the
// person replaced. It then reads the person again, since the server may have
// made the two in the other order. The people are made up, with the test
// values of scripts/fixtures/test-values.txt.

import type { Me, Profile, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, SESSION, deferred, refusal } from "../../../test/fake-client.ts";
import { dropped } from "../../../test/online.ts";
import { CODE, EXPIRES_AT, button, cancel, changed, field, notice, open, password, personServer, profileOf, row, save, valueOf, verify } from "../../../test/personal-rows.ts";
import { ME_TEXTS } from "../../../test/profile.ts";
import { renderApp } from "../../../test/render-app.tsx";

const { t } = ME_TEXTS.sv;

const MOBILE = "070-174 06 05";
const FIRST = "070-174 06 06";
const SECOND = "070-174 06 07";
const ELSEWHERE = "070-174 06 08";
const A = "elin.a@example.org";
const B = "elin.b@example.org";

/** What the reads of the person do once both changes are sent. */
const READS = [{ reads: "answer late" }, { reads: "fail" }] as const;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Time for a read to answer, and for its answer to show. */
const aWhile = () => wait(250);

/** A made-up server that makes each change at once, and whose answers wait on the network: `answers[0]` brings the first one's. */
function slowServer(more: Partial<Me> = {}, session: Session = SESSION) {
  const server = personServer(session, { mobile: MOBILE, ...more });
  const answers: (() => void)[] = [];
  const make = server.updateMe.getMockImplementation();
  server.updateMe.mockImplementation(async (body, options) => {
    const profile = (await make?.(body, options)) ?? profileOf(server.me());
    const answer = deferred<Profile>();
    answers.push(() => {
      answer.resolve(profile);
    });
    return answer.promise;
  });
  /** The reads of the person fail from now on. */
  const failReads = () => {
    const fails = () => Promise.reject(refusal(500, "internal-error", "Made-up detail."));
    server.getMe.mockImplementation(fails);
    server.getSession.mockImplementation(fails);
  };
  /** They take their time from now on, or fail. */
  const readsThen = (how: (typeof READS)[number]["reads"]) => {
    if (how === "fail") {
      failReads();
      return;
    }
    server.getMe.mockImplementation(async () => {
      await wait(100);
      return server.me();
    });
  };
  return { ...server, answers, failReads, readsThen };
}

async function shown(server: ReturnType<typeof personServer>) {
  const app = await renderApp(server.client(), "/me");
  await expect.poll(() => row("Mobilnummer")).toBeDefined();
  return app;
}

/** Types a value in the row's field and sends it with the password: the change number `which` of the page's. The row is open. */
async function send(server: ReturnType<typeof personServer>, label: string, value: string, which: number) {
  await userEvent.fill(field(label), value);
  await userEvent.keyboard("{Enter}");
  await verify();
  await expect.poll(() => server.updateMe.mock.calls.length).toBe(which);
}

/** Closes the dialog of a change that runs, and leaves its row open. */
async function closeDialog() {
  await userEvent.keyboard("{Escape}");
  await expect.element(save()).toHaveFocus();
}

/** Every text that `look` has given from now on, when it gave one, for a value that must not show, also not for a moment. */
function seenOf(look: () => string | undefined) {
  const seen = new Set<string>();
  const add = () => {
    const now = look();
    if (now !== undefined) {
      seen.add(now);
    }
  };
  const observer = new MutationObserver(add);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => {
    observer.disconnect();
  });
  add();
  return () => [...seen];
}

/** The person's data change in another tab, and the page reads them. */
async function readsElsewhere(server: ReturnType<typeof personServer>, change: Parameters<typeof changed>[1]) {
  server.becomes(changed(server.me(), change));
  const calls = server.getMe.mock.calls.length;
  window.dispatchEvent(new Event("focus"));
  await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
  await aWhile();
}

const mobile = () => valueOf("Mobilnummer");
const greeting = () => page.getByText(/^Välkommen /u).element().textContent;
/** What the page says last of a change that is made. */
const said = () => document.querySelector("header [role=status]:not(:empty)")?.textContent;
/** Takes the number away with the password: the change number `which` of the page's. The row is open. */
async function remove(server: ReturnType<typeof personServer>, which: number) {
  await userEvent.click(button("Ta bort mobilnummer"));
  await verify();
  await expect.poll(() => server.updateMe.mock.calls.length).toBe(which);
}
/** What the row says of the code of a new address. */
const code = () => field("Verifieringskod").elements()[0]?.closest("form")?.querySelector("p")?.textContent;

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("two changes of the same thing", () => {
  it.each(READS)("the number that was sent last shows once it is saved, and not the first one, when the reads after it $reads", async ({ reads }) => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    await closeDialog();
    await send(server, "Mobilnummer", SECOND, 2);
    server.answers[0]?.();
    await expect.poll(said).toBe("Mobilnumret är sparat.");
    server.readsThen(reads);
    const calls = server.getMe.mock.calls.length;
    const seen = seenOf(mobile);
    server.answers[1]?.();
    await expect.poll(mobile).toBe(SECOND);
    // The server may have made the two in the other order, so the page asks.
    await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
    await aWhile();
    expect(seen()).toEqual([SECOND]);
  });

  it.each(READS)("the name that was sent last shows in the row and the greeting, and not the first one, when the reads after it $reads", async ({ reads }) => {
    const server = slowServer();
    await shown(server);
    await open("Ändra namn");
    await send(server, "Förnamn", "Elina", 1);
    await closeDialog();
    await send(server, "Förnamn", "Ellen", 2);
    server.answers[0]?.();
    await expect.poll(greeting).toBe("Välkommen Elina");
    server.readsThen(reads);
    const seen = seenOf(() => (valueOf("Namn") === undefined ? undefined : `${String(valueOf("Namn"))} / ${greeting()}`));
    server.answers[1]?.();
    await expect.poll(() => valueOf("Namn")).toBe("Ellen Sten Kilvant");
    await aWhile();
    expect(seen()).toEqual(["Ellen Sten Kilvant / Välkommen Ellen"]);
  });

  it.each(READS)("the code step names the address that was sent last, and not the first one, when the reads after it $reads", async ({ reads }) => {
    const server = slowServer();
    await shown(server);
    await open("Ändra personlig e-post");
    await send(server, "Personlig e-post", A, 1);
    await closeDialog();
    await send(server, "Personlig e-post", B, 2);
    server.answers[0]?.();
    await aWhile();
    server.readsThen(reads);
    const seen = seenOf(code);
    server.answers[1]?.();
    await expect.poll(() => String(code())).toContain(B);
    await aWhile();
    expect(seen().filter((text) => !text.includes(B))).toEqual([]);
    await expect.element(field("Verifieringskod")).toHaveFocus();
  });

  it("the code step says the same when the answer of the first address comes last", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra personlig e-post");
    await send(server, "Personlig e-post", A, 1);
    await closeDialog();
    await send(server, "Personlig e-post", B, 2);
    server.answers[1]?.();
    await expect.poll(() => String(code())).toContain(`${B}. Den gäller i 20 minuter.`);
    await aWhile();
    const seen = seenOf(code);
    const calls = server.getMe.mock.calls.length;
    server.answers[0]?.();
    await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
    await aWhile();
    expect(seen()).toHaveLength(1);
  });

  it("so it is when the page has read the first number before its answer came, and when that answer never comes", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    await closeDialog();
    // The server makes the second one later: the read in between finds the first.
    const between = server.me();
    await send(server, "Mobilnummer", SECOND, 2);
    server.getMe.mockImplementationOnce(() => Promise.resolve(between));
    const calls = server.getMe.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
    await aWhile();
    server.failReads();
    const seen = seenOf(mobile);
    server.answers[1]?.();
    await expect.poll(mobile).toBe(SECOND);
    await aWhile();
    expect(seen()).toEqual([SECOND]);
  });

  it("so it is when the person has left the section between the two", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    await closeDialog();
    await page.getByRole("link", { name: t("me.sections.about"), exact: true }).click();
    await expect.poll(() => row("Mobilnummer")).toBeUndefined();
    const before = { ...server.me(), mobile: MOBILE };
    server.getMe.mockImplementationOnce(() => Promise.resolve(before));
    await page.getByRole("link", { name: t("me.sections.personal"), exact: true }).click();
    await expect.poll(mobile).toBe(MOBILE);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", SECOND, 2);
    server.failReads();
    server.answers[0]?.();
    await aWhile();
    const seen = seenOf(mobile);
    server.answers[1]?.();
    await expect.poll(mobile).toBe(SECOND);
    await aWhile();
    expect(seen()).toEqual([SECOND]);
  });

  it("the first answer changes nothing when it comes last, also when the person has gone back to the number of before both", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    await closeDialog();
    await userEvent.click(cancel());
    // The tab comes back, and the page reads the new number.
    window.dispatchEvent(new Event("focus"));
    await expect.poll(mobile).toBe(FIRST);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", MOBILE, 2);
    server.answers[1]?.();
    await expect.poll(mobile).toBe(MOBILE);
    await aWhile();
    server.failReads();
    const seen = seenOf(mobile);
    const calls = server.getMe.mock.calls.length;
    server.answers[0]?.();
    await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
    await aWhile();
    expect(seen()).toEqual([MOBILE]);
  });

  it.each([
    { what: "a number after a removal", first: remove, second: (server: ReturnType<typeof personServer>, which: number) => send(server, "Mobilnummer", SECOND, which), shows: SECOND, says: "Mobilnumret är sparat." },
    { what: "a removal after a number", first: (server: ReturnType<typeof personServer>, which: number) => send(server, "Mobilnummer", FIRST, which), second: remove, shows: "Inte tillagt", says: "Mobilnumret är borttaget." },
  ])("the notice too is of the change that was sent last, when the first one's answer comes after its own: $what", async ({ first, second, shows, says }) => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await first(server, 1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await second(server, 2);
    server.answers[1]?.();
    await expect.poll(mobile).toBe(shows);
    await expect.poll(said).toBe(says);
    const seen = seenOf(() => `${String(mobile())}: ${String(said())}`);
    const calls = server.getMe.mock.calls.length;
    server.answers[0]?.();
    // The page has the late answer, and asks the server which of the two holds.
    await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
    await aWhile();
    expect(seen()).toEqual([`${shows}: ${says}`]);
  });

  it("a dialog that asks for the first value again stays when the first one's answer comes last, since the page does not show that value", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    await closeDialog();
    await send(server, "Mobilnummer", SECOND, 2);
    server.answers[1]?.();
    await expect.poll(mobile).toBe(SECOND);
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), FIRST);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    const calls = server.getMe.mock.calls.length;
    server.answers[0]?.();
    await expect.poll(() => server.getMe.mock.calls.length).toBe(calls + 1);
    await aWhile();
    await expect.element(password()).toHaveFocus();
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.map(([body]) => body.mobile)).toEqual([FIRST, SECOND, FIRST]);
    server.answers[2]?.();
    await expect.poll(mobile).toBe(FIRST);
  });

  it("a new address that is sent while the code of the one before is checked shows its own step", async () => {
    const server = slowServer({ emailChange: { email: A, expiresAt: EXPIRES_AT } });
    const confirmed = deferred<Profile>();
    const make = server.confirmPersonalEmail.getMockImplementation();
    server.confirmPersonalEmail.mockImplementationOnce(async (body, options) => {
      const profile = (await make?.(body, options)) ?? profileOf(server.me());
      await confirmed.promise;
      return profile;
    });
    await shown(server);
    await userEvent.fill(field("Verifieringskod"), CODE);
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => server.confirmPersonalEmail.mock.calls.length).toBe(1);
    await userEvent.click(cancel());
    await open("Ändra personlig e-post");
    await send(server, "Personlig e-post", B, 1);
    confirmed.resolve(profileOf(server.me()));
    await expect.poll(said).toBe("Den personliga e-posten är ändrad.");
    server.failReads();
    server.answers[0]?.();
    await expect.poll(() => String(code())).toContain(B);
    await expect.element(field("Verifieringskod")).toHaveFocus();
  });

  it("another tab's number that the page has read since both were sent stays", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    await closeDialog();
    await send(server, "Mobilnummer", SECOND, 2);
    await readsElsewhere(server, { mobile: ELSEWHERE });
    server.failReads();
    const seen = seenOf(mobile);
    server.answers[0]?.();
    server.answers[1]?.();
    await expect.poll(mobile).toBe(ELSEWHERE);
    await aWhile();
    expect(seen()).toEqual([ELSEWHERE]);
  });

  it("so does one that is what a change of this page gave, once that change was made before the next one was sent", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", FIRST, 1);
    server.answers[0]?.();
    await expect.poll(mobile).toBe(FIRST);
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await readsElsewhere(server, { mobile: ELSEWHERE });
    await expect.poll(mobile).toBe(ELSEWHERE);
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", SECOND, 2);
    await closeDialog();
    await userEvent.click(cancel());
    await readsElsewhere(server, { mobile: FIRST });
    await expect.poll(mobile).toBe(FIRST);
    server.failReads();
    const seen = seenOf(mobile);
    server.answers[1]?.();
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    await aWhile();
    expect(seen()).toEqual([FIRST]);
  });
});

describe("a change of another thing", () => {
  it("whose answer is from before the first one, though it was sent after it, takes nothing back", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra namn");
    await send(server, "Förnamn", "Elina", 1);
    await closeDialog();
    await userEvent.click(cancel());
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), SECOND);
    await userEvent.keyboard("{Enter}");
    // The server took the number first, though it was sent last.
    const number = deferred<Profile>();
    server.updateMe.mockImplementationOnce(() => number.promise);
    await verify();
    await expect.poll(() => server.updateMe.mock.calls.length).toBe(2);
    server.answers[0]?.();
    await expect.poll(greeting).toBe("Välkommen Elina");
    await aWhile();
    server.failReads();
    const seen = seenOf(() => `${String(valueOf("Namn"))} / ${greeting()}`);
    number.resolve({ user: SESSION.user, twoStep: "new_device_90_days", mobile: SECOND });
    await expect.poll(mobile).toBe(SECOND);
    await expect.element(notice("Mobilnumret är sparat.")).toBeVisible();
    await aWhile();
    expect(seen()).toEqual(["Elina Sten Kilvant / Välkommen Elina"]);
  });

  it("says that it is made also when its answer comes after a later change's: neither took the other's place", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await remove(server, 1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await open("Ändra namn");
    await send(server, "Förnamn", "Elina", 2);
    server.answers[1]?.();
    await expect.poll(said).toBe("Namnet är sparat.");
    server.failReads();
    server.answers[0]?.();
    await expect.poll(said).toBe("Mobilnumret är borttaget.");
    await expect.poll(mobile).toBe("Inte tillagt");
    expect(valueOf("Namn")).toBe("Elina Sten Kilvant");
  });

  it("of the person who was signed in before is no change of this one's: another tab's number stays, though that person sent the same", async () => {
    const before = personServer(SESSION, { mobile: MOBILE });
    before.updateMe.mockImplementationOnce(() => Promise.reject(dropped()));
    const server = slowServer({}, ANOTHER_IN_COMPANY);
    let now: Pick<typeof server, "getSession" | "getMe" | "updateMe"> = before;
    await renderApp(before.client({ getSession: (...of) => now.getSession(...of), getMe: (...of) => now.getMe(...of), updateMe: (...of) => now.updateMe(...of) }), "/me");
    await open("Ändra mobilnummer");
    await send(before, "Mobilnummer", FIRST, 1);
    await expect.element(button(t("outside.retry"))).toBeVisible();
    await closeDialog();
    now = server;
    window.dispatchEvent(new Event("focus"));
    await expect.poll(greeting).toBe("Välkommen Måns");
    await open("Ändra mobilnummer");
    await send(server, "Mobilnummer", SECOND, 1);
    await closeDialog();
    await userEvent.click(cancel());
    await readsElsewhere(server, { mobile: FIRST });
    await expect.poll(mobile).toBe(FIRST);
    server.failReads();
    const seen = seenOf(mobile);
    server.answers[0]?.();
    await expect.poll(said).toBe("Mobilnumret är sparat.");
    await aWhile();
    expect(seen()).toEqual([FIRST]);
  });

  it("that was sent while a number is being taken away leaves another tab's name that the page has read since", async () => {
    const server = slowServer();
    await shown(server);
    await open("Ändra mobilnummer");
    await remove(server, 1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    await userEvent.click(cancel());
    await open("Ändra namn");
    await send(server, "Förnamn", "Elina", 2);
    await closeDialog();
    await userEvent.click(cancel());
    await readsElsewhere(server, { firstName: "Elisabet", lastName: "Sten Kilvant" });
    await expect.poll(greeting).toBe("Välkommen Elisabet");
    server.failReads();
    const seen = seenOf(() => `${String(valueOf("Namn"))} / ${greeting()}`);
    server.answers[1]?.();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    await aWhile();
    expect(seen()).toEqual(["Elisabet Sten Kilvant / Välkommen Elisabet"]);
  });
});

