// SPDX-License-Identifier: AGPL-3.0-only

// Personnummer, the row of Personuppgifter whose value is added once and
// never changed (issue #148, U7, U8 and their half of V1; docs/design/
// screens/profile.md, section 1). "Lägg till personnummer" shows only while
// none is set and the install offers BankID. Its one dialog takes the number
// and the password. The number has twelve digits, with or without the
// hyphen, and nothing that a browser or a password manager keeps it by.
// Once added it shows as its date and four dots, locked, with the focus on
// it. personal-page.browser.test.tsx holds how a number that is set shows.
// The people are made up, with the test values of
// scripts/fixtures/test-values.txt.

import type { LoginMethods, Me, Operations, Profile, Session } from "@nortfox/client";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { takeClipboard } from "../../../test/clipboard.ts";
import { NO_METHODS, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, deferred, meIn, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { PASSWORD, button, cancel, notice, password, personServer, profileOf, row, valueOf } from "../../../test/personal-rows.ts";
import { ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderApp, renderAppInHistory } from "../../../test/render-app.tsx";

const { t } = ME_TEXTS.sv;

const PIN = "19900101-2385";
const OTHER_PIN = "20000101-2384";
const ADD = "Lägg till personnummer";
const RECOMMENDED = "Vi rekommenderar att du fyller i ett personnummer. Detta gör det möjligt att logga in via e-legitimation.";
const MISSING = "Inte tillagt";
/** A number that is set, with what stands for a screen reader in the place of its last four digits; and what the row says of it. */
const VALUE = "19900101•••• De fyra sista siffrorna visas inte.";
const LOCKED = `${VALUE}Du kan inte ändra ditt personnummer.`;
const NEXT_TIME = "Nästa gång du loggar in med BankID ber vi om ditt lösenord en gång.";
const ADDED = "Personnumret är tillagt.";
/** What the field says when it does not hold twelve digits. */
const MALFORMED = "Ange personnumret med tolv siffror, ÅÅÅÅMMDD-NNNN.";

const BANKID: LoginMethods = { ...NO_METHODS, bankId: true };
const withBankId: Partial<Operations> = { getLoginMethods: () => Promise.resolve(BANKID) };

const dialog = () => page.getByRole("dialog", { name: ADD, exact: true });
const pin = () => dialog().getByLabelText("Personnummer", { exact: true });
const typed = (one: ReturnType<typeof pin>) => (one.element() as HTMLInputElement).value;
const send = () => dialog().getByRole("button", { name: "Lägg till", exact: true });
const said = () => valueOf("Personnummer");
/** What the page and its fields hold. Not the document's head: the test runner writes numbers and ids of its own there, which hold any four digits now and then. */
const held = () => [document.body.outerHTML, ...[...document.querySelectorAll("input")].map(({ value }) => value)].join("\n");
/** What the element that has the focus says. */
const focused = () => document.activeElement?.textContent;
const dialogs = () => page.getByRole("dialog").elements();

/** Shows Personuppgifter, once its rows are there. */
async function shown(client: Operations, path = "/me") {
  const app = await renderApp(client, path);
  await expect.poll(() => row("Personnummer")).toBeDefined();
  return app;
}

/** Opens the dialog, and waits for the focus in its first field. */
async function openDialog() {
  await userEvent.click(button(ADD));
  await expect.element(pin()).toHaveFocus();
}

/** Fills in the dialog, and sends it with Enter. */
async function add(number: string = PIN, secret: string = PASSWORD) {
  await userEvent.fill(pin(), number);
  await userEvent.fill(password(), secret);
  await userEvent.keyboard("{Enter}");
}

const refused = (status: number, code: string, pointer?: string) => refusal(status, code, "Made-up detail.", pointer === undefined ? {} : { pointer });

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(async () => {
  await setDefaultFontSize(16);
  await page.viewport(1280, 800);
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  document.documentElement.lang = "sv";
});

describe("the row (U8)", () => {
  it("Lägg till personnummer, the recommendation and the line after adding show only with bankId", async () => {
    const without = personServer();
    const { shown: first } = await shown(without.client());
    await expect.poll(said).toBe(MISSING);
    // The answer of the login methods has come, and the row stays as it is.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(said()).toBe(MISSING);
    expect(row("Personnummer")?.querySelectorAll("button")).toHaveLength(0);
    await first.unmount();

    const { client, addPersonalIdentityNumber } = personServer();
    await shown(client(withBankId));
    await expect.poll(said).toBe(`${MISSING}${RECOMMENDED}${ADD}`);
    await openDialog();
    await add();
    await expect.poll(said).toBe(`${LOCKED}${NEXT_TIME}`);
    expect(addPersonalIdentityNumber.mock.calls.map(([body]) => body)).toEqual([{ personalIdentityNumber: PIN, password: PASSWORD }]);
    // Right after it was added alone: on the next visit to the section the number shows locked, with no such line.
    await page.getByRole("link", { name: t("me.sections.about"), exact: true }).click();
    await page.getByRole("link", { name: t("me.sections.personal"), exact: true }).click();
    await expect.poll(said).toBe(LOCKED);
  });

  it.each([
    ["with", BANKID],
    ["without", NO_METHODS],
  ])("a set number shows locked, with no control, %s bankId too", async (_, methods) => {
    const { client } = personServer(SESSION, { personalIdentityNumber: PIN });
    const getLoginMethods = vi.fn(() => Promise.resolve(methods));
    await shown(client({ getLoginMethods }));
    await expect.poll(() => getLoginMethods.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(said()).toBe(LOCKED);
    expect(row("Personnummer")?.querySelectorAll("button, input, a")).toHaveLength(0);
  });

  it("says Inte tillagt alone while the login methods wait, and when they fail, and asks for them again on the next visit", async () => {
    const answer = deferred<LoginMethods>();
    const getLoginMethods = vi.fn<Operations["getLoginMethods"]>(() => answer.promise);
    await shown(personServer().client({ getLoginMethods }));
    expect(said()).toBe(MISSING);
    answer.reject(refusal(500, "internal-error", "Made-up detail."));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(said()).toBe(MISSING);
    // The row says nothing of the failure: the person sees no control that is not there.
    expect(page.getByRole("alert").elements()).toEqual([]);
    getLoginMethods.mockImplementation(() => Promise.resolve(BANKID));
    await page.getByRole("link", { name: t("me.sections.about"), exact: true }).click();
    await page.getByRole("link", { name: t("me.sections.personal"), exact: true }).click();
    await expect.element(button(ADD)).toBeVisible();
  });

  /** Shows Personuppgifter to a person in Testbolaget Lambda AB, until another tab chooses Testbolaget My AB. */
  async function shownInCompany() {
    let session: Session = SESSION_IN_COMPANY;
    let number: Partial<Me> = {};
    const getLoginMethods = vi.fn<Operations["getLoginMethods"]>(() => Promise.resolve(BANKID));
    const getMe = vi.fn<Operations["getMe"]>(() => Promise.resolve({ ...meIn(session, []), ...number }));
    const addPersonalIdentityNumber = vi.fn<Operations["addPersonalIdentityNumber"]>(({ personalIdentityNumber }) => {
      number = { personalIdentityNumber };
      return Promise.resolve(profileOf({ ...meIn(session, []), ...number }));
    });
    await shown(personServer(session).client({ getSession: () => Promise.resolve(session), getMe, getLoginMethods, addPersonalIdentityNumber }));
    await expect.element(button(ADD)).toBeVisible();
    return {
      getLoginMethods,
      getMe,
      addPersonalIdentityNumber,
      chooses: async () => {
        // A focus that a test gives reads getMe again too, when the window had none.
        const reads = getMe.mock.calls.length;
        session = SESSION_IN_B;
        anotherTabTells("company");
        // The page behind an open dialog too, which a screen reader does not reach then.
        await expect.poll(() => document.querySelector("header a[href='/']")?.textContent).toBe("Tillbaka till Testbolaget My AB");
        await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(reads);
        await new Promise((resolve) => setTimeout(resolve, 100));
      },
    };
  }

  it("a company chosen in another tab leaves the button where it is, with the focus on it, and the login methods are not read again", async () => {
    const { getLoginMethods, chooses } = await shownInCompany();
    (button(ADD).element() as HTMLElement).focus();
    await chooses();
    await expect.element(button(ADD)).toHaveFocus();
    expect(getLoginMethods).toHaveBeenCalledTimes(1);
  });

  it("a company chosen in another tab leaves the open dialog with its number and its password, whose answer then goes into the new company's cache", async () => {
    const { getMe, addPersonalIdentityNumber, chooses } = await shownInCompany();
    await openDialog();
    await userEvent.fill(password(), PASSWORD);
    await userEvent.fill(pin(), PIN);
    await chooses();
    await expect.element(pin()).toHaveFocus();
    expect([typed(pin()), typed(password())]).toEqual([PIN, PASSWORD]);
    const reads = getMe.mock.calls.length;
    await userEvent.keyboard("{Enter}");
    await expect.poll(said).toBe(`${LOCKED}${NEXT_TIME}`);
    expect(addPersonalIdentityNumber).toHaveBeenCalledTimes(1);
    expect(getMe).toHaveBeenCalledTimes(reads);
  });

  it("shows its words in English to a person whose language is English", async () => {
    const { client } = personServer({ ...SESSION, user: { ...SESSION.user, language: "en" } });
    await renderApp(client(withBankId), "/me");
    const english = "Add personal identity number";
    await userEvent.click(button(english));
    const inEnglish = page.getByRole("dialog", { name: english, exact: true });
    await expect.element(inEnglish).toHaveAccessibleDescription("The personal identity number cannot be changed afterwards. With it you can sign in with BankID, and a recovery code stops working.");
    const number = inEnglish.getByLabelText("Personal identity number", { exact: true });
    await expect.element(number).toHaveAccessibleDescription("YYYYMMDD-NNNN");
    await userEvent.fill(number, "900101-2385");
    await userEvent.fill(inEnglish.getByLabelText("Password", { exact: true }), PASSWORD);
    await userEvent.click(inEnglish.getByRole("button", { name: "Add", exact: true }));
    await expect.element(number).toHaveAccessibleDescription("Enter the personal identity number with twelve digits, YYYYMMDD-NNNN.");
    await userEvent.fill(number, PIN);
    await userEvent.click(inEnglish.getByRole("button", { name: "Add", exact: true }));
    await expect.element(notice("The personal identity number is added.")).toBeVisible();
    expect(valueOf("Personal identity number")).toBe(
      "19900101•••• The last four digits are not shown.You cannot change your personal identity number.The next time you sign in with BankID, we ask for your password once.",
    );
  });

  it("offline, Lägg till personnummer and the dialog's Lägg till say Kräver anslutning and send nothing", async () => {
    const { client, addPersonalIdentityNumber } = personServer();
    await shown(client(withBankId));
    await openDialog();
    await userEvent.fill(pin(), PIN);
    await userEvent.fill(password(), PASSWORD);
    goOffline();
    await expect.element(send()).toHaveAttribute("aria-disabled", "true");
    await expect.element(send()).toHaveAccessibleDescription("Kräver anslutning");
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialogs).toEqual([]);
    await expect.element(button(ADD)).toHaveAttribute("aria-disabled", "true");
    await expect.element(button(ADD)).toHaveAccessibleDescription("Kräver anslutning");
    await userEvent.keyboard("{Enter}");
    expect(dialogs()).toEqual([]);
    goOnline();
    await expect.element(button(ADD)).not.toHaveAttribute("aria-disabled");
    expect(addPersonalIdentityNumber).not.toHaveBeenCalled();
  });

  it.each([
    [320, 16],
    [360, 16],
    [320, 32],
    [768, 32],
    [1280, 16],
  ])("the row and its dialog stay in the window, at %i px with a browser font of %i px", async (width, font) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 740);
    const { client } = personServer();
    await shown(client(withBankId));
    await expect.element(button(ADD)).toBeVisible();
    const inWindow = (place: Element | undefined) => {
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      for (const one of place?.querySelectorAll("button, input:not([hidden]), p, h2") ?? []) {
        const { left, right } = one.getBoundingClientRect();
        expect([left >= 0, right <= width, one.scrollWidth <= one.clientWidth || one.tagName !== "BUTTON"], one.textContent).toEqual([true, true, true]);
      }
      // A dialog scrolls down in a low window, and never sideways.
      expect(place?.scrollWidth ?? 0).toBeLessThanOrEqual(place?.clientWidth ?? 0);
    };
    inWindow(row("Personnummer"));
    await openDialog();
    await add("900101-2385", "");
    await expect.element(pin()).toHaveAccessibleDescription(MALFORMED);
    inWindow(dialog().element());
    await add();
    await expect.poll(said).toBe(`${LOCKED}${NEXT_TIME}`);
    inWindow(row("Personnummer"));
  });
});

describe("the field (U7)", () => {
  it.each(["19900101-2385", "199001012385", "  199001012385 ", "20260161-2381"])("twelve digits with or without the hyphen, sent with it: %j", async (number) => {
    const { client, addPersonalIdentityNumber } = personServer();
    await shown(client(withBankId));
    await openDialog();
    await add(number);
    await expect.poll(dialogs).toEqual([]);
    const digits = number.replace(/\D/gu, "");
    expect(addPersonalIdentityNumber.mock.calls.map(([body]) => body)).toEqual([{ personalIdentityNumber: `${digits.slice(0, 8)}-${digits.slice(8)}`, password: PASSWORD }]);
  });

  it("takes a paste, adds the hyphen when it loses the focus, and leaves another text as it was typed", async () => {
    await shown(personServer().client(withBankId));
    await openDialog();
    await userEvent.fill(password(), "199001012385");
    await userEvent.click(dialog().getByRole("button", { name: "Visa lösenord", exact: true }));
    await userEvent.click(password());
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await takeClipboard();
    await userEvent.copy();
    await userEvent.click(pin());
    await userEvent.paste();
    expect(typed(pin())).toBe("199001012385");
    await userEvent.tab();
    await expect.element(password()).toHaveFocus();
    expect(typed(pin())).toBe(PIN);
    await userEvent.fill(pin(), "900101-2385");
    await userEvent.tab();
    expect(typed(pin())).toBe("900101-2385");
  });

  it("the number cannot be edited while it is added, since it can never be changed, and can again once it is refused", async () => {
    const { client, addPersonalIdentityNumber } = personServer();
    const answer = deferred<Profile>();
    addPersonalIdentityNumber.mockImplementationOnce(() => answer.promise);
    await shown(client(withBankId));
    await openDialog();
    await expect.element(pin()).not.toHaveAttribute("readonly");
    await add();
    await expect.element(send()).toHaveAttribute("aria-busy", "true");
    await expect.element(pin()).toHaveAttribute("readonly");
    // The person sees the mistake just then: what is typed changes nothing, so the field shows the number that goes.
    await userEvent.click(pin());
    await userEvent.keyboard("{End}{Backspace}4");
    expect(typed(pin())).toBe(PIN);
    answer.reject(refused(422, "personal-identity-number-taken", "/personalIdentityNumber"));
    await expect.element(pin()).toHaveAccessibleDescription("Personnumret finns redan på ett annat NortFox ID.");
    await expect.element(pin()).not.toHaveAttribute("readonly");
    await add(OTHER_PIN);
    await expect.poll(dialogs).toEqual([]);
    expect(addPersonalIdentityNumber.mock.calls.map(([body]) => body.personalIdentityNumber)).toEqual([PIN, OTHER_PIN]);
  });

  it.each(["900101-2385", "9001012385", "", "1990-01-01-2385", "19900101-23855"])("ten digits get an inline error, and so does any other text that has not twelve, with no call: %j", async (number) => {
    const { client, addPersonalIdentityNumber } = personServer();
    await shown(client(withBankId));
    await openDialog();
    await add(number);
    await expect.element(pin()).toHaveAccessibleDescription(MALFORMED);
    await expect.element(pin()).toHaveAttribute("aria-invalid", "true");
    await expect.element(pin()).toHaveFocus();
    expect(addPersonalIdentityNumber).not.toHaveBeenCalled();
    // The text goes once the number has its twelve digits.
    await add();
    await expect.poll(dialogs).toEqual([]);
    expect(addPersonalIdentityNumber).toHaveBeenCalledTimes(1);
  });

  it("autocomplete off and no known name or id", async () => {
    await shown(personServer().client(withBankId));
    await openDialog();
    const input = pin().element();
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("name")).toBeNull();
    // React's own id, which says nothing of the field.
    expect(input.id).toMatch(/^_r_[0-9a-z]+_$/u);
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(input.getAttribute("spellcheck")).toBe("false");
  });

  it("the dialog's form holds a hidden read-only autocomplete=username field with the person's e-mail address before Lösenord, and the personnummer field stays autocomplete off with no name", async () => {
    // getMe's person has another address than the session's, so the field is seen to read getMe.
    const { client } = personServer(SESSION, { user: { ...SESSION.user, email: "elin.ek@example.com" } });
    await shown(client(withBankId));
    await openDialog();
    const fields = [...(pin().element().closest("form")?.querySelectorAll("input") ?? [])];
    expect(fields.map((one) => [one.type, one.autocomplete, one.hasAttribute("name"), one.readOnly, one.hidden, one.value])).toEqual([
      ["text", "off", false, false, false, ""],
      ["text", "username", false, true, true, "elin.ek@example.com"],
      ["password", "current-password", false, false, false, ""],
    ]);
  });
});

describe("the dialog", () => {
  it("has its own title, its one text, the two fields and its two buttons, with the focus in Personnummer", async () => {
    await shown(personServer().client(withBankId));
    await openDialog();
    await expect.element(dialog()).toHaveAccessibleDescription("Personnumret kan inte ändras efteråt. Med personnummer kan du logga in med BankID, och en återställningskod slutar gälla.");
    await expect.element(pin()).toHaveAccessibleDescription("ÅÅÅÅMMDD-NNNN");
    await expect.element(password()).not.toHaveAccessibleDescription();
    const names = [...dialog().element().querySelectorAll("button")].map((one) => one.getAttribute("aria-label") ?? one.textContent);
    expect(names).toEqual(["Visa lösenord", "Avbryt", "Lägg till"]);
  });

  it("takes only the password, also in a session from a BankID login, whose field says so", async () => {
    await shown(personServer({ ...SESSION, method: "bankid" }).client(withBankId));
    await openDialog();
    await expect.element(password()).toHaveAccessibleDescription("Den här ändringen kräver ditt lösenord.");
  });

  it("an empty password says so on Lösenord and sends nothing, with the focus on the first field that is wrong", async () => {
    const { client, addPersonalIdentityNumber } = personServer();
    await shown(client(withBankId));
    await openDialog();
    await userEvent.click(send());
    await expect.element(pin()).toHaveAccessibleDescription(MALFORMED);
    await expect.element(pin()).toHaveFocus();
    await expect.element(password()).toHaveAccessibleDescription("Ange ditt lösenord.");
    await add(PIN, "");
    await expect.element(password()).toHaveFocus();
    await expect.element(pin()).toHaveAccessibleDescription("ÅÅÅÅMMDD-NNNN");
    expect(addPersonalIdentityNumber).not.toHaveBeenCalled();
  });

  it.each([
    ["400 bad-format", () => refusal(400, "invalid-request", "Made-up detail.", { errors: [{ code: "bad-format", detail: "Made-up detail.", pointer: "/personalIdentityNumber" }] }), "Personnumret är inte giltigt. Kontrollera siffrorna."],
    ["personal-identity-number-taken", () => refused(422, "personal-identity-number-taken", "/personalIdentityNumber"), "Personnumret finns redan på ett annat NortFox ID."],
    ["personal-identity-number-set", () => refused(422, "personal-identity-number-set", "/personalIdentityNumber"), "Ditt NortFox ID har redan ett personnummer."],
  ])("the dialog's refusals on their fields: %s on Personnummer, and another number then goes with a new key", async (_, refuse, text) => {
    const { client, addPersonalIdentityNumber, me } = personServer();
    const before = me();
    addPersonalIdentityNumber.mockImplementationOnce(() => Promise.reject(refuse()));
    await shown(client(withBankId));
    await openDialog();
    await add(OTHER_PIN);
    await expect.element(pin()).toHaveAccessibleDescription(text);
    await expect.element(pin()).toHaveFocus();
    // The field says it, and nothing else does.
    expect(page.getByRole("alert").elements()).toHaveLength(1);
    expect(me()).toEqual(before);
    expect(said()).toContain(MISSING);
    await userEvent.fill(pin(), PIN);
    await userEvent.keyboard("{Enter}");
    await expect.poll(dialogs).toEqual([]);
    const [first, second] = addPersonalIdentityNumber.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(second).not.toBe(first);
  });

  it("the dialog's refusals on their fields: a wrong password on Lösenord, nothing is added, and the right one then sends the same number with its key (V1's half)", async () => {
    const { client, addPersonalIdentityNumber, me } = personServer();
    const before = me();
    addPersonalIdentityNumber.mockImplementationOnce(() => Promise.reject(refused(422, "verification-failed", "/password")));
    await shown(client(withBankId));
    await openDialog();
    await add(PIN, "another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await expect.element(password()).toHaveFocus();
    expect(typed(pin())).toBe(PIN);
    expect(me()).toEqual(before);
    // The same number, typed with no hyphen, is the same change.
    await add("199001012385");
    await expect.poll(dialogs).toEqual([]);
    expect(addPersonalIdentityNumber.mock.calls.map(([body]) => body)).toEqual([
      { personalIdentityNumber: PIN, password: "another-made-up-password" },
      { personalIdentityNumber: PIN, password: PASSWORD },
    ]);
    const keys = addPersonalIdentityNumber.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(keys[1]).toBe(keys[0]);
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ])("%i %s shows its text at the top, with what was typed left as it is", async (status, code, text) => {
    const { client, addPersonalIdentityNumber } = personServer();
    addPersonalIdentityNumber.mockImplementationOnce(() => Promise.reject(refused(status, code)));
    await shown(client(withBankId));
    await openDialog();
    await add();
    await expect.element(dialog().getByRole("alert")).toHaveTextContent(text);
    await expect.element(dialog().getByRole("alert")).toHaveAttribute("data-look", "warning");
    expect([typed(pin()), typed(password())]).toEqual([PIN, PASSWORD]);
  });

  it("a number that another tab has added shows locked behind the dialog, which says why it adds none, and takes the focus as the dialog closes", async () => {
    const server = personServer();
    server.addPersonalIdentityNumber.mockImplementationOnce(() => {
      server.becomes({ ...server.me(), personalIdentityNumber: PIN });
      return Promise.reject(refused(422, "personal-identity-number-set", "/personalIdentityNumber"));
    });
    await shown(server.client(withBankId));
    await openDialog();
    await add(OTHER_PIN);
    await expect.element(pin()).toHaveAccessibleDescription("Ditt NortFox ID har redan ett personnummer.");
    // The page reads the person's data again, and the dialog stays with its answer.
    await expect.poll(() => server.getMe.mock.calls.length).toBe(2);
    await expect.poll(said).toBe(LOCKED);
    expect(dialogs()).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialogs).toEqual([]);
    await expect.poll(focused).toBe(VALUE);
  });
});

describe("a number that is added", () => {
  it("focus to the value after adding, and the notice says so", async () => {
    const { client, getMe } = personServer();
    await shown(client(withBankId));
    await openDialog();
    await add();
    await expect.element(notice(ADDED)).toBeVisible();
    await expect.poll(dialogs).toEqual([]);
    await expect.poll(focused).toBe(VALUE);
    expect(row("Personnummer")?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.querySelector("svg.lucide-lock")).not.toBeNull();
    // The answer gave the number, so nothing is read again.
    expect(getMe).toHaveBeenCalledTimes(1);
    // The focus is the page's to give: Tab does not stop at the value.
    await userEvent.tab({ shift: true });
    await userEvent.tab();
    expect(focused()).not.toBe(VALUE);
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["Avbryt", () => userEvent.click(cancel())],
    ["Esc", () => userEvent.keyboard("{Escape}")],
    [
      "the browser that leaves the page",
      () => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        return Promise.resolve();
      },
    ],
  ])("the dialog that closes with %s sends nothing, holds neither the number nor the password, and gives the focus back to its button", async (_, close) => {
    const { client, addPersonalIdentityNumber } = personServer();
    const mounted = vi.spyOn(QueryClient.prototype, "mount");
    await renderAppInHistory(client(withBankId), "/me");
    await openDialog();
    await userEvent.fill(password(), PASSWORD);
    await userEvent.fill(pin(), PIN);
    expect(held()).toContain(PIN);
    await close();
    for (const secret of [PIN, PASSWORD]) {
      expect(held()).not.toContain(secret);
      await expectNowhere(secret);
    }
    await expect.element(button(ADD)).toHaveFocus();
    const cache = mounted.mock.contexts.at(-1) as QueryClient | undefined;
    expect(cache?.getMutationCache().getAll()).toEqual([]);
    expect(JSON.stringify(cache?.getQueryCache().getAll().map(({ state }) => state.data))).not.toContain(PIN);
    // It opens again with nothing in it.
    await openDialog();
    expect([typed(pin()), typed(password())]).toEqual(["", ""]);
    await expect.element(pin()).toHaveAccessibleDescription("ÅÅÅÅMMDD-NNNN");
    expect(addPersonalIdentityNumber).not.toHaveBeenCalled();
  });

  it("opens again with no error of the number that it closed on", async () => {
    await shown(personServer().client(withBankId));
    await openDialog();
    await add("9001012385");
    await expect.element(pin()).toHaveAccessibleDescription(MALFORMED);
    await userEvent.keyboard("{Escape}");
    await expect.poll(dialogs).toEqual([]);
    await openDialog();
    await expect.element(pin()).toHaveAccessibleDescription("ÅÅÅÅMMDD-NNNN");
    await expect.element(pin()).not.toHaveAttribute("aria-invalid", "true");
  });

  it("neither the last four digits nor the password stand on the page or in its storage once it is added", async () => {
    const { client } = personServer();
    await renderAppInHistory(client(withBankId), "/me");
    await openDialog();
    await add();
    await expect.element(notice(ADDED)).toBeVisible();
    await expect.poll(dialogs).toEqual([]);
    expect(held()).not.toContain(PIN.slice(-4));
    expect(held()).not.toContain(PASSWORD);
    await expectNowhere(PIN.slice(-4));
    await expectNowhere(PASSWORD);
  });

  it("a dialog that closed while it ran adds the number all the same: the row, the notice and the focus say so", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.addPersonalIdentityNumber.mockImplementationOnce(() => change.promise);
    await shown(server.client(withBankId));
    await openDialog();
    await add();
    await expect.poll(() => server.addPersonalIdentityNumber.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(button(ADD)).toHaveFocus();
    server.becomes({ ...server.me(), personalIdentityNumber: PIN });
    change.resolve(profileOf(server.me()));
    await expect.element(notice(ADDED)).toBeVisible();
    await expect.poll(said).toBe(`${LOCKED}${NEXT_TIME}`);
    // The button went with the focus on it.
    await expect.poll(focused).toBe(VALUE);
  });

  it("a dialog opened again while the number is added closes once it is, with the focus on the value and nothing of what was typed left", async () => {
    const server = personServer();
    const change = deferred<Profile>();
    server.addPersonalIdentityNumber.mockImplementationOnce(() => change.promise);
    await shown(server.client(withBankId));
    await openDialog();
    await add();
    await expect.poll(() => server.addPersonalIdentityNumber.mock.calls.length).toBe(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(button(ADD)).toHaveFocus();
    await openDialog();
    await userEvent.fill(password(), PASSWORD);
    await userEvent.fill(pin(), OTHER_PIN);
    server.becomes({ ...server.me(), personalIdentityNumber: PIN });
    change.resolve(profileOf(server.me()));
    await expect.element(notice(ADDED)).toBeVisible();
    await expect.poll(dialogs).toEqual([]);
    await expect.poll(focused).toBe(VALUE);
    expect(held()).not.toContain(OTHER_PIN);
    expect(server.addPersonalIdentityNumber).toHaveBeenCalledTimes(1);
  });

  it("one that got no answer is read again when the person gives up on it, since it may be added", async () => {
    const server = personServer();
    server.addPersonalIdentityNumber.mockImplementation(({ personalIdentityNumber }) => {
      server.becomes({ ...server.me(), personalIdentityNumber });
      return Promise.reject(dropped());
    });
    await shown(server.client(withBankId));
    await openDialog();
    await add();
    await expect.element(button(t("outside.retry"))).toBeVisible();
    expect(dialog().element().textContent).toContain("Ändringen är inte sparad.");
    await userEvent.keyboard("{Escape}");
    await expect.poll(said).toBe(LOCKED);
    await expect.poll(focused).toBe(VALUE);
  });

  it("a number that another tab adds while the button has the focus gives it to the value", async () => {
    const server = personServer();
    await shown(server.client(withBankId));
    await expect.element(button(ADD)).toBeVisible();
    (button(ADD).element() as HTMLElement).focus();
    server.becomes({ ...server.me(), personalIdentityNumber: PIN } satisfies Me);
    window.dispatchEvent(new Event("focus"));
    // No line after adding: this page added nothing.
    await expect.poll(said).toBe(LOCKED);
    await expect.poll(focused).toBe(VALUE);
  });
});
