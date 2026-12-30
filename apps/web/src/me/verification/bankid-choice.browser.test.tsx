// SPDX-License-Identifier: AGPL-3.0-only

// BankID as the proof of a change on the pages of /me (issue #148, The
// verification, item 5: V2 and V3; docs/design/screens/profile.md, The
// verification dialog), in the rows and the card that have the choice, from
// what the person presses to what the server gets. The test holds the clock
// of the order (order-clock.ts), and the server is made up: no test calls
// BankID. What the dialog does with an order in cases that no row makes by
// itself is in bankid-order.browser.test.tsx, and how the choice looks in
// bankid-look.browser.test.tsx.

import type { BankIdOrder, BankIdVerificationStatus, Me, Operations, Profile, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { orderId, qrCode } from "../../../test/bankid.ts";
import {
  BANKID_SESSION,
  EITHER,
  NEW_NAME,
  ORDER_FAILED,
  WAITS_FOR_BANKID,
  asksForName,
  choice,
  choosesBankId,
  notVerified,
  primary,
  secondPressPassed,
  signs,
  startsOrder,
  verificationServer,
  type VerificationServer,
} from "../../../test/bankid-verification.ts";
import { seeCaches } from "../../../test/cached.ts";
import { asksToDelete, deleteDialog, deletionServer, showsDeletion } from "../../../test/deletion.ts";
import { NO_METHODS, SESSION, SIGNED_OUT, deferred, refusal } from "../../../test/fake-client.ts";
import type { HeldClock } from "../../../test/held-clock.ts";
import { heldByReact } from "../../../test/in-memory.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { goOffline, goOnline } from "../../../test/online.ts";
import { holdOrderClock } from "../../../test/order-clock.ts";
import { PASSWORD, button, dialog, field, notice, open, password, personServer, row, valueOf, verify } from "../../../test/personal-rows.ts";
import { ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";
import { PROVIDERS, card, linkOf, securityServer, showSecurity } from "../../../test/security-cards.ts";
import { CallFailed } from "../../api/call.ts";
import { DISPLAY_MS } from "../../bankid/use-order.ts";

const { t } = ME_TEXTS.sv;
const DETAIL = "Made-up detail of the server.";
const MOBILE = "070-174 06 07";
const OTHER_MOBILE = "070-174 06 08";
const HELP = "Den här ändringen kräver ditt lösenord.";
const SECOND = 1_000;

let clock: HeldClock;
let order: VerificationServer;

beforeEach(async () => {
  await page.viewport(1280, 800);
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  order = verificationServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await page.viewport(1280, 800);
});

/** Shows Personuppgifter of a person in the session, whose changes the made-up order verifies. */
async function showsRows(session: Session = BANKID_SESSION, more: Partial<Me> = {}, others: Partial<Operations> = {}, shows: (client: Operations, path: string) => ReturnType<typeof renderApp> = renderApp) {
  const server = personServer(session, more);
  const app = await shows(server.client({ ...order.operations, ...others }), "/me");
  await expect.poll(() => row("Namn")).toBeDefined();
  return { ...server, app };
}

/** Shows Säkerhet of the same person, with an account linked at Google. */
async function showsAccounts(session: Session = BANKID_SESSION) {
  const server = securityServer(session, { oidcLinks: [linkOf("google", "elin.sten@example.com")] });
  await showSecurity(server.client({ ...order.operations, getLoginMethods: () => Promise.resolve(PROVIDERS) }));
  await expect.element(card("Kopplade konton")).toBeVisible();
  return server;
}

/** The changes that BankID may verify too, but for the deletion: how the person asks for each, the order's operation and change, and what the write gets beside its verification. */
const CHANGES: readonly {
  readonly what: string;
  /** Opens the dialog, and gives the bodies of the change's calls. */
  readonly asks: (session?: Session) => Promise<() => readonly unknown[]>;
  readonly operation: string;
  readonly change: object;
  readonly body: object;
  readonly said: string;
}[] = [
  {
    what: "the name",
    asks: async (session) => {
      const { updateMe } = await showsRows(session);
      await asksForName();
      return () => updateMe.mock.calls.map(([body]) => body);
    },
    operation: "updateMe",
    change: NEW_NAME,
    body: NEW_NAME,
    said: "Namnet är sparat.",
  },
  {
    what: "the mobile number",
    asks: async (session) => {
      const { updateMe } = await showsRows(session, { mobile: MOBILE });
      await open("Ändra mobilnummer");
      await userEvent.fill(field("Mobilnummer"), ` ${OTHER_MOBILE} `);
      await userEvent.keyboard("{Enter}");
      return () => updateMe.mock.calls.map(([body]) => body);
    },
    operation: "updateMe",
    change: { mobile: OTHER_MOBILE },
    body: { mobile: OTHER_MOBILE },
    said: "Mobilnumret är sparat.",
  },
  {
    what: "the mobile number that goes",
    asks: async (session) => {
      const { updateMe } = await showsRows(session, { mobile: MOBILE });
      await open("Ändra mobilnummer");
      await userEvent.click(button("Ta bort mobilnummer"));
      return () => updateMe.mock.calls.map(([body]) => body);
    },
    operation: "updateMe",
    change: { mobile: null },
    body: { mobile: null },
    said: "Mobilnumret är borttaget.",
  },
  {
    what: "Koppla bort",
    asks: async (session) => {
      const { unlinkOidc } = await showsAccounts(session);
      await userEvent.click(button("Koppla bort Google"));
      return () => unlinkOidc.mock.calls.map(([body]) => body);
    },
    operation: "unlinkOidc",
    change: { provider: "google" },
    body: { provider: "google" },
    said: "Google-kontot är bortkopplat.",
  },
];

/** Every dialog that offers the choice, its text in a session from a BankID login, and the one in any other. The deletion's is its own in both, and its order is in privacy/delete.browser.test.tsx. */
const OFFERED: readonly {
  readonly what: string;
  readonly asks: (session?: Session) => Promise<unknown>;
  readonly itsDialog: typeof dialog;
  readonly text: string;
  readonly textOfOthers: string;
}[] = [
  ...CHANGES.map(({ what, asks }) => ({ what, asks, itsDialog: dialog, text: EITHER, textOfOthers: "Ange ditt lösenord för att spara ändringen." })),
  {
    what: "Radera NortFox ID",
    asks: async (session = BANKID_SESSION) => {
      await showsDeletion(deletionServer(session).client(order.operations));
      await asksToDelete();
    },
    itsDialog: deleteDialog,
    text: t("me.privacy.delete-text"),
    textOfOthers: t("me.privacy.delete-text"),
  },
];

describe("the choice (V2)", () => {
  it.each(OFFERED)("a BankID session gets it for $what, with the password first and the text of such a session", async ({ asks, itsDialog, text }) => {
    await asks();
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).not.toHaveAccessibleDescription();
    await expect.element(itsDialog()).toHaveAccessibleDescription(text);
    await expect.element(choice.bankId()).toBeVisible();
    await expect.element(choice.password()).not.toBeInTheDocument();
    expect(order.calls).toEqual([]);
  });

  it.each<readonly [string, () => Promise<void>]>([
    [
      "Personlig e-post",
      async () => {
        await showsRows();
        await open("Ändra personlig e-post");
        await userEvent.fill(field("Personlig e-post"), "elin.ny@example.com");
        await userEvent.keyboard("{Enter}");
      },
    ],
    [
      "Lägg till personnummer",
      async () => {
        await showsRows(BANKID_SESSION, {}, { getLoginMethods: () => Promise.resolve({ ...NO_METHODS, bankId: true }) });
        await userEvent.click(button("Lägg till personnummer"));
      },
    ],
    [
      "Tvåstegsverifiering",
      async () => {
        await showsAccounts();
        await userEvent.click(page.getByRole("radio", { name: "Vid varje inloggning", exact: true }));
        await userEvent.click(card("Tvåstegsverifiering").getByRole("button", { name: "Spara", exact: true }));
      },
    ],
    [
      "Byt autentiseringsapp",
      async () => {
        await showsAccounts();
        await userEvent.click(button("Byt autentiseringsapp"));
      },
    ],
    [
      "Skapa en ny återställningskod",
      async () => {
        await showsAccounts();
        await userEvent.click(button("Skapa en ny återställningskod"));
      },
    ],
  ])("every other change offers only the password, with its help text: %s", async (_, asks) => {
    await asks();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(password()).toHaveAccessibleDescription(HELP);
    await expect.element(choice.bankId()).not.toBeInTheDocument();
    await expect.element(page.getByRole("dialog").getByText(EITHER)).not.toBeInTheDocument();
  });

  it.each(
    OFFERED.flatMap((offered) => (["password-email", "password-personnummer", "oidc"] as const).map((method) => ({ ...offered, method }))),
  )("any other session sees only the password: $what in a session of $method", async ({ asks, itsDialog, textOfOthers, method }) => {
    await asks({ ...SESSION, method });
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).not.toHaveAccessibleDescription();
    await expect.element(itsDialog()).toHaveAccessibleDescription(textOfOthers);
    expect(itsDialog().element().textContent).not.toContain("BankID");
  });

  it("Verifiera med BankID sends nothing: it changes the password's place alone, and the way back is an empty field", async () => {
    const { updateMe } = await showsRows();
    await asksForName();
    await userEvent.fill(password(), PASSWORD);
    await choosesBankId();
    await expect.element(choice.chosen()).toBeVisible();
    await expect.element(password()).not.toBeInTheDocument();
    await expect.element(choice.bankId()).not.toBeInTheDocument();
    await expect.element(choice.code()).not.toBeInTheDocument();
    // What was typed has gone with its field.
    expect(heldByReact(PASSWORD)).toEqual([]);
    await secondPressPassed();
    await userEvent.click(choice.password());
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).toHaveValue("");
    await expect.element(password()).not.toHaveAccessibleDescription();
    await expect.element(choice.chosen()).not.toBeInTheDocument();
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual([]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("the switch takes away what the last try said, both ways", async () => {
    const { updateMe } = await showsRows();
    await asksForName();
    await userEvent.click(primary());
    await expect.element(password()).toHaveAccessibleDescription("Ange ditt lösenord.");
    await choosesBankId();
    await secondPressPassed();
    await userEvent.click(choice.password());
    await expect.element(password()).not.toHaveAccessibleDescription();
    updateMe.mockRejectedValueOnce(refusal(429, "too-many-attempts", DETAIL));
    await verify();
    await expect.element(choice.alert()).toBeVisible();
    await userEvent.click(choice.bankId());
    await expect.element(choice.password()).toHaveFocus();
    await expect.element(choice.alert()).not.toBeInTheDocument();
    order.start = () => Promise.reject(refusal(502, "bankid-failed", DETAIL));
    await userEvent.click(primary());
    await expect.element(choice.alert()).toBeVisible();
    await secondPressPassed();
    await userEvent.click(choice.password());
    await expect.element(choice.alert()).not.toBeInTheDocument();
    await expect.element(password()).toHaveFocus();
  });
});

describe("the order (V3)", () => {
  it.each(CHANGES)("the primary starts it with exactly the change, and on complete the same change goes with the order's id: $what", async ({ asks, operation, change, body, said }) => {
    const bodies = await asks();
    await startsOrder();
    expect(order.starts).toEqual([{ body: { operation, change, kind: "other-device" }, key: expect.any(String) as string }]);
    await clock.pass(SECOND);
    expect(bodies()).toEqual([]);
    signs(order);
    await clock.pass(SECOND);
    await expect.element(notice(said)).toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(bodies()).toEqual([{ ...body, verification: { bankIdOrderId: orderId(1) } }]);
    // Nothing asks for the order any more.
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1", "collect 1"]);
  });

  it("the row shows the new name, and has the focus on its Ändra", async () => {
    await showsRows();
    await asksForName();
    await startsOrder();
    signs(order);
    await clock.pass(SECOND);
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    await expect.element(button("Ändra namn")).toHaveFocus();
  });

  it("each start has a new key and the kind other-device, a collect has none, and the change keeps its own, also after a wrong password", async () => {
    const { updateMe } = await showsRows();
    await asksForName();
    updateMe.mockRejectedValueOnce(notVerified("/verification"));
    await verify("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await startsOrder();
    signs(order);
    updateMe.mockRejectedValueOnce(notVerified("/verification"));
    await clock.pass(SECOND);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await userEvent.click(primary());
    await expect.poll(() => order.starts.length).toBe(2);
    await clock.pass(SECOND);
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    const keys = order.starts.map(({ key }) => key);
    expect(keys.every((key) => /^[0-9a-f-]{36}$/u.test(key))).toBe(true);
    expect(new Set(keys).size).toBe(2);
    expect(order.starts.map(({ body }) => body.kind)).toEqual(["other-device", "other-device"]);
    expect(order.collects).toEqual([
      { number: 1, body: {}, options: ["signal"] },
      { number: 2, body: {}, options: ["signal"] },
    ]);
    const changes = updateMe.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);
    expect(changes).toHaveLength(3);
    expect(new Set(changes).size).toBe(1);
    expect(keys).not.toContain(changes[0]);
    expect(updateMe.mock.calls.map(([{ verification }]) => verification)).toEqual([{ password: "another-made-up-password" }, { bankIdOrderId: orderId(1) }, { bankIdOrderId: orderId(2) }]);
  });

  it("the form sent again while the order runs, as a password manager may do past the busy button, starts no other", async () => {
    await showsRows();
    await asksForName();
    await startsOrder();
    const drawn = choice.drawn();
    document.querySelector<HTMLFormElement>("[role=dialog] form")?.requestSubmit();
    await clock.pass(0);
    expect(order.calls).toEqual(["start 1"]);
    expect(choice.drawn()).toBe(drawn);
  });

  it("a collect waits a second after each answer, and never goes beside another", async () => {
    await showsRows();
    await asksForName();
    await startsOrder();
    expect(order.calls).toEqual(["start 1"]);
    await clock.pass(SECOND - 1);
    expect(order.calls).toEqual(["start 1"]);
    const slow = deferred<BankIdVerificationStatus>();
    order.collect = () => slow.promise;
    await clock.pass(1);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    await clock.pass(4 * SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    slow.resolve({ status: "pending", hintCode: "outstandingTransaction", qrData: qrCode(1, 1) });
    await clock.pass(SECOND - 1);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    await clock.pass(1);
    expect(order.calls).toEqual(["start 1", "collect 1", "collect 1"]);
  });

  it("each pending answer shows its QR code, also once it is scanned, and Väntar på BankID. comes once, with the first", async () => {
    const started = deferred<BankIdOrder>();
    order.start = () => started.promise;
    await showsRows();
    await asksForName();
    await choosesBankId();
    expect(choice.said()).toBe("");
    const said: string[] = [];
    const status = page.getByRole("dialog").getByRole("status").element();
    const observer = new MutationObserver(() => {
      said.push(status.textContent);
    });
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    await userEvent.click(primary());
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    // Its place waits for the code, and says no word before it.
    await expect.poll(() => document.querySelector("[role=dialog] [data-slot=loading]")).not.toBeNull();
    expect(choice.said()).toBe("");
    started.resolve({ orderId: orderId(1), kind: "other-device", qrData: qrCode(1, 0) });
    await expect.element(choice.code()).toBeVisible();
    expect(document.querySelector("[role=dialog] [data-slot=loading]")).toBeNull();
    const drawn = [choice.drawn()];
    for (const hintCode of ["outstandingTransaction", "outstandingTransaction", "userSign"]) {
      order.collect = (pending) => Promise.resolve({ ...pending, hintCode });
      await clock.pass(SECOND);
      drawn.push(choice.drawn());
    }
    expect(new Set(drawn).size).toBe(4);
    observer.disconnect();
    expect(said).toEqual([WAITS_FOR_BANKID]);
  });

  it("the password's place and the link stay as they are while an order runs, and the primary is busy", async () => {
    await showsRows();
    await asksForName();
    await startsOrder();
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    await expect.element(primary()).toHaveFocus();
    await expect.element(choice.chosen()).toBeVisible();
    await expect.element(choice.password()).toBeVisible();
    // A second press starts no second order.
    await userEvent.keyboard("{Enter}");
    await clock.pass(SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
  });
});

describe("an order that the person leaves sends no change (V3)", () => {
  /** The ways to leave an order whose collect runs, each with what then stands on the page. */
  const WAYS: readonly (readonly [string, () => Promise<void>])[] = [
    [
      "Avbryt",
      async () => {
        await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Avbryt", exact: true }));
        await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      },
    ],
    [
      "Esc",
      async () => {
        await userEvent.keyboard("{Escape}");
        await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      },
    ],
    [
      "Använd lösenord i stället",
      async () => {
        await secondPressPassed();
        await userEvent.click(choice.password());
        await expect.element(password()).toHaveFocus();
      },
    ],
    [
      "a page that the browser leaves",
      async () => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        // In the event itself: the browser keeps the page as it then stands.
        expect(document.querySelector("[role=dialog] form svg[role=img]")).toBeNull();
        await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      },
    ],
  ];

  it.each(WAYS)("%s, also when BankID says after it that the order is complete", async (_, leaves) => {
    const { updateMe } = await showsRows();
    await asksForName();
    await startsOrder();
    const answer = deferred<BankIdVerificationStatus>();
    order.collect = () => answer.promise;
    await clock.pass(SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    await leaves();
    answer.resolve({ status: "complete" });
    await clock.pass(5 * SECOND);
    expect(updateMe).not.toHaveBeenCalled();
    // Nothing asks for it any more either, and nothing cancels it: the made-up client has no such call.
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    await expect.element(notice("Namnet är sparat.")).not.toBeInTheDocument();
  });

  it.each(WAYS)("%s, while its start runs, and the order that the start then brings is asked for by nobody", async (_, leaves) => {
    const { updateMe } = await showsRows();
    await asksForName();
    await choosesBankId();
    const started = deferred<BankIdOrder>();
    order.start = () => started.promise;
    await userEvent.click(primary());
    await expect.poll(() => order.calls).toEqual(["start 1"]);
    await leaves();
    signs(order);
    started.resolve({ orderId: orderId(1), kind: "other-device", qrData: qrCode(1, 0) });
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual(["start 1"]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("a new order in its place, though the first one then completes", async () => {
    const { updateMe } = await showsRows();
    await asksForName();
    await startsOrder();
    // The time runs out, and a collect still runs for a scan in the last second.
    await clock.skip(DISPLAY_MS - SECOND);
    const late = deferred<BankIdVerificationStatus>();
    order.collect = (pending, number) => (number === 1 ? late.promise : Promise.resolve(pending));
    await clock.pass(2 * SECOND);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await userEvent.click(primary());
    await expect.element(choice.code()).toBeVisible();
    late.resolve({ status: "complete" });
    await clock.pass(3 * SECOND);
    expect(updateMe).not.toHaveBeenCalled();
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    signs(order);
    await clock.pass(SECOND);
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    expect(updateMe.mock.calls.map(([{ verification }]) => verification)).toEqual([{ bankIdOrderId: orderId(2) }]);
  });

  it("a start waits for the one that runs, so that the later one is the order that holds, and leaves only for a dialog that still wants it", async () => {
    await showsRows();
    await asksForName();
    await choosesBankId();
    const first = deferred<BankIdOrder>();
    order.start = (answer, number) => (number === 1 ? first.promise : Promise.resolve(answer));
    await userEvent.click(primary());
    await expect.poll(() => order.calls).toEqual(["start 1"]);
    /** Leaves the dialog, opens it again and starts another order. */
    const again = async () => {
      await userEvent.keyboard("{Escape}");
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      await userEvent.click(button("Spara"));
      await expect.element(password()).toHaveFocus();
      await choosesBankId();
      await userEvent.click(primary());
      await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    };
    await again();
    await again();
    await clock.pass(SECOND);
    expect(order.calls).toEqual(["start 1"]);
    first.resolve({ orderId: orderId(1), kind: "other-device", qrData: qrCode(1, 0) });
    await expect.element(choice.code()).toBeVisible();
    // One start alone: the dialog in the middle has closed.
    expect(order.calls).toEqual(["start 1", "start 2"]);
    await clock.pass(SECOND);
    expect(order.calls).toEqual(["start 1", "start 2", "collect 2"]);
  });
});

describe("an order that fails (V3)", () => {
  /** An answer of the first collect, in the place of a pending one. */
  const collected = (answer: BankIdVerificationStatus) => () => {
    order.collect = (pending, number) => Promise.resolve(number === 1 ? answer : pending);
  };
  it.each<readonly [string, () => void]>([
    ["the person broke it off in the app", collected({ status: "failed", hintCode: "userCancel" })],
    ["another tab started one in its place", collected({ status: "failed" })],
    [
      "bankid-failed at the start",
      () => {
        order.start = (answer, number) => (number === 1 ? Promise.reject(refusal(502, "bankid-failed", DETAIL)) : Promise.resolve(answer));
      },
    ],
    [
      "bankid-failed at a collect",
      () => {
        order.collect = (pending, number) => (number === 1 ? Promise.reject(refusal(502, "bankid-failed", DETAIL)) : Promise.resolve(pending));
      },
    ],
    [
      "verification-failed at /orderId",
      () => {
        order.collect = (pending, number) => (number === 1 ? Promise.reject(notVerified("/orderId")) : Promise.resolve(pending));
      },
    ],
  ])("%s: the one text, with the focus, and both ways on from it", async (_, fails) => {
    const { updateMe } = await showsRows();
    await asksForName();
    await choosesBankId();
    fails();
    await userEvent.click(primary());
    await expect.poll(() => order.starts.length).toBe(1);
    await clock.pass(SECOND);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await expect.element(choice.alert()).toHaveAttribute("data-look", "refusal");
    await expect.poll(() => document.activeElement?.firstElementChild).toBe(choice.alert().element());
    expect(document.body.textContent).not.toContain(DETAIL);
    await expect.element(choice.code()).not.toBeInTheDocument();
    expect(choice.said()).toBe("");
    // Nothing starts another one by itself: two tabs would end each other's for ever.
    await clock.pass(10 * SECOND);
    expect(order.starts).toHaveLength(1);
    // The primary starts a new one, and what the first one said goes.
    await expect.element(primary()).not.toHaveAttribute("aria-busy");
    await userEvent.click(primary());
    await expect.element(choice.code()).toBeVisible();
    await expect.element(choice.alert()).not.toBeInTheDocument();
    expect(new Set(order.starts.map(({ key }) => key)).size).toBe(2);
    expect(order.starts[1]?.body).toEqual(order.starts[0]?.body);
    // The password works too.
    await secondPressPassed();
    await userEvent.click(choice.password());
    await verify();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    expect(updateMe.mock.calls.map(([{ verification }]) => verification)).toEqual([{ password: PASSWORD }]);
  });

  it("verification-failed at /verification of the change: the one text at the top, and nothing on a field", async () => {
    const { updateMe } = await showsRows();
    updateMe.mockRejectedValueOnce(notVerified("/verification"));
    await asksForName();
    await startsOrder();
    signs(order);
    await clock.pass(SECOND);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await expect.poll(() => document.activeElement?.firstElementChild).toBe(choice.alert().element());
    expect(valueOf("Namn")).toBeUndefined();
    await secondPressPassed();
    await userEvent.click(choice.password());
    await expect.element(password()).not.toHaveAccessibleDescription();
    await expect.element(choice.alert()).not.toBeInTheDocument();
  });

  it.each([
    ["bankid-already-in-progress", 422, "refusal", "En BankID-verifiering pågår redan. Avsluta den i BankID-appen och försök igen."],
    ["bankid-not-configured", 422, "refusal", "Den här installationen har inte BankID. Använd lösenord."],
  ] as const)("%s shows its own text", async (code, status, look, said) => {
    order.start = () => Promise.reject(refusal(status, code, DETAIL));
    await showsRows();
    await asksForName();
    await choosesBankId();
    await userEvent.click(primary());
    await expect.element(choice.alert()).toHaveTextContent(said);
    await expect.element(choice.alert()).toHaveAttribute("data-look", look);
    await expect.element(choice.password()).toBeVisible();
    await expect.element(primary()).not.toHaveAttribute("aria-busy");
  });

  it("bankid-unavailable at the start is tried again as it asks, and shows its own text at the third, in the warning look and with no time", async () => {
    order.start = () => Promise.reject(refusal(503, "bankid-unavailable", DETAIL, {}, 5));
    await showsRows();
    await asksForName();
    await choosesBankId();
    await userEvent.click(primary());
    await expect.poll(() => order.starts.length).toBe(1);
    await clock.pass(5 * SECOND);
    expect(order.starts).toHaveLength(2);
    await expect.element(choice.alert()).not.toBeInTheDocument();
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    await clock.pass(5 * SECOND);
    expect(order.starts).toHaveLength(3);
    await expect.element(choice.alert()).toHaveTextContent("BankID har underhåll just nu. Vänta en stund och försök igen, eller använd lösenord.");
    await expect.element(choice.alert()).toHaveAttribute("data-look", "warning");
    expect(choice.alert().element().textContent).not.toMatch(/\d/u);
    await clock.pass(30 * SECOND);
    expect(order.starts).toHaveLength(3);
  });

  it.each([
    ["firstName", "Förnamn", "Ange ett förnamn på högst 100 tecken, på en rad."],
    ["lastName", "Efternamn", "Ange ett efternamn på högst 100 tecken, på en rad."],
  ])("a 400 at /change/%s closes the dialog and shows on that field", async (name, label, said) => {
    order.start = () => Promise.reject(refusal(400, "invalid-request", DETAIL, { errors: [{ code: "bad-format", detail: DETAIL, pointer: `/change/${name}` }] }));
    const { updateMe } = await showsRows();
    await asksForName();
    await choosesBankId();
    await userEvent.click(primary());
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(field(label)).toHaveAccessibleDescription(said);
    await expect.element(field(label)).toHaveFocus();
    expect(document.querySelectorAll("#content [aria-invalid=true]")).toHaveLength(1);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("so does one at /change/mobile, and one that points there by itself", async () => {
    order.start = () => Promise.reject(refusal(400, "invalid-request", DETAIL, { errors: [{ code: "bad-format", detail: DETAIL, pointer: "/change/mobile" }] }));
    await showsRows(BANKID_SESSION, { mobile: MOBILE });
    await open("Ändra mobilnummer");
    await userEvent.fill(field("Mobilnummer"), OTHER_MOBILE);
    await userEvent.keyboard("{Enter}");
    await choosesBankId();
    await userEvent.click(primary());
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(field("Mobilnummer")).toHaveAccessibleDescription("Ange ett mobilnummer på högst 50 tecken, på en rad.");
  });

  it.each<readonly [string, () => unknown, string]>([
    ["fails", () => refusal(500, "internal-error", DETAIL, { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" }), `Servern svarade inte som väntat. ${ORDER_FAILED}`],
    ["gives no answer in time", () => new CallFailed({ kind: "timeout" }), `Servern svarade inte inom 30 sekunder. ${ORDER_FAILED}`],
  ])("a start that %s says so with the one text, and nothing of the change; its Försök igen starts another order", async (_, failure, said) => {
    order.start = (answer, number) => (number === 1 ? Promise.reject(failure() as Error) : Promise.resolve(answer));
    await showsRows();
    await asksForName();
    await choosesBankId();
    await userEvent.click(primary());
    await expect.element(choice.alert().getByText(said, { exact: true })).toBeVisible();
    const retry = page.getByRole("dialog").getByRole("button", { name: t("outside.retry"), exact: true });
    await userEvent.click(retry);
    await expect.element(choice.code()).toBeVisible();
    await expect.element(retry).not.toBeInTheDocument();
    // The button that had the focus has gone, and gives it to what stays.
    await expect.element(primary()).toHaveFocus();
    expect(new Set(order.starts.map(({ key }) => key)).size).toBe(2);
  });
});

describe("the time of an order", () => {
  it("a code that nobody has scanned gives way to a new order's with no word, for five minutes in all, and then the one text shows", async () => {
    const { updateMe } = await showsRows();
    await asksForName();
    await startsOrder();
    order.collect = (pending, number) => Promise.resolve(number === 1 ? { status: "failed", hintCode: "startFailed" } : pending);
    await clock.pass(SECOND);
    await expect.poll(() => order.starts.length).toBe(2);
    await clock.pass(0);
    await expect.element(choice.code()).toBeVisible();
    await expect.element(choice.alert()).not.toBeInTheDocument();
    expect(order.starts[1]?.body).toEqual(order.starts[0]?.body);
    expect(order.starts[1]?.key).not.toBe(order.starts[0]?.key);
    await clock.skip(DISPLAY_MS);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await expect.element(choice.code()).not.toBeInTheDocument();
    await expect.element(primary()).not.toHaveAttribute("aria-busy");
    await clock.pass(30 * SECOND);
    expect(order.starts).toHaveLength(2);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it.each<readonly [string, BankIdVerificationStatus]>([
    ["a scan in the last second brings the order back", { status: "pending", hintCode: "userSign", qrData: qrCode(1, 400) }],
    ["a signature in the last second goes on", { status: "complete" }],
  ])("%s: the text goes, gives its focus on, and the change is made", async (_, answer) => {
    const { updateMe } = await showsRows();
    const held = deferred<Profile>();
    updateMe.mockImplementationOnce(() => held.promise);
    await asksForName();
    await startsOrder();
    await clock.skip(DISPLAY_MS - SECOND);
    const late = deferred<BankIdVerificationStatus>();
    order.collect = () => late.promise;
    await clock.pass(2 * SECOND);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await expect.poll(() => document.activeElement?.firstElementChild).toBe(choice.alert().element());
    late.resolve(answer);
    await expect.element(choice.alert()).not.toBeInTheDocument();
    await expect.element(primary()).toHaveFocus();
    await expect.element(primary()).toHaveAttribute("aria-busy", "true");
    signs(order);
    await clock.pass(SECOND);
    expect(updateMe.mock.calls.map(([{ verification }]) => verification)).toEqual([{ bankIdOrderId: orderId(1) }]);
    held.resolve({ user: { ...SESSION.user, ...NEW_NAME, name: "Elina Sten Kilvant" }, twoStep: "new_device_90_days" });
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
  });

  it("a computer that sleeps past the end sends no change, though the order has been signed", async () => {
    const { updateMe } = await showsRows();
    await asksForName();
    await startsOrder();
    clock.sleepTo(Date.now() + 2 * DISPLAY_MS);
    order.collect = () => Promise.reject(notVerified("/orderId"));
    await clock.pass(5 * SECOND);
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("offline nothing asks, the code stays, and the primary says Kräver anslutning; the order goes on once the browser is online", async () => {
    await showsRows();
    await asksForName();
    await startsOrder();
    goOffline();
    await expect.element(primary()).toHaveAccessibleDescription("Kräver anslutning");
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual(["start 1"]);
    await expect.element(choice.code()).toBeVisible();
    goOnline();
    await clock.pass(SECOND);
    expect(order.calls.slice(0, 2)).toEqual(["start 1", "collect 1"]);
    await expect.element(primary()).not.toHaveAccessibleDescription();
  });
});

describe("the session under an order", () => {
  it("that ends shows the login page, with nothing of the order left", async () => {
    const { updateMe, getSession } = await showsRows();
    await asksForName();
    await startsOrder();
    getSession.mockImplementation(() => Promise.reject(SIGNED_OUT()));
    order.collect = () => Promise.reject(SIGNED_OUT());
    await clock.pass(SECOND);
    await expect.element(button("Logga in")).toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Du verifierar med BankID");
    await clock.pass(5 * SECOND);
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    expect(updateMe).not.toHaveBeenCalled();
  });

  it("that cannot be read hides the dialog, and the order goes on: what the person signs is made", async () => {
    const { updateMe, getSession } = await showsRows();
    await asksForName();
    await startsOrder();
    const reads = getSession.getMockImplementation();
    getSession.mockImplementation(() => Promise.reject(refusal(500, "internal-error", DETAIL)));
    anotherTabTells("company");
    await expect.element(page.getByRole("alert").filter({ hasText: t("app.session-failed") })).toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    signs(order);
    await clock.pass(SECOND);
    await expect.poll(() => updateMe.mock.calls.map(([{ verification }]) => verification)).toEqual([{ bankIdOrderId: orderId(1) }]);
    getSession.mockImplementation(() => reads?.() ?? Promise.reject(new Error("The made-up server gives a session.")));
    await userEvent.click(page.getByRole("button", { name: t("outside.retry"), exact: true }));
    await expect.poll(() => valueOf("Namn")).toBe("Elina Sten Kilvant");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("that a password sign-in has replaced, in another tab, leaves the password alone, and drops the order", async () => {
    const { updateMe, getSession, me } = await showsRows();
    await asksForName();
    await startsOrder();
    const answer = deferred<BankIdVerificationStatus>();
    order.collect = () => answer.promise;
    await clock.pass(SECOND);
    getSession.mockImplementation(() => Promise.resolve({ ...SESSION, user: me().user }));
    anotherTabTells("signed-in");
    await expect.element(password()).toBeVisible();
    await expect.element(choice.bankId()).not.toBeInTheDocument();
    await expect.element(choice.chosen()).not.toBeInTheDocument();
    await expect.element(primary()).not.toHaveAttribute("aria-busy");
    await expect.element(dialog()).toHaveAccessibleDescription("Ange ditt lösenord för att spara ändringen.");
    answer.resolve({ status: "complete" });
    await clock.pass(2 * SECOND);
    expect(updateMe).not.toHaveBeenCalled();
    await userEvent.click(password());
    await verify();
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
  });
});

describe("a change that alters under its order", () => {
  it("ends the order at once: nothing goes, the one text shows, and the primary starts one for the change as it is now", async () => {
    const { updateMe, me, becomes } = await showsRows();
    await asksForName();
    await startsOrder();
    const answer = deferred<BankIdVerificationStatus>();
    order.collect = () => answer.promise;
    await clock.pass(SECOND);
    // Another tab saves another last name, which this row's untouched field then shows.
    becomes({ ...me(), user: { ...me().user, lastName: "Sten Fjällsta", name: "Elin Sten Fjällsta" } });
    window.dispatchEvent(new Event("focus"));
    await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    await expect.element(choice.code()).not.toBeInTheDocument();
    answer.resolve({ status: "complete" });
    await clock.pass(5 * SECOND);
    expect(updateMe).not.toHaveBeenCalled();
    expect(order.calls).toEqual(["start 1", "collect 1"]);
    order.collect = () => Promise.resolve({ status: "complete" });
    await userEvent.click(primary());
    await expect.poll(() => order.starts.length).toBe(2);
    await clock.pass(SECOND);
    await expect.element(notice("Namnet är sparat.")).toBeVisible();
    expect(order.starts[1]?.body.change).toEqual({ firstName: "Elina", lastName: "Sten Fjällsta" });
    expect(updateMe.mock.calls.map(([body]) => body)).toEqual([{ firstName: "Elina", lastName: "Sten Fjällsta", verification: { bankIdOrderId: orderId(2) } }]);
  });
});

describe("the order's id and its codes (O1, O6)", () => {
  it.each<readonly [string, () => Promise<void>]>([
    ["the change is saved", async () => {
      signs(order);
      await clock.pass(SECOND);
      await expect.element(notice("Namnet är sparat.")).toBeVisible();
    }],
    ["Avbryt", () => userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Avbryt", exact: true }))],
    ["Använd lösenord i stället", async () => {
      await secondPressPassed();
      await userEvent.click(choice.password());
      await expect.element(password()).toHaveFocus();
    }],
    ["a page that the browser leaves", async () => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    }],
  ])("are nowhere but in what draws the code, and not there either after this: %s", async (_, ends) => {
    const caches = seeCaches();
    const said = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name));
    await showsRows(BANKID_SESSION, {}, {}, renderAppInHistory);
    await asksForName();
    await startsOrder();
    await clock.pass(3 * SECOND);
    const secrets = [orderId(1), ...[0, 1, 2, 3].map((collects) => qrCode(1, collects))];
    const places = async () => {
      for (const secret of secrets) {
        await expectNowhere(secret);
        await caches.expectNotCached(secret);
        expect(document.documentElement.outerHTML).not.toContain(secret);
        expect(location.href).not.toContain(encodeURIComponent(secret));
      }
    };
    await places();
    await ends();
    await expect.element(choice.code()).not.toBeInTheDocument();
    await clock.pass(SECOND);
    await places();
    // Nor in what React keeps of the page from before a change.
    for (const secret of secrets) {
      expect(heldByReact(secret), secret).toEqual([]);
    }
    expect(said.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });
});
