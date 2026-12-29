// SPDX-License-Identifier: AGPL-3.0-only

// Byt lösenord, the first card of Säkerhet (issue #148, S1 and its halves of
// V1, V4, O1, O3, O5, X3 and X4; docs/design/screens/profile.md, section 2).
// The card is a form with no dialog: "Nuvarande lösenord" is the proof of
// the change. A refusal shows on the field that it points at, and the page
// stays signed in. The two passwords live in the card alone, and go once the
// password is changed, when the card goes and when the browser leaves the
// page. The people and the passwords are made up.

import type { Operations, Session } from "@nortfox/client";
import type { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { takeClipboard } from "../../../test/clipboard.ts";
import { ANOTHER_IN_COMPANY, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { held } from "../../../test/held.ts";
import { heldByReact, inMemory } from "../../../test/in-memory.ts";
import { RING, inWindow, placeAt, placeLow } from "../../../test/in-window.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { PASSWORD, button, field, notice } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderAppInHistory } from "../../../test/render-app.tsx";
import { NEW_PASSWORD, card, comesBack, leavesProfile, securityServer, showSecurity } from "../../../test/security-cards.ts";
import { CallFailed } from "../../api/call.ts";
import { CHUNK_FLAG, forgetReload, pageLoad, reloading } from "../../app/chunk-reload.tsx";
import { englishFile } from "../../app/texts.tsx";
import { bringIntoView } from "../shared/in-view.ts";
import { forgetNotes } from "./notes.ts";

const { t } = ME_TEXTS.sv;

const CARD = "Byt lösenord";
const HINT = "Minst 12 tecken. Fler tecken ger säkrare lösenord.";
const DONE = "Lösenordet är bytt.";
const WRONG = "Lösenordet stämmer inte.";
const OLD_MISSING = "Ange ditt nuvarande lösenord.";
const NEW_MISSING = "Ange ett nytt lösenord.";
const LENGTH = "Ange ett lösenord på 12 till 1024 tecken.";
const UNSURE = "Det är inte säkert vilket lösenord som gäller. Behåll båda tills du har loggat in nästa gång.";
const NOT_CHANGED = "Lösenordet är inte ändrat.";
const DETAIL = "Made-up detail of the server.";

const oldField = () => field("Nuvarande lösenord");
const newField = () => field("Nytt lösenord");
const send = () => button(CARD);
const retry = () => card(CARD).getByRole("button", { name: t("outside.retry"), exact: true });
/** What a failure says at the top of the card. What is wrong with a field is an alert too. */
const said = () => card(CARD).getByRole("alert");
/** What the card's own status says, under its button. */
const status = (text: string) => card(CARD).getByRole("status").filter({ hasText: text });
const toAbout = async () => {
  await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
  await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toHaveFocus();
};
const toSecurity = async () => {
  await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
  await expect.element(card(CARD)).toBeVisible();
};
/** What every status of the page says. */
const allStatuses = () => page.getByRole("status").elements().map((one) => one.textContent).join("");
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
const atTop = () => [...card(CARD).element().querySelectorAll("form > [tabindex='-1']")];
const typed = () => [oldField(), newField()].map((one) => (one.element() as HTMLInputElement).value);
/** The "Visa lösenord" of each field. */
const toggles = () => card(CARD).getByRole("button", { name: "Visa lösenord", exact: true });
const leavePage = () => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
/** What the page and its fields hold. */
const onPage = () => [document.documentElement.outerHTML, ...[...document.querySelectorAll("input")].map(({ value }) => value)].join("\n");
const focus = (control: { readonly element: () => Element }) => {
  (control.element() as HTMLElement).focus();
};

/** Types the two passwords. */
async function type(old: string = PASSWORD, next: string = NEW_PASSWORD) {
  await userEvent.fill(oldField(), old);
  await userEvent.fill(newField(), next);
}

/** Fills a field as the browser does with a password that it has saved: the page hears an input event that no key made. */
function fills(at: { readonly element: () => Element }, password: string) {
  const input = at.element() as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, password);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const wrong = () => refusal(422, "verification-failed", DETAIL, { pointer: "/oldPassword" });
const invalid = (code: string) => refusal(400, "invalid-request", DETAIL, { errors: [{ code, detail: DETAIL, pointer: "/newPassword" }] });
/** The keys of a write's calls. */
const keysOf = ({ mock }: { readonly mock: { readonly calls: readonly Parameters<Operations["changePassword"]>[] } }) => mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  forgetNotes();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
  await setDefaultFontSize(16);
});

describe("the card", () => {
  it("both fields with their autocomplete and toggle, the new one's hint, the line about the other sessions and the button, with the person's address for a password manager", async () => {
    // getMe's person has another address than the session's, so the field is seen to read getMe.
    const { client } = securityServer(SESSION, { user: { ...SESSION.user, email: "elin.ek@example.com" } });
    await showSecurity(client());
    await expect.element(card(CARD).getByRole("heading", { level: 3, name: CARD, exact: true })).toBeVisible();
    const form = oldField().element().closest("form");
    expect([...(form?.querySelectorAll("input") ?? [])].map((one) => [one.type, one.autocomplete, one.hasAttribute("name"), one.readOnly, one.hidden, one.value])).toEqual([
      ["text", "username", false, true, true, "elin.ek@example.com"],
      ["password", "current-password", false, false, false, ""],
      ["password", "new-password", false, false, false, ""],
    ]);
    await expect.element(newField()).toHaveAccessibleDescription(HINT);
    await expect.element(card(CARD).getByText("Dina andra inloggningar avslutas när du byter lösenord.", { exact: true })).toBeVisible();
    await expect.element(send()).not.toHaveAttribute("aria-disabled");
    // No field repeats the new password, and no dialog asks for the old one.
    expect(card(CARD).getByRole("button").elements().map((one) => one.getAttribute("aria-label") ?? one.textContent)).toEqual(["Visa lösenord", "Visa lösenord", CARD]);
  });

  it("each toggle shows its own password", async () => {
    await showSecurity(securityServer().client());
    const [first, second] = [0, 1].map((index) => card(CARD).getByRole("button", { name: "Visa lösenord", exact: true }).nth(index));
    const types = () => [oldField(), newField()].map((one) => one.element().getAttribute("type"));
    await userEvent.click(first ?? send());
    expect(types()).toEqual(["text", "password"]);
    await userEvent.click(first ?? send());
    await userEvent.click(second ?? send());
    expect(types()).toEqual(["password", "text"]);
  });

  it("while either password shows, both fields say autocomplete off: a password manager that finds the hidden one alone takes it for the only password, and never hears of the new one", async () => {
    await showSecurity(securityServer().client());
    const says = () => [oldField(), newField()].map((one) => one.element().getAttribute("autocomplete"));
    const OWN = ["current-password", "new-password"];
    for (const index of [0, 1]) {
      expect(says()).toEqual(OWN);
      await userEvent.click(toggles().nth(index));
      expect(says()).toEqual(["off", "off"]);
      await userEvent.click(toggles().nth(1 - index));
      expect(says()).toEqual(["off", "off"]);
      await userEvent.click(toggles().nth(index));
      expect(says()).toEqual(["off", "off"]);
      await userEvent.click(toggles().nth(1 - index));
    }
    expect(says()).toEqual(OWN);
  });

  it("each field takes a paste (X4's half)", async () => {
    await showSecurity(securityServer().client());
    await userEvent.fill(oldField(), NEW_PASSWORD);
    await userEvent.click(card(CARD).getByRole("button", { name: "Visa lösenord", exact: true }).first());
    await userEvent.click(oldField());
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await takeClipboard();
    await userEvent.copy();
    await userEvent.click(newField());
    await userEvent.paste();
    await userEvent.fill(oldField(), "");
    await userEvent.click(oldField());
    await userEvent.paste();
    expect(typed()).toEqual([NEW_PASSWORD, NEW_PASSWORD]);
  });

  it("offline, Byt lösenord says Kräver anslutning, and Enter sends nothing and keeps what was typed", async () => {
    const { client, changePassword } = securityServer();
    await showSecurity(client());
    await type();
    goOffline();
    await expect.element(send()).toHaveAttribute("aria-disabled", "true");
    await expect.element(send()).toHaveAccessibleDescription("Kräver anslutning");
    await userEvent.click(newField());
    await userEvent.keyboard("{Enter}");
    expect(typed()).toEqual([PASSWORD, NEW_PASSWORD]);
    goOnline();
    await expect.element(send()).not.toHaveAttribute("aria-disabled");
    expect(changePassword).not.toHaveBeenCalled();
  });
});

describe("a new password", () => {
  it("goes with the current one as its proof, and then the success is announced, both fields are emptied, the focus is on Byt lösenord, and the page has read getMe again", async () => {
    const { client, changePassword, getMe } = securityServer();
    const app = await showSecurity(client());
    const reads = getMe.mock.calls.length;
    await type();
    await userEvent.click(send());
    await expect.element(notice(DONE)).toBeVisible();
    expect(changePassword.mock.calls.map(([body]) => body)).toEqual([{ oldPassword: PASSWORD, newPassword: NEW_PASSWORD }]);
    expect(typed()).toEqual(["", ""]);
    expect(onPage()).not.toContain(PASSWORD);
    expect(onPage()).not.toContain(NEW_PASSWORD);
    await expect.element(send()).toHaveFocus();
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    expect(atTop()).toEqual([]);
    // This browser stays signed in, on the same page.
    expect(app.location()).toBe("/me/security");
    await expect.element(newField()).toHaveAccessibleDescription(HINT);
  });

  it.each([
    ["Nuvarande lösenord", oldField],
    ["Nytt lösenord", newField],
  ])("Enter in %s sends the form, and the focus then goes to Byt lösenord", async (_, at) => {
    const { client, changePassword } = securityServer();
    await showSecurity(client());
    await type();
    focus(at());
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(send()).toHaveFocus();
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it.each([
    { width: 360, height: 640, how: "Enter" },
    { width: 320, height: 640, how: "a press" },
    { width: 1280, height: 520, how: "a press" },
    { width: 1280, height: 800, how: "Enter" },
  ])("is said in the card, under the button that has the focus, and both stand in the window: $width x $height, with $how", async ({ width, height, how }) => {
    await page.viewport(width, height);
    await showSecurity(securityServer().client());
    await type();
    placeLow(send().element());
    if (how === "Enter") {
      await userEvent.keyboard("{Enter}");
    } else {
      await userEvent.click(send());
    }
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(send()).toHaveFocus();
    await expect.poll(() => inWindow(send().element(), RING)).toBe(true);
    expect(inWindow(status(DONE).element())).toBe(true);
    // Once: the page's own notice says nothing beside it.
    expect(notice(DONE).elements()).toHaveLength(1);
  });

  it("a card that says nothing leaves the page where it is as its button, which the window shows, is brought there", async () => {
    await page.viewport(360, 400);
    await showSecurity(securityServer().client());
    const control = send().element();
    placeAt(control, 100);
    const at = window.scrollY;
    expect(at).toBeGreaterThan(0);
    bringIntoView(control);
    expect(window.scrollY).toBe(at);
  });

  it("leaves the page where it is for a person who has gone on to another card while it ran", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.keyboard("{Enter}");
    const other = button("Skapa en ny återställningskod").element() as HTMLElement;
    other.focus();
    window.scrollTo(0, 0);
    expect(inWindow(other)).toBe(false);
    out.answer().resolve(undefined);
    await expect.element(status(DONE)).toBeInTheDocument();
    await expect.element(send()).not.toHaveAttribute("aria-busy");
    expect(window.scrollY).toBe(0);
    expect(document.activeElement).toBe(other);
  });

  it.each([
    ["types in Nytt lösenord again", () => userEvent.fill(newField(), "a")],
    ["presses Byt lösenord again, later than the second half of a double press comes", () => {
      const now = performance.now();
      vi.spyOn(performance, "now").mockReturnValue(now + 701);
      return userEvent.keyboard("{Enter}");
    }],
  ])("is over once the person %s", async (_, goesOn) => {
    await showSecurity(securityServer().client());
    await type();
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(send()).toHaveFocus();
    await goesOn();
    await expect.element(status(DONE)).not.toBeInTheDocument();
  });

  it.each<readonly [string, () => Promise<void>, () => Promise<void>]>([
    ["a double press on Byt lösenord", () => userEvent.click(send()), () => userEvent.click(send())],
    ["Enter twice in Nytt lösenord", () => userEvent.keyboard("{Enter}"), () => userEvent.keyboard("{Enter}")],
  ])("stays, and no field says that it is empty, after %s whose second half comes once the password is changed", async (_, first, second) => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await first();
    await expect.element(send()).toHaveAttribute("aria-busy", "true");
    // The time stands still, so a slow computer does not make the second half a press of its own.
    vi.spyOn(performance, "now").mockReturnValue(performance.now());
    out.answer().resolve(undefined);
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(send()).toHaveFocus();
    await second();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(status(DONE)).toBeVisible();
    expect([oldField(), newField()].map((one) => one.element().getAttribute("aria-invalid"))).toEqual(["false", "false"]);
    await expect.element(send()).toHaveFocus();
    expect(out.keys).toHaveLength(1);
  });

  it("stays when the browser fills Nuvarande lösenord with the password that it has saved, and so it does after the second half of a double press", async () => {
    const { client, changePassword } = securityServer();
    await showSecurity(client());
    await type();
    vi.spyOn(performance, "now").mockReturnValue(performance.now());
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(send()).toHaveFocus();
    fills(oldField(), PASSWORD);
    await expect.poll(typed).toEqual([PASSWORD, ""]);
    await expect.element(status(DONE)).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(newField()).toHaveAttribute("aria-invalid", "false");
    await expect.element(send()).toHaveFocus();
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the password is changed", async () => {
      await userEvent.keyboard("{Enter}");
      await expect.element(status(DONE)).toBeVisible();
    }],
    ["the browser has left the page", leavePage],
  ] as const)("the two fields are the same ones once %s: to the browser two new ones are another form, which it fills with the password that no longer counts", async (_, goes) => {
    await showSecurity(securityServer().client());
    await type();
    const before = [oldField(), newField()].map((one) => one.element());
    await goes();
    expect(typed()).toEqual(["", ""]);
    expect([oldField(), newField()].map((one) => one.element())).toEqual(before);
    expect(before.map((one) => one.isConnected)).toEqual([true, true]);
  });

  it("a press right after it that finds a new password typed is one of its own", async () => {
    const { client, changePassword } = securityServer();
    vi.spyOn(performance, "now").mockReturnValue(performance.now());
    await showSecurity(client());
    await type();
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    await userEvent.fill(newField(), NEW_PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(oldField()).toHaveAccessibleDescription(OLD_MISSING);
    await expect.element(oldField()).toHaveFocus();
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it("neither password can be edited while it runs, and Byt lösenord is busy", async () => {
    const { client } = securityServer();
    const answer = deferred<undefined>();
    await showSecurity(client({ changePassword: () => answer.promise }));
    await type();
    await userEvent.click(send());
    await expect.element(send()).toHaveAttribute("aria-busy", "true");
    for (const one of [oldField(), newField()]) {
      await expect.element(one).toHaveAttribute("readonly");
    }
    answer.reject(wrong());
    await expect.element(oldField()).toHaveAccessibleDescription(WRONG);
    for (const one of [oldField(), newField()]) {
      await expect.element(one).not.toHaveAttribute("readonly");
    }
  });

  it.each<readonly [string, string, string, () => ReturnType<typeof field>, readonly (string | null)[]]>([
    ["Nuvarande lösenord", "", NEW_PASSWORD, oldField, [OLD_MISSING, HINT]],
    ["Nytt lösenord", PASSWORD, "", newField, [null, NEW_MISSING]],
    ["both, with the focus on the first", "", "", oldField, [OLD_MISSING, NEW_MISSING]],
  ])("an empty field shows its text on the field and calls nothing: %s", async (_, old, next, at, texts) => {
    const { client, changePassword } = securityServer();
    await showSecurity(client());
    await type(old, next);
    await userEvent.click(send());
    await expect.element(at()).toHaveFocus();
    const below = [oldField(), newField()].map((one) => document.getElementById(one.element().getAttribute("aria-describedby") ?? "")?.textContent ?? null);
    expect(below).toEqual(texts);
    expect([oldField(), newField()].map((one) => one.element().getAttribute("aria-invalid"))).toEqual([String(old === ""), String(next === "")]);
    expect(changePassword).not.toHaveBeenCalled();
    await type();
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(oldField()).toHaveAttribute("aria-invalid", "false");
  });

  it.each([
    ["too-short", LENGTH],
    ["too-long", LENGTH],
    ["invalid-value", "Lösenordet har tecken som inte går att använda. Ange ett annat."],
  ])("a refusal at /newPassword shows on Nytt lösenord, which takes the focus: %s", async (code, text) => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(invalid(code));
    await showSecurity(client());
    await type(PASSWORD, "kort");
    await userEvent.click(send());
    await expect.element(newField()).toHaveAccessibleDescription(text);
    await expect.element(newField()).toHaveFocus();
    await expect.element(newField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(oldField()).toHaveAttribute("aria-invalid", "false");
    expect(typed()).toEqual([PASSWORD, "kort"]);
    expect(atTop()).toEqual([]);
    // A new password is another change: what was wrong with the one before goes with it.
    await userEvent.fill(newField(), NEW_PASSWORD);
    await expect.element(newField()).toHaveAccessibleDescription(HINT);
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    const [first, second] = keysOf(changePassword);
    expect(second).not.toBe(first);
  });

  it("verification-failed at /oldPassword shows on Nuvarande lösenord, which takes the focus, and the right password then sends the same change with its key (V1's half)", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(wrong());
    await showSecurity(client());
    await type("another-made-up-password");
    await userEvent.click(send());
    await expect.element(oldField()).toHaveAccessibleDescription(WRONG);
    await expect.element(oldField()).toHaveFocus();
    await expect.element(newField()).toHaveAttribute("aria-invalid", "false");
    expect(atTop()).toEqual([]);
    expect(notice(DONE).elements()).toEqual([]);
    await userEvent.fill(oldField(), PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    expect(changePassword.mock.calls.map(([body]) => body)).toEqual([
      { oldPassword: "another-made-up-password", newPassword: NEW_PASSWORD },
      { oldPassword: PASSWORD, newPassword: NEW_PASSWORD },
    ]);
    const [first, second] = keysOf(changePassword);
    expect(second).toBe(first);
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ])("a %i shows its text at the top of the card in the warning look, with the focus on it and no countdown", async (status, code, text) => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(refusal(status, code, "Made-up detail: wait the 37 seconds that Retry-After gives."));
    await showSecurity(client());
    await type();
    await userEvent.click(send());
    await expect.element(said()).toHaveTextContent(text);
    await expect.element(said()).toHaveAttribute("data-look", "warning");
    expect(said().element().parentElement).toBe(document.activeElement);
    expect(said().element().compareDocumentPosition(oldField().element()) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    await expect.element(send()).not.toHaveAttribute("aria-disabled");
  });
});

describe("a try that got no answer", () => {
  it("says that either password may be the one that counts, and Försök igen sends the same change with its key", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    const bodies: object[] = [];
    await showSecurity(
      client({
        changePassword: (body, options) => {
          bodies.push(body);
          return out.call(options);
        },
      }),
    );
    await type();
    await userEvent.click(send());
    out.answer().reject(refusal(500, "internal-error", DETAIL));
    await expect.element(said().getByText(`Servern svarade inte som väntat. ${UNSURE}`, { exact: true })).toBeVisible();
    // The look says it, and the card's status does not say it once more.
    expect(status(UNSURE).elements()).toEqual([]);
    expect(card(CARD).element().textContent).not.toContain("inte ändrat");
    // The current password typed anew is no new change: the server may have made this one, and then tells so.
    await userEvent.fill(oldField(), "another-made-up-password");
    await expect.element(retry()).toBeVisible();
    await userEvent.click(retry());
    await expect.element(retry()).toHaveAttribute("aria-busy", "true");
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    expect(bodies).toEqual([
      { oldPassword: PASSWORD, newPassword: NEW_PASSWORD },
      { oldPassword: "another-made-up-password", newPassword: NEW_PASSWORD },
    ]);
    expect(out.keys[1]).toBe(out.keys[0]);
    expect(atTop()).toEqual([]);
  });

  it("that came within no 30 seconds says so in the look alone, and while the same change runs again the card says nothing of what may be", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    out.answer().reject(new CallFailed({ kind: "timeout" }));
    await expect.element(said().getByText(`Servern svarade inte inom 30 sekunder. ${UNSURE}`, { exact: true })).toBeVisible();
    expect(status(UNSURE).elements()).toEqual([]);
    // With the card's button and not "Försök igen", so the look goes as it runs.
    await userEvent.click(send());
    await expect.element(retry()).not.toBeInTheDocument();
    await expect.element(send()).toHaveAttribute("aria-busy", "true");
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    out.answer().resolve(undefined);
    await expect.element(status(DONE)).toBeVisible();
    expect(new Set(out.keys).size).toBe(1);
  });

  it("another new password after it is another change: the look goes, and it takes a new key, or the server would answer for the first one; the card says still that either may count, until an answer tells", async () => {
    const { client, changePassword } = securityServer();
    // The server made the first change, so the current password that the person gives with the next one is wrong.
    changePassword.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL)).mockRejectedValueOnce(wrong());
    await showSecurity(client());
    await type();
    await userEvent.click(send());
    await expect.element(retry()).toBeVisible();
    await userEvent.fill(newField(), "another-made-up-new-password");
    await expect.element(retry()).not.toBeInTheDocument();
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(status(UNSURE)).toHaveAttribute("aria-live", "polite");
    await expect.element(newField()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(oldField()).toHaveAccessibleDescription(WRONG);
    await expect.element(status(UNSURE)).toBeVisible();
    await userEvent.fill(oldField(), NEW_PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    const [first, second, third] = keysOf(changePassword);
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });

  it("the same change that is then refused was not made: the card does not say any more that either password may count, nor does the next section", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(wrong());
    await showSecurity(client());
    await type("another-made-up-password");
    await userEvent.click(send());
    await userEvent.click(retry());
    await expect.element(oldField()).toHaveAccessibleDescription(WRONG);
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    await toAbout();
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
  });

  it.each<readonly [string, "before" | "after"]>([
    ["after it", "before"],
    ["while it runs", "after"],
  ])("a person who goes to another section %s is told there that either password may count", async (_, order) => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    const fails = () => {
      out.answer().reject(dropped());
    };
    if (order === "before") {
      fails();
      await expect.element(retry()).toBeVisible();
      await toAbout();
    } else {
      await toAbout();
      expect(notice(UNSURE).elements()).toEqual([]);
      fails();
    }
    await expect.element(notice(UNSURE)).toBeVisible();
    expect(onPage()).not.toContain(NEW_PASSWORD);
  });

  it.each([
    { width: 320, height: 568, font: 32, how: "a press" },
    { width: 360, height: 640, font: 32, how: "a press" },
    { width: 320, height: 568, font: 32, how: "Enter on the button" },
    { width: 768, height: 900, font: 32, how: "a press" },
    { width: 1280, height: 800, font: 32, how: "a press" },
    { width: 360, height: 640, font: 16, how: "a press" },
  ])("shows from its start, also where it is higher than the window: $width x $height, a font of $font px, with $how", async ({ width, height, font, how }) => {
    await page.viewport(width, height);
    await setDefaultFontSize(font);
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await showSecurity(client());
    await type();
    placeLow(send().element());
    if (how === "a press") {
      await userEvent.click(send());
    } else {
      focus(send());
      await userEvent.keyboard("{Enter}");
    }
    await expect.element(retry()).toBeInTheDocument();
    const look = atTop()[0] ?? document.body;
    await expect.poll(() => document.activeElement).toBe(look);
    const { top, height: high } = look.getBoundingClientRect();
    // On a phone with a large font it is higher than the window: else the test shows nothing.
    expect(high > height).toBe(font === 32 && width < 768);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(height / 4 + (high > height ? 0 : height));
    if (high <= height) {
      expect(inWindow(look)).toBe(true);
    }
  });

  it.each([
    { width: 768, font: 32 },
    { width: 959, font: 32 },
    { width: 960, font: 32 },
    { width: 1280, font: 32 },
    { width: 768, font: 24 },
    { width: 768, font: 16 },
  ])("has lines of some words in a window that is no phone's: $width px, with a font of $font px", async ({ width, font }) => {
    await page.viewport(width, 900);
    await setDefaultFontSize(font);
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await showSecurity(client());
    await type();
    await userEvent.click(send());
    await expect.element(retry()).toBeInTheDocument();
    // About twelve letters at least: the longest word of the text has nine.
    expect(said().getByText(t("outside.server-failed-then", { what: UNSURE }), { exact: true }).element().getBoundingClientRect().width).toBeGreaterThan(6 * font);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it("Försök igen with an emptied field sends nothing, and says so on the field alone", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await showSecurity(client());
    await type();
    await userEvent.click(send());
    await expect.element(retry()).toBeVisible();
    await userEvent.fill(oldField(), "");
    await userEvent.click(retry());
    await expect.element(oldField()).toHaveAccessibleDescription(OLD_MISSING);
    await expect.element(oldField()).toHaveFocus();
    await expect.element(retry()).not.toBeInTheDocument();
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it("while the server works on an earlier try, a status says so, and the change goes again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { client, changePassword } = securityServer();
      changePassword.mockRejectedValueOnce(refusal(409, "idempotency-key-in-use", DETAIL));
      await showSecurity(client());
      await type();
      await userEvent.click(send());
      const waits = status("Ändringen pågår redan. Vänta en stund.");
      await expect.element(waits).toBeVisible();
      await expect.element(waits).toHaveAttribute("aria-live", "polite");
      // It waits for the answer, so nothing is said of what may be.
      expect(card(CARD).element().textContent).not.toContain(UNSURE);
      await vi.advanceTimersByTimeAsync(1000);
      expect(changePassword).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
    await expect.element(notice(DONE)).toBeVisible();
    expect(status("Ändringen pågår redan").elements()).toEqual([]);
  });
});

describe("a person who has gone on while it runs", () => {
  it("keeps the focus where they are, once the password is changed and when it is refused", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_, options) => out.call(options) }));
    await type("another-made-up-password");
    await userEvent.click(send());
    focus(button(t("me.page.logout")));
    out.answer().reject(wrong());
    await expect.element(oldField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(button(t("me.page.logout"))).toHaveFocus();
    await userEvent.fill(newField(), "kort");
    await userEvent.click(send());
    focus(button(t("me.page.logout")));
    out.answer().reject(invalid("too-short"));
    await expect.element(newField()).toHaveAttribute("aria-invalid", "true");
    await expect.element(button(t("me.page.logout"))).toHaveFocus();
    await type();
    await userEvent.click(send());
    focus(button(t("me.page.logout")));
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    expect(typed()).toEqual(["", ""]);
    await expect.element(button(t("me.page.logout"))).toHaveFocus();
  });

  it.each([
    ["the current password is wrong", wrong],
    ["too many tries have been made", () => refusal(429, "too-many-attempts", DETAIL)],
    ["the server is busy", () => refusal(503, "server-busy", DETAIL)],
  ])("is told in another section, once, that the password is not changed, as %s", async (_, refused) => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(1);
    await toAbout();
    expect(notice(NOT_CHANGED).elements()).toEqual([]);
    out.answer().reject(refused());
    await expect.element(notice(NOT_CHANGED)).toBeVisible();
    expect(notice(NOT_CHANGED).elements()).toHaveLength(1);
    expect(onPage()).not.toContain(DETAIL);
  });

  it("is told in another section that either password may count, and not that it is not changed, when a try after one with no answer meets too many tries", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(1);
    out.answer().reject(dropped());
    await userEvent.click(retry());
    await expect.poll(() => out.keys).toHaveLength(2);
    await toAbout();
    await expect.element(notice(UNSURE)).toBeVisible();
    out.answer().reject(refusal(429, "too-many-attempts", DETAIL));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(notice(UNSURE)).toBeVisible();
    expect(notice(NOT_CHANGED).elements()).toEqual([]);
  });

  it("is told the same in another section when a second new password is refused after a first that got no answer", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(1);
    out.answer().reject(dropped());
    await expect.element(retry()).toBeVisible();
    await userEvent.fill(newField(), "another-new-made-up-password");
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(2);
    await toAbout();
    await expect.element(notice(UNSURE)).toBeVisible();
    out.answer().reject(wrong());
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(notice(UNSURE)).toBeVisible();
    expect(notice(NOT_CHANGED).elements()).toEqual([]);
  });

  it("is told of it in another section too, and getMe is read again there", async () => {
    const { client, getMe } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await page.getByRole("link", { name: "Personuppgifter", exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toHaveFocus();
    expect(onPage()).not.toContain(PASSWORD);
    expect(onPage()).not.toContain(NEW_PASSWORD);
    // The section has read it, as each one does when it opens.
    await expect.poll(() => document.querySelector("[aria-busy=true], [data-slot=refreshing]")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reads = getMe.mock.calls.length;
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(reads);
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toHaveFocus();
  });
});

describe("a person who has left Hantera NortFox ID while it runs", () => {
  async function leaves() {
    const out = held<undefined>();
    const app = await showSecurity(securityServer().client({ ...BESIDE_THE_PROFILE, changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(1);
    await leavesProfile();
    return { ...app, out };
  }

  it.each([
    ["the current password is wrong", wrong],
    ["too many tries have been made", () => refusal(429, "too-many-attempts", DETAIL)],
    ["the server is busy", () => refusal(503, "server-busy", DETAIL)],
  ])("reads in the card that the password is not changed, once they are back, until they go to another section, as %s", async (_, refused) => {
    const { out } = await leaves();
    out.answer().reject(refused());
    await aWhile();
    expect(document.body.textContent).not.toContain(NOT_CHANGED);
    await comesBack();
    await expect.element(status(NOT_CHANGED)).toBeVisible();
    expect(allStatuses()).toBe(NOT_CHANGED);
    expect(onPage()).not.toContain(DETAIL);
    await toAbout();
    await toSecurity();
    expect(allStatuses()).toBe("");
  });

  it("reads it until a new password is typed, whatever comes in Nuvarande lösenord", async () => {
    const { out } = await leaves();
    out.answer().reject(wrong());
    await comesBack();
    await userEvent.fill(oldField(), PASSWORD);
    await expect.element(status(NOT_CHANGED)).toBeVisible();
    await userEvent.fill(newField(), NEW_PASSWORD);
    await expect.poll(allStatuses).toBe("");
  });

  it("reads it in the card also when they are back before the answer comes", async () => {
    const { out } = await leaves();
    await comesBack();
    expect(allStatuses()).toBe("");
    out.answer().reject(wrong());
    await expect.element(status(NOT_CHANGED)).toBeVisible();
    expect(allStatuses()).toBe(NOT_CHANGED);
  });

  it("reads that the password is changed when it is", async () => {
    const { out } = await leaves();
    out.answer().resolve(undefined);
    await comesBack();
    await expect.element(status(DONE)).toBeVisible();
    expect(allStatuses()).toBe(DONE);
  });

  it("and has then signed in again, or is another person, reads nothing of it", async () => {
    const { out, shown } = await leaves();
    out.answer().reject(wrong());
    await aWhile();
    await shown.unmount();
    for (const session of [ANOTHER_IN_COMPANY, SESSION]) {
      const again = await showSecurity(securityServer(session).client());
      await aWhile();
      expect(allStatuses(), session.user.name).toBe("");
      await again.shown.unmount();
    }
  });
});

describe("a person who is back on Säkerhet after a try that got no answer", () => {
  /** A change gets no answer, and the person goes to another section and back. */
  async function losesAnswer(client: Operations, fails: () => void = () => undefined) {
    const app = await showSecurity(client);
    await type();
    await userEvent.click(send());
    fails();
    await expect.element(retry()).toBeVisible();
    await toAbout();
    await expect.element(notice(UNSURE)).toBeVisible();
    await toSecurity();
    return app;
  }

  it("reads in the card still that either password may count, until a change is answered as made", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(wrong());
    await losesAnswer(client());
    await expect.element(status(UNSURE)).toBeVisible();
    expect(allStatuses()).toBe(UNSURE);
    // A refusal of another change tells nothing of the first one.
    await type(PASSWORD, "another-made-up-new-password");
    await userEvent.click(send());
    await expect.element(oldField()).toHaveAccessibleDescription(WRONG);
    await expect.element(status(UNSURE)).toBeVisible();
    await userEvent.fill(oldField(), NEW_PASSWORD);
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    expect(allStatuses()).toBe(DONE);
    await toAbout();
    expect(allStatuses()).toBe("");
    await toSecurity();
    expect(allStatuses()).toBe("");
  });

  it("and who has gone on again when a second change is refused is told there that it is uncertain, and not that the password is not changed", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await losesAnswer(client({ changePassword: (_body, options) => out.call(options) }), () => {
      out.answer().reject(dropped());
    });
    await type(PASSWORD, "another-made-up-new-password");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => out.keys).toHaveLength(2);
    await toAbout();
    expect(allStatuses()).toBe("");
    out.answer().reject(wrong());
    await expect.element(notice(UNSURE)).toBeVisible();
    expect(allStatuses()).toBe(UNSURE);
    expect(notice(NOT_CHANGED).elements()).toEqual([]);
    await toSecurity();
    await expect.element(status(UNSURE)).toBeVisible();
  });

  it("reads it no more once the same change is refused, which tells that the first try made nothing", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(1);
    out.answer().reject(dropped());
    await userEvent.click(retry());
    await expect.poll(() => out.keys).toHaveLength(2);
    expect(new Set(out.keys).size).toBe(1);
    await toAbout();
    await expect.element(notice(UNSURE)).toBeVisible();
    await toSecurity();
    await expect.element(status(UNSURE)).toBeVisible();
    out.answer().reject(wrong());
    await expect.element(notice(NOT_CHANGED)).toBeVisible();
    expect(allStatuses()).toBe(NOT_CHANGED);
  });

  it("reads it still when a second change got no answer either, and that same one is refused: the first may be made", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await losesAnswer(client({ changePassword: (_body, options) => out.call(options) }), () => {
      out.answer().reject(dropped());
    });
    await type(PASSWORD, "another-made-up-new-password");
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(2);
    out.answer().reject(dropped());
    await userEvent.click(retry());
    await expect.poll(() => out.keys).toHaveLength(3);
    expect(out.keys[2]).toBe(out.keys[1]);
    await toAbout();
    out.answer().reject(wrong());
    await aWhile();
    expect(allStatuses()).toBe(UNSURE);
    await toSecurity();
    await expect.element(status(UNSURE)).toBeVisible();
  });

  it("is told in the card, and not in the page's notice too, when they are back before the try is lost", async () => {
    const { client } = securityServer();
    const out = held<undefined>();
    await showSecurity(client({ changePassword: (_body, options) => out.call(options) }));
    await type();
    await userEvent.click(send());
    await expect.poll(() => out.keys).toHaveLength(1);
    await toAbout();
    await toSecurity();
    expect(allStatuses()).toBe("");
    out.answer().reject(dropped());
    await expect.element(status(UNSURE)).toBeVisible();
    await aWhile();
    expect(allStatuses()).toBe(UNSURE);
  });

  it("and who then signs in again with the password has found out which one counts, and one who signs in in another way has not; another person hears nothing", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(dropped());
    const first = await losesAnswer(client());
    await first.shown.unmount();
    const another = await showSecurity(securityServer(ANOTHER_IN_COMPANY).client());
    expect(allStatuses()).toBe("");
    await another.shown.unmount();
    for (const [method, says] of [["bankid", UNSURE], ["oidc", UNSURE], ["password-email", ""], ["password-personnummer", ""]] as const) {
      const { shown } = await showSecurity(securityServer({ ...SESSION, method }).client());
      await aWhile();
      expect(allStatuses(), method).toBe(says);
      await shown.unmount();
    }
  });
});

describe("what the card holds", () => {
  it("goes when the browser leaves the page, and may keep it for Back, with what it said of it", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(wrong());
    await showSecurity(client());
    await type("another-made-up-password");
    await userEvent.click(send());
    await expect.element(oldField()).toHaveAccessibleDescription(WRONG);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    // In the event itself: the browser keeps the page as it then stands.
    expect(onPage()).not.toContain("another-made-up-password");
    expect(onPage()).not.toContain(NEW_PASSWORD);
    expect(oldField().element().getAttribute("aria-invalid")).toBe("false");
    // An empty field that said so says it no more either.
    await userEvent.click(send());
    await expect.element(newField()).toHaveAccessibleDescription(NEW_MISSING);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    expect([oldField(), newField()].map((one) => one.element().getAttribute("aria-invalid"))).toEqual(["false", "false"]);
  });

  it("goes from the tab's memory too as the browser leaves the page, which nothing draws again while the browser keeps it, and once the password is changed", async () => {
    await showSecurity(securityServer().client());
    await type();
    expect([PASSWORD, NEW_PASSWORD].map((one) => heldByReact(one).length > 0)).toEqual([true, true]);
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    expect([PASSWORD, NEW_PASSWORD].map(heldByReact)).toEqual([[], []]);
    await type();
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    await expect.poll(() => [PASSWORD, NEW_PASSWORD].map(heldByReact)).toEqual([[], []]);
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["the person has logged out", async () => {
      await userEvent.click(button(t("me.page.logout")));
      await expect.element(button(t("login.submit"))).toBeVisible();
    }],
    ["the section has changed", toAbout],
  ])("is not in the tab's memory when the answer comes once %s", async (_, leaves) => {
    const { client } = securityServer();
    const out = held<undefined>();
    let sent: WeakRef<object> | undefined;
    await showSecurity(
      client({
        changePassword: (body, options) => {
          sent = new WeakRef(body);
          return out.call(options);
        },
        logout: () => Promise.resolve(),
      }),
    );
    await type();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => out.keys).toHaveLength(1);
    await leaves();
    // Until the page that shows then has drawn all that it draws: another drawing of it would take what React keeps too.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    out.answer().resolve(undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent && (await inMemory(sent))).toBe(false);
  });

  const ENDS = [
    ["the password is changed", async () => {
      await userEvent.keyboard("{Enter}");
      await expect.element(status(DONE)).toBeVisible();
      await expect.element(send()).toHaveFocus();
    }],
    ["the browser has left the page, which it may show again", leavePage],
  ] as const satisfies readonly (readonly [string, () => Promise<void> | boolean])[];

  it.each(ENDS)("does not come back with the browser's undo and redo once %s", async (_, goes) => {
    const [undo, redo, redoToo] = ["{Control>}z{/Control}", "{Control>}y{/Control}", "{Control>}{Shift>}z{/Shift}{/Control}"];
    await showSecurity(securityServer().client());
    for (const [at, password] of [[oldField(), PASSWORD], [newField(), NEW_PASSWORD]] as const) {
      await userEvent.click(at);
      await userEvent.keyboard(password);
    }
    // The keys do what they say while the passwords are there.
    await userEvent.keyboard(undo);
    expect(typed()).not.toEqual([PASSWORD, NEW_PASSWORD]);
    await userEvent.keyboard(redo);
    expect(typed()).toEqual([PASSWORD, NEW_PASSWORD]);
    await goes();
    // Also with the focus where it is, before a field is pressed.
    for (const at of [undefined, newField(), oldField()]) {
      if (at !== undefined) {
        await userEvent.click(at);
      }
      for (const keys of [undo, redo, undo, undo, undo, redoToo, redoToo, redo]) {
        await userEvent.keyboard(keys);
        expect(typed(), keys).toEqual(["", ""]);
      }
    }
  });

  it.each(ENDS)("leaves each field hiding what is typed next, though Visa lösenord was on, once %s", async (_, goes) => {
    await showSecurity(securityServer().client());
    await type();
    for (const toggle of toggles().all()) {
      await userEvent.click(toggle);
    }
    await userEvent.click(newField());
    await goes();
    expect([oldField(), newField()].map((one) => one.element().getAttribute("type"))).toEqual(["password", "password"]);
    expect(toggles().elements().map((one) => one.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
  });

  it.each([
    ["Nuvarande lösenord", oldField],
    ["Nytt lösenord", newField],
    ["the Visa lösenord of the first", () => toggles().nth(0)],
    ["the Visa lösenord of the second", () => toggles().nth(1)],
  ])("leaves the focus on %s as the browser leaves the page, and the page where it is, for a person who comes back to it", async (_, at) => {
    await page.viewport(360, 400);
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await showSecurity(client());
    await type();
    // With "Försök igen" on the card too, which goes.
    await userEvent.click(send());
    await expect.element(retry()).toBeVisible();
    focus(at());
    window.scrollTo(0, 0);
    expect(inWindow(at().element())).toBe(false);
    leavePage();
    expect(document.activeElement).toBe(at().element());
    expect(window.scrollY).toBe(0);
    expect(typed()).toEqual(["", ""]);
    // That was for then: a change that is saved after it gives the focus to its button, as ever.
    await type();
    await userEvent.keyboard("{Enter}");
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(send()).toHaveFocus();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect.element(send()).toHaveFocus();
  });

  it("goes with the section, and does not come back with it", async () => {
    await showSecurity(securityServer().client());
    await type();
    await toAbout();
    expect(onPage()).not.toContain(PASSWORD);
    expect(onPage()).not.toContain(NEW_PASSWORD);
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    await expect.element(card(CARD)).toBeVisible();
    expect(typed()).toEqual(["", ""]);
  });

  it("stands in no storage, in no history and in no attribute, while it is typed and once the password is changed (plan 2.17)", async () => {
    await renderAppInHistory(securityServer().client(), "/me/security");
    await expect.element(card(CARD)).toBeVisible();
    await type();
    for (const password of [PASSWORD, NEW_PASSWORD]) {
      await expectNowhere(password);
      expect(document.documentElement.outerHTML).not.toContain(password);
    }
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    for (const password of [PASSWORD, NEW_PASSWORD]) {
      await expectNowhere(password);
      expect(location.href).not.toContain(password);
    }
  });

  it("stays when another tab chooses a company, with the focus, and the change is then made", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const { client, changePassword, getMe } = securityServer();
    await showSecurity(client({ getSession: () => Promise.resolve(session) }));
    await type();
    const reads = getMe.mock.calls.length;
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.element(page.getByRole("link", { name: "Tillbaka till Testbolaget My AB", exact: true })).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(reads);
    await expect.element(newField()).toHaveFocus();
    expect(typed()).toEqual([PASSWORD, NEW_PASSWORD]);
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    expect(changePassword).toHaveBeenCalledTimes(1);
  });

  it("goes with the session: a 401, as after a new password in another browser, shows the login page and keeps nothing", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockRejectedValueOnce(SIGNED_OUT());
    await showSecurity(client());
    await type();
    await userEvent.click(send());
    await expect.element(button(t("login.submit"))).toBeVisible();
    expect(onPage()).not.toContain(PASSWORD);
    expect(onPage()).not.toContain(NEW_PASSWORD);
  });

  it("a call that the network drops as the browser goes offline has no look but the offline bar's: the card's status says that either password may count, also once the browser is online again, and what was typed stays for the next try", async () => {
    const { client, changePassword } = securityServer();
    changePassword.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    });
    await showSecurity(client());
    await type();
    await userEvent.click(send());
    await expect.element(send()).toHaveAccessibleDescription("Kräver anslutning");
    expect(atTop()).toEqual([]);
    await expect.element(status(UNSURE)).toBeVisible();
    expect(typed()).toEqual([PASSWORD, NEW_PASSWORD]);
    goOnline();
    await expect.element(send()).not.toHaveAttribute("aria-disabled");
    await expect.element(status(UNSURE)).toBeVisible();
    await userEvent.click(send());
    await expect.element(notice(DONE)).toBeVisible();
    expect(status(UNSURE).elements()).toEqual([]);
    const [first, second] = keysOf(changePassword);
    expect(second).toBe(first);
  });
});

describe("a file of the app that fails while the card holds a password", () => {
  const load = englishFile.load;
  /** The English file fails, as Vite tells it (personal/held-reload.browser.test.tsx). */
  const failing = vi.fn(() => {
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    const nothing: unknown = undefined;
    return Promise.resolve(nothing as { readonly en: typeof en });
  });

  beforeEach(() => {
    sessionStorage.removeItem(CHUNK_FLAG);
    pageLoad.startedAt = Date.now();
    pageLoad.failed = false;
    englishFile.load = failing;
  });

  afterEach(() => {
    forgetReload();
    sessionStorage.removeItem(CHUNK_FLAG);
    failing.mockClear();
    englishFile.load = load;
  });

  it.each([
    ["Nuvarande lösenord", oldField, PASSWORD],
    ["Nytt lösenord", newField, NEW_PASSWORD],
  ])("reloads the page only once the field is empty: %s", async (_, at, password) => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const server = securityServer();
    await showSecurity(server.client());
    await userEvent.fill(at(), password);
    server.becomes({ ...server.me(), user: { ...server.me().user, language: "en" } });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => failing.mock.calls.length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reload).not.toHaveBeenCalled();
    await userEvent.fill(at(), "");
    await expect.poll(() => reload.mock.calls.length).toBe(1);
  });
});
