// SPDX-License-Identifier: AGPL-3.0-only

// Personuppgifter (issue #148; docs/design/screens/profile.md, section 1),
// the page and its reads: the rows in order under their headings, with
// getMe's values. A personnummer that is set shows as its
// date and four dots, with the field-level lock of rules.md, section 4, and
// the page never holds its last four digits, which a hidden text says. While
// getMe loads, a skeleton shows after 300 ms; a
// failure shows the server-failed look with "Försök igen", whose focus goes
// to the section's heading, and a later one leaves the rows and says that
// they may be old. Språk is the session's language, as in the user menu.
// Values of any length break in their place on a phone, and with a large
// font in the browser a value stands under its label, where it has room.
// The rows' own changes have their own files here (rows, language-row and
// email-row). The people are made up, with the test values of
// scripts/fixtures/test-values.txt.

import type { Me, Profile, Session } from "@nortfox/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { SESSION, SESSION_IN_COMPANY, WHOLE_NAME_ONLY, deferred, meIn, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, profileClient } from "../../../test/profile.ts";
import { renderApp } from "../../../test/render-app.tsx";
import { chooseInUserMenu, openUserMenu } from "../../../test/user-menu.ts";

const { t } = ME_TEXTS.sv;
const english = ME_TEXTS.en;

const PERSONNUMMER = "19900101-2385";
/** What the row says of it: the date and four dots, the hidden text, and the lock's reason. */
const HIDDEN = "De fyra sista siffrorna visas inte.";
const REASON = "Du kan inte ändra ditt personnummer.";
const SHOWN_PERSONNUMMER = `19900101•••• ${HIDDEN}${REASON}`;
const MOBILE = "070-174 06 07";

/** The rows of a card, in order: each label with its value, and all that the row shows. */
function rows(): { readonly label: string; readonly value: string }[] {
  return [...document.querySelectorAll("#content dl > div")].map((row) => ({
    label: row.querySelector("dt")?.textContent ?? "",
    value: row.querySelector("dd")?.textContent ?? "",
  }));
}

const loading = () => document.querySelector("#content [data-slot=loading]");
const heading = () => page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true });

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

describe("Personuppgifter", () => {
  it("Personuppgifter shows its rows under its heading, in order with their values from getMe, and Ändra on those that change (E3, U1)", async () => {
    // getMe's person has another name than the session's, so the rows are seen to read getMe.
    const me: Me = { ...meIn(SESSION, []), user: { ...SESSION.user, name: "Elin Sten Kilvant Ek", firstName: "Elin", lastName: "Sten Kilvant Ek", email: "elin.ek@example.com" }, personalIdentityNumber: PERSONNUMMER, mobile: MOBILE };
    await renderApp(profileClient(SESSION, { getMe: () => Promise.resolve(me) }), "/me");
    await expect.element(page.getByRole("heading", { level: 2, name: "Personuppgifter & inställningar", exact: true })).toBeVisible();
    await expect.poll(rows).toEqual([
      { label: "Personnummer", value: SHOWN_PERSONNUMMER },
      { label: "Namn", value: "Elin Sten Kilvant Ek" },
      { label: "Personlig e-post", value: "elin.ek@example.com" },
      { label: "Mobilnummer", value: MOBILE },
      { label: "Språk", value: "Svenska" },
    ]);
    // Each heading stands over its own card: the four rows, and Språk.
    const content = document.querySelector("#content");
    expect([...(content?.querySelectorAll("h3, dl") ?? [])].map((one) => (one.tagName === "H3" ? one.textContent : one.children.length))).toEqual(["Personuppgifter", 4, "Kontoinställningar", 1]);
    // The rows that change, and no control on the personnummer.
    const controls = [...(content?.querySelectorAll("button, input:not([aria-hidden=true]), select, a, [role=button], [role=combobox]") ?? [])];
    expect(controls.map((one) => [one.closest("dl > div")?.querySelector("dt")?.textContent, one.textContent])).toEqual([
      ["Namn", "Ändra"],
      ["Personlig e-post", "Ändra"],
      ["Mobilnummer", "Ändra"],
      ["Språk", "Svenska"],
    ]);
  });

  it("a personnummer that is set has the field-level lock: its value as text on --muted with the lock icon, and the reason under it (rules.md, section 4)", async () => {
    await renderApp(profileClient(SESSION, { getMe: () => Promise.resolve({ ...meIn(SESSION, []), personalIdentityNumber: PERSONNUMMER }) }), "/me");
    const reason = page.getByText(REASON, { exact: true });
    await expect.element(reason).toBeVisible();
    const locked = document.querySelector("#content svg.lucide-lock")?.parentElement;
    expect(locked?.textContent).toBe(`19900101•••• ${HIDDEN}`);
    expect(locked?.querySelector("svg.lucide-lock")?.getAttribute("aria-hidden")).toBe("true");
    const muted = document.createElement("div");
    muted.className = "bg-muted";
    document.body.append(muted);
    expect(getComputedStyle(locked ?? document.body).backgroundColor).toBe(getComputedStyle(muted).backgroundColor);
    muted.remove();
    expect(reason.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(locked?.getBoundingClientRect().bottom ?? Infinity);
  });

  it("a set personnummer shows its date and four dots, with the hidden text and the lock's reason, and the page's HTML does not hold its last four digits (U6's half)", async () => {
    await renderApp(profileClient(SESSION, { getMe: () => Promise.resolve({ ...meIn(SESSION, []), personalIdentityNumber: PERSONNUMMER }) }), "/me");
    await expect.poll(() => rows()[0]).toEqual({ label: "Personnummer", value: SHOWN_PERSONNUMMER });
    // Nowhere in the document: not in a text, in an attribute or in a hidden element.
    expect(document.body.outerHTML).not.toContain(PERSONNUMMER.slice(-4));
    // A screen reader reads the hidden text in the dots' place.
    expect(page.getByText("••••", { exact: true }).element().getAttribute("aria-hidden")).toBe("true");
    const hidden = page.getByText(HIDDEN, { exact: true }).element();
    expect(hidden.closest("[aria-hidden=true]")).toBeNull();
    const { width, height } = hidden.getBoundingClientRect();
    expect([width, height]).toEqual([1, 1]);
  });

  it("shows the page's words in English to a person whose language is English (issue #148, Words)", async () => {
    const session: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };
    await renderApp(profileClient(session, { getMe: () => Promise.resolve({ ...meIn(session, []), personalIdentityNumber: PERSONNUMMER }) }), "/me");
    await expect.element(page.getByRole("heading", { level: 2, name: "Personal information & settings", exact: true })).toBeVisible();
    await expect.poll(rows).toEqual([
      { label: "Personal identity number", value: "19900101•••• The last four digits are not shown.You cannot change your personal identity number." },
      { label: "Name", value: SESSION.user.name },
      { label: "Personal email", value: SESSION.user.email },
      { label: "Mobile number", value: "Not added" },
      { label: "Language", value: "English" },
    ]);
    expect(page.getByRole("heading", { level: 3 }).elements().map((one) => one.textContent)).toEqual(["Personal information", "Account settings"]);
  });

  it("says Inte tillagt where the person has no personnummer and no mobile number, with no lock", async () => {
    await renderApp(profileClient(), "/me");
    await expect.poll(rows).toEqual([
      { label: "Personnummer", value: "Inte tillagt" },
      { label: "Namn", value: SESSION.user.name },
      { label: "Personlig e-post", value: SESSION.user.email },
      { label: "Mobilnummer", value: "Inte tillagt" },
      { label: "Språk", value: "Svenska" },
    ]);
    expect(document.querySelector("#content svg.lucide-lock")).toBeNull();
  });

  it("Språk is the user menu's value, the session's language, so it follows a change at once, whatever getMe has answered (issue #148)", async () => {
    const again = deferred<Me>();
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    const updateMe = () => Promise.resolve<Profile>({ user: { ...SESSION.user, language: "en" }, twoStep: "new_device_90_days" });
    await renderApp(profileClient(SESSION_IN_COMPANY, { ...BESIDE_THE_PROFILE, getMe, updateMe }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    await openUserMenu();
    await page.getByRole("menuitem", { name: new RegExp(`^${t("user-menu.language")}`, "u") }).click();
    await page.getByRole("menuitemradio", { name: t("language.en") }).click();
    await expect.element(page.getByRole("status").filter({ hasText: english.t("user-menu.language-is-en") })).toBeVisible();
    // The frame's getMe answered before the change, and the page's own read of it waits.
    getMe.mockImplementation(() => again.promise);
    await chooseInUserMenu(english.t("user-menu.nortfox-id"));
    await expect.poll(rows).toContainEqual({ label: "Name", value: SESSION.user.name });
    expect(rows().at(-1)).toEqual({ label: "Language", value: "English" });
    // An answer from before the change is no newer than the session.
    again.resolve({ ...meIn(SESSION_IN_COMPANY, []), mobile: MOBILE });
    await expect.poll(rows).toContainEqual({ label: "Mobile number", value: MOBILE });
    expect(rows().at(-1)).toEqual({ label: "Language", value: "English" });
  });

  it.each([320, 360])("a name, an address and a number of any length break in their place, and each value stands under its label, at %i px (X5's half)", async (width) => {
    await page.viewport(width, 740);
    const user = { ...WHOLE_NAME_ONLY, name: "Elin".repeat(50), email: `${"elin.".repeat(40)}ek@example.com` };
    const session: Session = { ...SESSION, user };
    await renderApp(profileClient(session, { getMe: () => Promise.resolve({ ...meIn(session, []), personalIdentityNumber: PERSONNUMMER, mobile: "0".repeat(50) }) }), "/me");
    await expect.poll(rows).toContainEqual({ label: "Namn", value: user.name });
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const row of document.querySelectorAll("#content dl > div")) {
      const [label, value] = [row.querySelector("dt"), row.querySelector("dd")].map((part) => part?.getBoundingClientRect());
      expect(value?.top, row.textContent).toBeGreaterThanOrEqual(label?.bottom ?? Infinity);
    }
  });

  it.each([
    // The browser's font size, the window's width, and whether the card has room for a value beside its label.
    [16, 767, false],
    [16, 768, true],
    [16, 1280, true],
    [20, 1280, true],
    [20, 768, false],
    [24, 768, false],
    [24, 820, false],
    [24, 1280, false],
    [32, 1024, false],
    [32, 1280, false],
  ])("with a browser font of %i px in a window of %i px, a value stands beside its label only where the card has room for both, and nothing scrolls sideways", async (font, width, beside) => {
    await setDefaultFontSize(font);
    await page.viewport(width, 800);
    await renderApp(profileClient(SESSION, { getMe: () => Promise.resolve({ ...meIn(SESSION, []), personalIdentityNumber: PERSONNUMMER, mobile: MOBILE }) }), "/me");
    await expect.poll(() => rows().length).toBe(5);
    expect(Number.parseFloat(getComputedStyle(document.documentElement).fontSize)).toBe(font);
    for (const row of document.querySelectorAll("#content dl > div")) {
      const [label, value] = [row.querySelector("dt"), row.querySelector("dd")].map((part) => part?.getBoundingClientRect());
      const text = row.textContent;
      // Room for a personnummer's date with its dots and its lock on one line, and nothing outside the card.
      expect(value?.width, text).toBeGreaterThan(10 * font);
      expect(row.scrollWidth, text).toBeLessThanOrEqual(row.clientWidth);
      expect((value?.left ?? 0) >= (label?.right ?? Infinity), text).toBe(beside);
      expect((value?.top ?? 0) >= (label?.bottom ?? Infinity), text).toBe(!beside);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });

  it("shows a skeleton once getMe has taken 300 ms, and not before (rules.md, section 5)", async () => {
    const me = deferred<Me>();
    await renderApp(profileClient(SESSION, { getMe: () => me.promise }), "/me");
    await expect.element(page.getByRole("heading", { level: 2, name: t("me.personal.title"), exact: true })).toBeVisible();
    expect(loading()).toBeNull();
    expect(rows()).toEqual([]);
    await expect.poll(loading).not.toBeNull();
    expect(loading()?.closest("[aria-busy=true]")).not.toBeNull();
    me.resolve(meIn(SESSION, []));
    await expect.poll(() => rows().length).toBe(5);
    expect(loading()).toBeNull();
    expect(document.querySelector("#content [aria-busy=true]")).toBeNull();
  });

  it("shows the rows that the frame's getMe gave at once, with the thin line while they are read again", async () => {
    const again = deferred<Me>();
    const getMe = vi.fn(() => Promise.resolve(meIn(SESSION_IN_COMPANY, [])));
    await renderApp(profileClient(SESSION_IN_COMPANY, { ...BESIDE_THE_PROFILE, getMe }), "/");
    await expect.element(page.getByRole("heading", { level: 1, name: t("start.title") })).toBeVisible();
    // The frame has asked, so only the page's own read waits.
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    getMe.mockImplementation(() => again.promise);
    await chooseInUserMenu(t("user-menu.nortfox-id"));
    await expect.poll(() => rows()[1]).toEqual({ label: "Namn", value: SESSION.user.name });
    expect(document.querySelector("#content [data-slot=refreshing]")).not.toBeNull();
    again.resolve({ ...meIn(SESSION_IN_COMPANY, []), mobile: MOBILE });
    await expect.poll(() => rows()[3]).toEqual({ label: "Mobilnummer", value: MOBILE });
    expect(document.querySelector("#content [data-slot=refreshing]")).toBeNull();
  });

  it("a failed getMe shows the server-failed look, whose Försök igen reads it again and is busy meanwhile", async () => {
    const again = deferred<Me>();
    const getMe = vi.fn<() => Promise<Me>>(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    await expect.element(page.getByRole("alert").filter({ hasText: t("me.personal.failed") })).toBeVisible();
    getMe.mockImplementation(() => again.promise);
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await retry.click();
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    again.resolve(meIn(SESSION, []));
    await expect.poll(() => rows().length).toBe(5);
    expect(page.getByRole("alert").elements()).toEqual([]);
  });

  it("a later getMe that fails, as when the tab comes back, leaves the rows, and says that they may be old, not that they could not be shown (rules.md, section 5)", async () => {
    const getMe = vi.fn<() => Promise<Me>>(() => Promise.resolve({ ...meIn(SESSION, []), mobile: MOBILE }));
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    await expect.poll(() => rows()[3]).toEqual({ label: "Mobilnummer", value: MOBILE });
    getMe.mockImplementation(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    window.dispatchEvent(new Event("focus"));
    const look = page.getByRole("alert");
    await expect.element(look).toBeVisible();
    expect(look.element().textContent).toContain("Servern svarade inte som väntat. Det som visas kan vara gammalt.");
    expect(look.element().textContent).not.toContain("kunde inte visas");
    expect(rows()[3]).toEqual({ label: "Mobilnummer", value: MOBILE });
    getMe.mockImplementation(() => Promise.resolve(meIn(SESSION, [])));
    await page.getByRole("button", { name: t("outside.retry") }).click();
    await expect.poll(() => rows()[3]).toEqual({ label: "Mobilnummer", value: "Inte tillagt" });
    expect(look.elements()).toEqual([]);
  });

  it("Försök igen gives its focus to the section's heading when the rows come in the look's place (rules.md, section 9)", async () => {
    const again = deferred<Me>();
    const getMe = vi.fn<() => Promise<Me>>(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    getMe.mockImplementation(() => again.promise);
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    // The look keeps the focus until it goes.
    await expect.element(retry).toHaveFocus();
    again.resolve(meIn(SESSION, []));
    await expect.poll(() => rows().length).toBe(5);
    await expect.element(heading()).toHaveFocus();
  });

  it("Försök igen gives its focus to the section's heading when the try ends in a refusal, whose look has no button", async () => {
    const again = deferred<Me>();
    const getMe = vi.fn<() => Promise<Me>>(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    getMe.mockImplementation(() => again.promise);
    (retry.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(retry).toHaveAttribute("aria-busy", "true");
    again.reject(refusal(429, "too-many-attempts", t("problem.too-many-attempts")));
    await expect.poll(() => document.querySelector("#content [role=alert]")?.getAttribute("data-look")).toBe("warning");
    await expect.element(heading()).toHaveFocus();
  });

  it("a person who has moved on while Försök igen ran keeps the focus where it is", async () => {
    const again = deferred<Me>();
    const getMe = vi.fn<() => Promise<Me>>(() => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))));
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    const retry = page.getByRole("button", { name: t("outside.retry") });
    await expect.element(retry).toBeVisible();
    getMe.mockImplementation(() => again.promise);
    await retry.click();
    const link = page.getByRole("link", { name: t("me.sections.about") });
    (link.element() as HTMLElement).focus();
    again.resolve(meIn(SESSION, []));
    await expect.poll(() => rows().length).toBe(5);
    await expect.element(link).toHaveFocus();
  });

  it("says Kräver anslutning in the rows' place while the browser is offline, and reads them once it is online", async () => {
    const first = deferred<Me>();
    const getMe = vi.fn(() => first.promise);
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    await expect.poll(() => getMe.mock.calls.length).toBe(1);
    goOffline();
    first.reject(dropped());
    await expect.poll(() => document.querySelector("#content [role=status]")?.textContent).toBe(t("outside.needs-connection"));
    expect(page.getByRole("alert").elements()).toEqual([]);
    expect(rows()).toEqual([]);
    getMe.mockImplementation(() => Promise.resolve(meIn(SESSION, [])));
    goOnline();
    await expect.poll(() => rows().length).toBe(5);
    expect(document.querySelector("#content [role=status]")).toBeNull();
  });

  it("reads getMe again when the tab comes back, as another tab may have changed the person's details (plan, G9)", async () => {
    const getMe = vi.fn<() => Promise<Me>>(() => Promise.resolve(meIn(SESSION, [])));
    await renderApp(profileClient(SESSION, { getMe }), "/me");
    await expect.poll(() => rows()[3]).toEqual({ label: "Mobilnummer", value: "Inte tillagt" });
    getMe.mockImplementation(() => Promise.resolve({ ...meIn(SESSION, []), mobile: MOBILE }));
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => rows()[3]).toEqual({ label: "Mobilnummer", value: MOBILE });
  });
});
