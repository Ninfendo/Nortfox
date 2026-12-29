// SPDX-License-Identifier: AGPL-3.0-only

// Autentiseringsapp, the third card of Säkerhet (issue #148, S3 and its
// halves of V1, V2, V4, O1, O3, O5, O6 and X3 to X5; docs/design/screens/
// profile.md, section 2). After the password the new app's secret shows in
// the card, once: its address as a QR code and its key as text. A code of
// the new app confirms it, and until then the old app counts, whatever
// becomes of the view. The secret is in the page's memory for as long as its
// view shows, and an answer that comes once the person has gone never gets
// there. The people, the passwords, the secrets and the codes are made up.

import type { Operations, Session, TotpEnrolment } from "@nortfox/client";
import type { en } from "@nortfox/i18n/en";
import { encode } from "uqr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { takeClipboard } from "../../../test/clipboard.ts";
import { ANOTHER_IN_COMPANY, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, deferred, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { held } from "../../../test/held.ts";
import { heldByReact, watched, watchedElement, watchedLater } from "../../../test/in-memory.ts";
import { RING, inWindow, placeLow } from "../../../test/in-window.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { CODE, PASSWORD, WRONG_CODE, button, cancel, dialog, field, notice, password, verify } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderAppInHistory } from "../../../test/render-app.tsx";
import { GROUPED_KEY, KEYS, card, comesBack, leavesProfile, securityServer, showSecurity, uriOf } from "../../../test/security-cards.ts";
import { textsToTranslate } from "../../../test/translation.ts";
import { CHUNK_FLAG, forgetReload, pageLoad, reloading } from "../../app/chunk-reload.tsx";
import { englishFile } from "../../app/texts.tsx";
import { qrPath } from "../../shared/qr-code.tsx";
import { forgetNotes } from "./notes.ts";

const { t } = ME_TEXTS.sv;

const CARD = "Autentiseringsapp";
const INTRO = "Koden från appen är det andra steget när du loggar in. Byter du telefon eller app lägger du till NortFox i den nya appen här.";
const CHANGE = "Byt autentiseringsapp";
const ADD = "Lägg till NortFox i den nya appen";
const OLD_WORKS = "Den gamla appen fungerar tills du har bekräftat med en kod från den nya.";
const ONCE = "Nyckeln visas bara en gång.";
const DONE = "Den nya appen gäller nu. Dina andra inloggningar har avslutats.";
const LOST = "Nyckeln kan inte visas igen. Den gamla appen gäller fortfarande. Välj Byt autentiseringsapp för att få en ny nyckel.";
const LOST_UNSURE = "Nyckeln kan inte visas igen. Välj Byt autentiseringsapp för att få en ny nyckel.";
const NOT_MADE = "Den gamla appen gäller fortfarande.";
const UNSURE = "Det är inte säkert vilken app som gäller. Behåll NortFox i båda apparna tills du har loggat in nästa gång.";
const DETAIL = "Made-up detail of the server.";
const URI = uriOf(KEYS[0]);

const change = () => button(CHANGE);
const heading = () => card(CARD).getByRole("heading", { level: 4, name: ADD, exact: true });
const qrCode = () => page.getByRole("img", { name: "QR-kod för autentiseringsappen", exact: true });
const code = () => field("Kod");
const confirm = () => button("Bekräfta");
const copy = () => button("Kopiera nyckeln");
/** What the card's own status says, under its button. */
const status = (text: string) => card(CARD).getByRole("status").filter({ hasText: text });
/** What a failure of the confirmation says, over the field. */
const atTop = () => [...card(CARD).element().querySelectorAll("form > [tabindex='-1']")].map((one) => one.textContent);
const retry = () => page.getByRole("button", { name: t("outside.retry"), exact: true });
/** What the page and its fields hold. */
const onPage = () => [document.documentElement.outerHTML, ...[...document.querySelectorAll("input")].map(({ value }) => value)].join("\n");
const leavePage = () => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
/** What every status of the page says. */
const allStatuses = () => page.getByRole("status").elements().map((one) => one.textContent).join("");
const toAbout = async () => {
  await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
  await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toHaveFocus();
};
const toSecurity = async () => {
  await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
  await expect.element(card(CARD)).toBeVisible();
};
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
const wrongPassword = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });
const wrongCode = () => refusal(422, "verification-failed", DETAIL, { pointer: "/code" });
/** The keys of a write's calls. */
const keysOf = (write: { readonly mock: { readonly calls: readonly (readonly [unknown, { readonly idempotencyKey: string }])[] } }) => write.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);
const focus = (control: { readonly element: () => Element }) => {
  (control.element() as HTMLElement).focus();
};

/** Presses the card's button, and gives the password in the dialog. */
async function asks(typed: string = PASSWORD) {
  await userEvent.click(change());
  await verify(typed);
}

/** The new secret shows, once the dialog has given the focus back. */
async function shows() {
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(heading()).toHaveFocus();
}

/** Types a code of the new app, and sends it with Enter. */
async function confirms(typed: string = CODE) {
  await userEvent.fill(code(), typed);
  await userEvent.keyboard("{Enter}");
}

/** Nothing of the secret is on the page. */
function expectGone() {
  for (const secret of [KEYS[0], GROUPED_KEY, qrPath(encode(URI, { border: 4, ecc: "M" }).data)]) {
    expect(onPage()).not.toContain(secret);
  }
}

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
  it("says what the app is for, with Byt autentiseringsapp, and nothing of a secret", async () => {
    await showSecurity(securityServer().client());
    await expect.element(card(CARD).getByRole("heading", { level: 3, name: CARD, exact: true })).toBeVisible();
    await expect.element(card(CARD).getByText(INTRO, { exact: true })).toBeVisible();
    expect(card(CARD).getByRole("button").elements().map((one) => one.textContent)).toEqual([CHANGE]);
    await expect.element(change()).not.toHaveAttribute("aria-disabled");
    expect(card(CARD).getByRole("textbox").elements()).toEqual([]);
  });

  it("offline, Byt autentiseringsapp says Kräver anslutning; so does Bekräfta once the secret shows, and Avbryt still closes it", async () => {
    await showSecurity(securityServer().client());
    goOffline();
    await expect.element(change()).toHaveAccessibleDescription("Kräver anslutning");
    goOnline();
    await expect.element(change()).not.toHaveAttribute("aria-disabled");
    await asks();
    await shows();
    goOffline();
    await expect.element(confirm()).toHaveAccessibleDescription("Kräver anslutning");
    await expect.element(qrCode()).toBeVisible();
    await userEvent.click(cancel());
    await expect.element(card(CARD).getByText(INTRO, { exact: true })).toBeVisible();
    expectGone();
  });
});

describe("the password before the secret", () => {
  it("is all that the dialog asks for, and nothing goes before it is given", async () => {
    const { client, enrolTotp } = securityServer();
    await showSecurity(client());
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    expect([...document.querySelectorAll("[role=dialog] input")].map((one) => one.getAttribute("autocomplete"))).toEqual(["current-password"]);
    expect(enrolTotp).not.toHaveBeenCalled();
    await verify();
    await shows();
    expect(enrolTotp.mock.calls.map(([body]) => body)).toEqual([{ verification: { password: PASSWORD } }]);
  });

  it("a wrong one shows on Lösenord, no secret shows, and the right one then sends the same change with its key (V1's half)", async () => {
    const { client, enrolTotp } = securityServer();
    enrolTotp.mockRejectedValueOnce(wrongPassword());
    await showSecurity(client());
    await asks("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(qrCode().elements()).toEqual([]);
    await verify();
    await shows();
    expect(new Set(keysOf(enrolTotp)).size).toBe(1);
  });

  it("offers no BankID in a session from a BankID login, and says why (V2's half)", async () => {
    await showSecurity(securityServer({ ...SESSION, method: "bankid" }).client());
    await userEvent.click(change());
    await expect.element(password()).toHaveAccessibleDescription("Den här ändringen kräver ditt lösenord.");
    expect(dialog().element().textContent).not.toContain("BankID");
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["Avbryt", () => userEvent.click(cancel())],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("%s asks for no secret, and gives the focus back to Byt autentiseringsapp", async (_, closes) => {
    const { client, enrolTotp } = securityServer();
    await showSecurity(client());
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    await closes();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(change()).toHaveFocus();
    expect(enrolTotp).not.toHaveBeenCalled();
  });

  it("gives the focus to Byt autentiseringsapp also where a pressed button got none, as in Safari and in Firefox on macOS", async () => {
    await showSecurity(securityServer().client());
    focus(field("Nuvarande lösenord"));
    (change().element() as HTMLElement).click();
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(change()).toHaveFocus();
  });
});

describe("the new app's secret", () => {
  it("shows in the card in place of its text, with its heading in focus and its words in the issue's order", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    expect(card(CARD).getByText(INTRO, { exact: true }).elements()).toEqual([]);
    expect(change().elements()).toEqual([]);
    expect((card(CARD).element() as HTMLElement).innerText.split("\n").filter((line) => line.trim() !== "")).toEqual([CARD, ADD, OLD_WORKS, "Nyckel", GROUPED_KEY, "Kopiera", ONCE, "Kod", "Avbryt", "Bekräfta"]);
    // The view is no dialog: the rest of the section can be used.
    expect(page.getByRole("dialog").elements()).toEqual([]);
    // "Byt lösenord" is the section's one primary button (rules.md, section 7).
    expect([...document.querySelectorAll(".cn-button-variant-default")].map((one) => one.textContent)).toEqual(["Byt lösenord"]);
  });

  it("is a QR code of its address, drawn as one SVG path, with no img, no data: and no blob:", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    const svg = qrCode().element();
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect([...svg.children].map((one) => one.tagName.toLowerCase())).toEqual(["path"]);
    expect(svg.querySelector("path")?.getAttribute("d")).toBe(qrPath(encode(URI, { border: 4, ecc: "M" }).data));
    expect(svg.getBoundingClientRect().width).toBe(200);
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(document.body.outerHTML).not.toMatch(/(?:data|blob):/u);
    // The address itself stands nowhere on the page, and the key only as the text to copy by hand.
    expect(onPage()).not.toContain(URI);
    expect(onPage()).not.toContain(KEYS[0]);
  });

  it("does not go with the page's other texts when the browser translates the page", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    expect(textsToTranslate()).toContain(ONCE);
    for (const part of [KEYS[0], ...GROUPED_KEY.split(" ")]) {
      expect(textsToTranslate()).not.toContain(part);
    }
  });

  it("Kopiera nyckeln gives the clipboard the key without its spaces", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    // Its name starts with the word that it shows (issue #148, for speech control).
    expect(copy().element().textContent).toBe("Kopiera");
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await userEvent.click(copy());
    expect(writeText).toHaveBeenCalledExactlyOnceWith(KEYS[0]);
  });

  it.each<readonly [string, () => void]>([
    ["refuses", () => vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("Made-up refusal.", "NotAllowedError"))],
    ["is not there, as on a page with no secure connection", () => vi.spyOn(navigator, "clipboard", "get").mockReturnValue(undefined as unknown as Clipboard)],
  ])("a clipboard that %s takes nothing from the page, and the key still shows", async (_, refuses) => {
    const unhandled = vi.fn((event: Event) => {
      event.preventDefault();
    });
    window.addEventListener("unhandledrejection", unhandled);
    window.addEventListener("error", unhandled);
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    refuses();
    await userEvent.click(copy());
    await aWhile();
    window.removeEventListener("unhandledrejection", unhandled);
    window.removeEventListener("error", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    await expect.element(card(CARD).getByText(GROUPED_KEY, { exact: true })).toBeVisible();
  });

  it("an address with no key shows its code alone, and nothing to copy", async () => {
    const uri = URI.replace(/secret=[^&]*&/u, "");
    await showSecurity(securityServer().client({ enrolTotp: () => Promise.resolve({ otpauthUri: uri }) }));
    await asks();
    await shows();
    await expect.element(qrCode()).toBeVisible();
    expect(card(CARD).getByText("Nyckel", { exact: true }).elements()).toEqual([]);
    expect(copy().elements()).toEqual([]);
  });

  it("stays, with the code that is typed and the focus, when another tab chooses a company", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const { client, getMe, confirmTotp } = securityServer();
    await showSecurity(client({ getSession: () => Promise.resolve(session) }));
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    const reads = getMe.mock.calls.length;
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.element(page.getByRole("link", { name: "Tillbaka till Testbolaget My AB", exact: true })).toBeVisible();
    await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(reads);
    await expect.element(code()).toHaveFocus();
    await expect.element(card(CARD).getByText(GROUPED_KEY, { exact: true })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    expect(confirmTotp.mock.calls.map(([body]) => body)).toEqual([{ code: CODE }]);
  });

  it.each([
    [320, 16],
    [320, 32],
    [360, 32],
    [768, 32],
  ])("fits in its card at %i px with a browser font of %i px: the code whole, and nothing scrolls sideways (X5's half)", async (width, font) => {
    await page.viewport(width, 800);
    await setDefaultFontSize(font);
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL, { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" }));
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    await expect.element(retry()).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    const place = card(CARD).element().getBoundingClientRect();
    const svg = qrCode().element().getBoundingClientRect();
    expect(svg.width).toBeGreaterThan(150);
    expect(svg.width).toBeCloseTo(svg.height, 1);
    for (const one of card(CARD).element().querySelectorAll("svg[role=img], button, input, p, h3, h4")) {
      const { left, right } = one.getBoundingClientRect();
      expect(left, one.textContent).toBeGreaterThanOrEqual(place.left);
      expect(right, one.textContent).toBeLessThanOrEqual(place.right);
    }
  });
});

describe("the code of the new app", () => {
  it("is a one-time code's field, which Enter sends, with a key of its own; then the success is announced, the secret is gone, the focus is on Byt autentiseringsapp, and the page has read getMe again", async () => {
    const { client, enrolTotp, confirmTotp, getMe } = securityServer();
    const app = await showSecurity(client());
    await asks();
    await shows();
    await expect.element(code()).toHaveAttribute("autocomplete", "one-time-code");
    const reads = getMe.mock.calls.length;
    // As the app shows it, with a space that the field drops.
    await confirms(`${CODE.slice(0, 3)} ${CODE.slice(3)}`);
    await expect.element(notice(DONE)).toBeVisible();
    expect(confirmTotp.mock.calls.map(([body]) => body)).toEqual([{ code: CODE }]);
    expect(keysOf(confirmTotp)[0]).not.toBe(keysOf(enrolTotp)[0]);
    await expect.element(change()).toHaveFocus();
    await expect.element(card(CARD).getByText(INTRO, { exact: true })).toBeVisible();
    expectGone();
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
    expect(app.location()).toBe("/me/security");
  });

  it.each([
    { width: 320, height: 640 },
    { width: 360, height: 640 },
    { width: 1280, height: 800 },
    { width: 1920, height: 950 },
  ])("once it has confirmed the app, the card says so under Byt autentiseringsapp, which has the focus, and both stand in the window: $width x $height", async ({ width, height }) => {
    await page.viewport(width, height);
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    placeLow(confirm().element());
    await userEvent.click(confirm());
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    await expect.poll(() => inWindow(change().element(), RING)).toBe(true);
    expect(inWindow(status(DONE).element())).toBe(true);
    expect(notice(DONE).elements()).toHaveLength(1);
    // It is over at the next press.
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(DONE);
  });

  it("takes a pasted code whole, without what stands between its digits, as another app copies it (X4's half)", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    // Any field that shows its text, to copy from.
    const from = field("Nuvarande lösenord");
    await userEvent.click(button("Visa lösenord").first());
    await userEvent.fill(from, ` ${CODE.slice(0, 3)}-${CODE.slice(3)} `);
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await takeClipboard();
    await userEvent.copy();
    await userEvent.click(code());
    await userEvent.paste();
    await expect.element(code()).toHaveValue(CODE);
  });

  it("goes with Bekräfta too", async () => {
    const { client, confirmTotp } = securityServer();
    await showSecurity(client());
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    await userEvent.click(confirm());
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    expect(confirmTotp).toHaveBeenCalledTimes(1);
  });

  it.each(["", "12345"])("with fewer than six digits says so on Kod, and is not sent: %j", async (typed) => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(refusal(503, "server-busy", DETAIL));
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    await expect.poll(atTop).toEqual(["Servern är upptagen just nu. Vänta en stund och försök igen."]);
    await userEvent.fill(code(), typed);
    await userEvent.click(confirm());
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    await expect.element(code()).toHaveFocus();
    // What the try before it said is over.
    expect(atTop()).toEqual([]);
    expect(confirmTotp).toHaveBeenCalledTimes(1);
  });

  it("that is wrong, after one that was too short, says that it is wrong, not that digits are missing", async () => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(wrongCode());
    await showSecurity(client());
    await asks();
    await shows();
    await confirms("12345");
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    await confirms(WRONG_CODE);
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    expect(confirmTotp.mock.calls.map(([body]) => body)).toEqual([{ code: WRONG_CODE }]);
  });

  it("that is wrong says so on Kod, which has the focus, the secret stays, and the right one then sends the same change with its key", async () => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(wrongCode());
    await showSecurity(client());
    await asks();
    await shows();
    await userEvent.fill(code(), WRONG_CODE);
    await userEvent.click(confirm());
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await expect.element(code()).toHaveFocus();
    expect(atTop()).toEqual([]);
    expect(onPage()).not.toContain(DETAIL);
    await expect.element(card(CARD).getByText(GROUPED_KEY, { exact: true })).toBeVisible();
    await confirms();
    await expect.element(notice(DONE)).toBeVisible();
    expect(confirmTotp.mock.calls.map(([body]) => body)).toEqual([{ code: WRONG_CODE }, { code: CODE }]);
    expect(new Set(keysOf(confirmTotp)).size).toBe(1);
  });

  it("takes no other while one is checked, and Bekräfta is busy", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms(WRONG_CODE);
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    await userEvent.keyboard("{Backspace}9");
    await expect.element(code()).toHaveValue(WRONG_CODE);
    out.answer().reject(wrongCode());
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await userEvent.keyboard("{Backspace}5");
    await expect.element(code()).toHaveValue(CODE);
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ])("%i %s says so over the field in the page's own words, with the focus on it (X3's half)", async (status, refusedWith, words) => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(refusal(status, refusedWith, DETAIL));
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    await expect.poll(atTop).toEqual([words]);
    expect(document.activeElement?.textContent).toBe(words);
    await expect.element(code()).toHaveAttribute("aria-invalid", "false");
  });

  it("while the server works on an earlier try, a status says so, and the code goes again", async () => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(refusal(409, "idempotency-key-in-use", DETAIL));
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    const waits = status("Ändringen pågår redan. Vänta en stund.");
    await expect.element(waits).toBeVisible();
    // A screen reader reads it also behind another card's dialog.
    await expect.element(waits).toHaveAttribute("aria-live", "polite");
    await expect.element(notice(DONE)).toBeVisible();
    expect(new Set(keysOf(confirmTotp)).size).toBe(1);
    expect(confirmTotp).toHaveBeenCalledTimes(2);
  });

  it("leaves the focus where the person has gone while it is checked: a wrong one, a failure and the right one", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    const elsewhere = field("Nuvarande lösenord");
    for (const [answer, said] of [
      [() => { out.answer().reject(wrongCode()); }, () => expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.")],
      [() => { out.answer().reject(refusal(500, "internal-error", DETAIL)); }, () => expect.element(retry()).toBeVisible()],
      [() => { out.answer().resolve(undefined); }, () => expect.element(notice(DONE)).toBeVisible()],
    ] as const) {
      await confirms();
      await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
      await userEvent.click(elsewhere);
      answer();
      await said();
      await expect.element(elsewhere).toHaveFocus();
    }
    await expect.element(change()).toBeVisible();
  });

  it("brings the focus along from what goes with the view, such as Kopiera", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    focus(copy());
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
  });

  it("that gets no answer says that either app may count, and Försök igen, which stays while it runs, sends it again with its key (V4's half)", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    out.answer().reject(refusal(500, "internal-error", DETAIL));
    const said = t("outside.server-failed-then", { what: UNSURE });
    await expect.poll(() => atTop().join("")).toContain(said);
    // The view does not say that the old app works beside it, which nobody knows.
    expect(card(CARD).element().textContent).not.toContain(OLD_WORKS);
    await userEvent.click(retry());
    await expect.element(retry()).toHaveAttribute("aria-busy", "true");
    await expect.element(retry()).toHaveFocus();
    expect(atTop().join("")).toContain(said);
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    expect(out.keys).toHaveLength(2);
    expect(new Set(out.keys).size).toBe(1);
  });
});

describe("a code that may have confirmed the app", () => {
  it("whose answer goes with the connection has no look but the offline bar's: the card says that either app may count, also once the browser is online again, until an answer tells", async () => {
    const { client, confirmTotp } = securityServer();
    const next = deferred<undefined>();
    confirmTotp.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    }).mockReturnValueOnce(next.promise);
    await showSecurity(client());
    await asks();
    await shows();
    placeLow(confirm().element());
    await confirms();
    await expect.element(confirm()).toHaveAccessibleDescription("Kräver anslutning");
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(status(UNSURE)).toHaveAttribute("aria-live", "polite");
    expect(card(CARD).element().textContent).not.toContain(OLD_WORKS);
    expect(atTop()).toEqual([]);
    expect(notice(UNSURE).elements()).toHaveLength(1);
    // The field with the focus, its buttons and the text all stand in the window.
    await expect.element(code()).toHaveFocus();
    await expect.poll(() => inWindow(status(UNSURE).element())).toBe(true);
    expect(inWindow(code().element(), RING)).toBe(true);
    goOnline();
    await expect.element(confirm()).not.toHaveAttribute("aria-disabled");
    await expect.element(status(UNSURE)).toBeVisible();
    // While it runs again nobody knows yet.
    await userEvent.click(confirm());
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    // The server looks for the key's answer first, so a refusal tells that the first try made nothing.
    next.reject(wrongCode());
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    expect(card(CARD).element().textContent).toContain(OLD_WORKS);
    expect(new Set(keysOf(confirmTotp)).size).toBe(1);
  });

  it("is said still when the next one has too few digits, though the look of the failure has gone", async () => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL));
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    await expect.poll(() => atTop().join("")).toContain(UNSURE);
    // The look says it, and the card does not say it once more.
    expect(status(UNSURE).elements()).toEqual([]);
    await confirms("12345");
    await expect.element(code()).toHaveAccessibleDescription("Ange koden med sex siffror.");
    expect(atTop()).toEqual([]);
    await expect.element(status(UNSURE)).toBeVisible();
    await confirms();
    await expect.element(status(DONE)).toBeVisible();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    expect(confirmTotp).toHaveBeenCalledTimes(2);
  });

  it("Enter twice in Kod, the second time once the app is confirmed, leaves the success on the card and opens no dialog; a later press opens it", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    // The time stands still, so a slow computer does not make the second one a press of its own.
    const now = performance.now();
    const clock = vi.spyOn(performance, "now").mockReturnValue(now);
    out.answer().resolve(undefined);
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(dialog().elements()).toEqual([]);
    await expect.element(status(DONE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    clock.mockReturnValue(now + 701);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(DONE);
  });
});

describe("Avbryt on the secret", () => {
  it("pressed twice with Enter, after a code that got no answer, leaves what the card says of it, and opens no dialog", async () => {
    await showSecurity(securityServer().client({ confirmTotp: () => Promise.reject(dropped()) }));
    await asks();
    await shows();
    await confirms();
    await expect.element(retry()).toBeVisible();
    focus(cancel());
    vi.spyOn(performance, "now").mockReturnValue(performance.now());
    await userEvent.keyboard("{Enter}");
    await expect.element(change()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(dialog().elements()).toEqual([]);
    await expect.element(status(UNSURE)).toBeVisible();
  });

  it("sends nothing, takes the secret from the page, and gives the focus to Byt autentiseringsapp, which starts again with another key and another secret", async () => {
    const { client, enrolTotp, confirmTotp } = securityServer();
    await showSecurity(client());
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    await userEvent.click(cancel());
    await expect.element(change()).toHaveFocus();
    await expect.element(card(CARD).getByText(INTRO, { exact: true })).toBeVisible();
    expectGone();
    expect(confirmTotp).not.toHaveBeenCalled();
    await asks();
    await shows();
    await expect.element(card(CARD).getByText("ANOT HERM ADEU PKEY ANOT HERM ADEU PKEY", { exact: true })).toBeVisible();
    await expect.element(code()).toHaveValue("");
    expect(new Set(keysOf(enrolTotp)).size).toBe(2);
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
  });

  it("while a code is checked closes it too: the success is announced still, and Byt autentiseringsapp is busy until then", async () => {
    const out = held<undefined>();
    const { client, getMe } = securityServer();
    await showSecurity(client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    await userEvent.click(cancel());
    await expect.element(change()).toHaveFocus();
    await expect.element(change()).toHaveAttribute("aria-busy", "true");
    const reads = getMe.mock.calls.length;
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(change()).not.toHaveAttribute("aria-busy");
    await expect.element(change()).toHaveFocus();
    await expect.poll(() => getMe.mock.calls.length).toBe(reads + 1);
  });

  it("while a code is checked leaves the focus where the person has gone since, as the success is announced", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    await userEvent.click(cancel());
    await expect.element(change()).toHaveFocus();
    const elsewhere = field("Nuvarande lösenord");
    await userEvent.click(elsewhere);
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await expect.element(change()).not.toHaveAttribute("aria-busy");
    await expect.element(elsewhere).toHaveFocus();
  });

  it("while a code is checked, which is then refused, says nothing: the old app counts", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms(WRONG_CODE);
    await userEvent.click(cancel());
    await expect.element(change()).toHaveAttribute("aria-busy", "true");
    out.answer().reject(wrongCode());
    await expect.element(change()).not.toHaveAttribute("aria-busy");
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
  });

  it.each<readonly [string, "before" | "after"]>([
    ["after a code that got no answer", "before"],
    ["while a code is checked that then gets no answer", "after"],
  ])("%s says that either app may count, so the person removes neither", async (_, order) => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_code, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    if (order === "before") {
      out.answer().reject(dropped());
      await expect.element(retry()).toBeVisible();
      expect(notice(UNSURE).elements()).toEqual([]);
      await userEvent.click(cancel());
    } else {
      await userEvent.click(cancel());
      await expect.element(change()).toHaveFocus();
      expect(notice(UNSURE).elements()).toEqual([]);
      out.answer().reject(dropped());
    }
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    await expect.poll(() => inWindow(change().element(), RING)).toBe(true);
    expect(inWindow(status(UNSURE).element())).toBe(true);
    expect(notice(UNSURE).elements()).toHaveLength(1);
  });

  it.each([
    [360, 640],
    [1280, 800],
  ])("the card says it under Byt autentiseringsapp, inside a window of %i x %i, and it goes only while the dialog of the next press is open", async (width, height) => {
    await page.viewport(width, height);
    await showSecurity(securityServer().client({ confirmTotp: () => Promise.reject(dropped()) }));
    await asks();
    await shows();
    await confirms();
    await expect.element(retry()).toBeVisible();
    placeLow(cancel().element());
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    await expect.poll(() => inWindow(change().element(), RING)).toBe(true);
    expect(inWindow(status(UNSURE).element())).toBe(true);
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    // It is as uncertain as before for a person who closes the dialog.
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(status(UNSURE)).toBeVisible();
  });

  it("after a code that got no answer, whose next try is refused, says nothing: the server would have told that the first one was made, so the old app counts", async () => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(wrongCode());
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    await userEvent.click(retry());
    await expect.element(code()).toHaveAccessibleDescription("Koden stämmer inte.");
    await userEvent.click(cancel());
    await expect.element(change()).toHaveFocus();
    await aWhile();
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
  });

  it.each([
    ["is wrong", wrongCode],
    ["meets too many tries", () => refusal(429, "too-many-attempts", DETAIL)],
  ])("a person who goes to another section while a code is checked that %s is told there that the old app still counts", async (_, refused) => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_code, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms(WRONG_CODE);
    await expect.poll(() => out.keys).toHaveLength(1);
    await toAbout();
    expect(allStatuses()).toBe("");
    out.answer().reject(refused());
    await expect.element(notice(NOT_MADE)).toBeVisible();
    expect(allStatuses()).toBe(NOT_MADE);
    expect(onPage()).not.toContain(DETAIL);
  });

  it("so does another section, for a person who leaves after a code that got no answer", async () => {
    await showSecurity(securityServer().client({ confirmTotp: () => Promise.reject(dropped()) }));
    await asks();
    await shows();
    await confirms();
    await expect.element(retry()).toBeVisible();
    await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toHaveFocus();
    await expect.element(notice(UNSURE)).toBeVisible();
    expectGone();
  });
});

describe("a person who has left Hantera NortFox ID while a code is checked", () => {
  /** A code is on its way as the person leaves. */
  async function leaves(client: Partial<Operations> = {}) {
    const out = held<undefined>();
    const app = await showSecurity(securityServer().client({ ...BESIDE_THE_PROFILE, confirmTotp: (_code, options) => out.call(options), ...client }));
    await asks();
    await shows();
    await confirms(WRONG_CODE);
    await expect.poll(() => out.keys).toHaveLength(1);
    await leavesProfile();
    return { ...app, out };
  }

  it.each([
    ["is wrong", wrongCode],
    ["meets too many tries", () => refusal(429, "too-many-attempts", DETAIL)],
    ["finds a busy server", () => refusal(503, "server-busy", DETAIL)],
  ])("that %s reads in the card that the old app still counts, once they are back, until they go to another section", async (_, refused) => {
    const { out } = await leaves();
    out.answer().reject(refused());
    await aWhile();
    expect(document.body.textContent).not.toContain(NOT_MADE);
    await comesBack();
    await expect.element(status(NOT_MADE)).toBeVisible();
    expect(allStatuses()).toBe(NOT_MADE);
    expect(onPage()).not.toContain(DETAIL);
    await toAbout();
    await toSecurity();
    expect(allStatuses()).toBe("");
  });

  it("reads it no more after the next press on Byt autentiseringsapp", async () => {
    const { out } = await leaves();
    out.answer().reject(wrongCode());
    await comesBack();
    await expect.element(status(NOT_MADE)).toBeVisible();
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    expect(allStatuses()).toBe("");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(allStatuses()).toBe("");
  });

  it("reads it in the card also when they are back before the answer comes", async () => {
    const { out } = await leaves();
    await comesBack();
    expect(allStatuses()).toBe("");
    out.answer().reject(wrongCode());
    await expect.element(status(NOT_MADE)).toBeVisible();
    expect(allStatuses()).toBe(NOT_MADE);
  });

  it("which is right, reads that the new app counts", async () => {
    const { out } = await leaves();
    out.answer().resolve(undefined);
    await comesBack();
    await expect.element(status(DONE)).toBeVisible();
    expect(allStatuses()).toBe(DONE);
  });

  it("and has then signed in again, or is another person, reads nothing of it", async () => {
    const { out, shown } = await leaves();
    out.answer().reject(wrongCode());
    await aWhile();
    await shown.unmount();
    for (const session of [ANOTHER_IN_COMPANY, SESSION]) {
      const again = await showSecurity(securityServer(session).client());
      await aWhile();
      expect(allStatuses(), session.user.name).toBe("");
      await again.shown.unmount();
    }
  });

  it.each([
    ["there", false],
    ["gone too", true],
  ])("and sent another code before the first was refused, reads that it is uncertain once the second got no answer, with the card %s", async (_, gone) => {
    const [first, second] = [deferred<undefined>(), deferred<undefined>()];
    const server = securityServer();
    server.confirmTotp.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await showSecurity(server.client(BESIDE_THE_PROFILE));
    for (const sent of [1, 2]) {
      await asks();
      await shows();
      await confirms(WRONG_CODE);
      await expect.poll(() => server.confirmTotp.mock.calls.length).toBe(sent);
      await leavesProfile();
      if (sent === 1 || !gone) {
        await comesBack();
      }
    }
    first.reject(wrongCode());
    await aWhile();
    second.reject(dropped());
    await aWhile();
    if (gone) {
      await comesBack();
    }
    await expect.element(status(UNSURE)).toBeVisible();
    expect(allStatuses()).toBe(UNSURE);
  });
});

describe("a person who starts again after a confirmation that got no answer", () => {
  /** Nothing on the page says that the old app works. */
  const expectNoPromise = () => {
    for (const promise of [OLD_WORKS, NOT_MADE]) {
      expect(document.body.textContent).not.toContain(promise);
    }
  };
  /** A confirmation gets no answer, and the person gives up on it. */
  async function losesConfirmation(server: ReturnType<typeof securityServer>) {
    server.confirmTotp.mockRejectedValueOnce(dropped());
    await showSecurity(server.client());
    await asks();
    await shows();
    await confirms();
    await expect.element(retry()).toBeVisible();
    expectNoPromise();
  }

  it("reads nowhere that the old app works, whatever becomes of the next secret, until a confirmation has its answer", async () => {
    const server = securityServer();
    await losesConfirmation(server);
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    // The next secret's answer is lost.
    server.enrolTotp.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL)).mockRejectedValueOnce(refusal(409, "answer-shown-once", DETAIL));
    await asks();
    await expect.element(page.getByRole("dialog").getByRole("alert").getByText(t("outside.server-failed-then", { what: UNSURE }), { exact: true })).toBeVisible();
    expectNoPromise();
    await userEvent.click(retry());
    await expect.element(card(CARD).getByRole("alert")).toHaveTextContent(LOST_UNSURE);
    await expect.element(card(CARD).getByRole("alert")).toHaveFocus();
    await expect.element(status(UNSURE)).toBeVisible();
    expectNoPromise();
    // The one after it shows.
    await asks();
    await shows();
    await expect.element(card(CARD).getByText(UNSURE, { exact: true })).toBeVisible();
    expect(allStatuses()).toBe("");
    expectNoPromise();
    await userEvent.click(cancel());
    await expect.element(status(UNSURE)).toBeVisible();
    await expect.element(change()).toHaveFocus();
    // A confirmation that has its answer ends it.
    await asks();
    await shows();
    await confirms();
    await expect.element(status(DONE)).toBeVisible();
    expect(allStatuses()).toBe(DONE);
    await asks();
    await shows();
    await expect.element(card(CARD).getByText(OLD_WORKS, { exact: true })).toBeVisible();
    expect(document.body.textContent).not.toContain(UNSURE);
  });

  it("by way of another section, and once they have signed in again in the tab, reads the same; another person does not", async () => {
    const server = securityServer();
    server.confirmTotp.mockRejectedValueOnce(dropped());
    const { shown } = await showSecurity(server.client());
    await asks();
    await shows();
    await confirms();
    await expect.element(retry()).toBeVisible();
    await toAbout();
    await expect.element(notice(UNSURE)).toBeVisible();
    await toSecurity();
    await expect.element(status(UNSURE)).toBeVisible();
    expect(allStatuses()).toBe(UNSURE);
    await asks();
    await shows();
    await expect.element(card(CARD).getByText(UNSURE, { exact: true })).toBeVisible();
    expectNoPromise();
    await shown.unmount();
    const another = await showSecurity(securityServer(ANOTHER_IN_COMPANY).client());
    expect(allStatuses()).toBe("");
    await asks();
    await shows();
    await expect.element(card(CARD).getByText(OLD_WORKS, { exact: true })).toBeVisible();
    await another.shown.unmount();
    await showSecurity(securityServer().client());
    await expect.element(status(UNSURE)).toBeVisible();
  });

  it("and who goes to another section while the next code is checked, which is then refused, is told there that it is uncertain", async () => {
    const server = securityServer();
    await losesConfirmation(server);
    await userEvent.click(cancel());
    await asks();
    await shows();
    const next = deferred<undefined>();
    server.confirmTotp.mockReturnValueOnce(next.promise);
    await confirms(WRONG_CODE);
    await expect.element(confirm()).toHaveAttribute("aria-busy", "true");
    await toAbout();
    expect(allStatuses()).toBe("");
    next.reject(wrongCode());
    await expect.element(notice(UNSURE)).toBeVisible();
    expectNoPromise();
  });

  it("who is back on Säkerhet from another section as the confirmation ends without an answer is told in the card, and not in the page's notice too; a late answer ends it", async () => {
    const out = held<undefined>();
    await showSecurity(securityServer().client({ confirmTotp: (_code, options) => out.call(options) }));
    await asks();
    await shows();
    await confirms();
    await expect.poll(() => out.keys).toHaveLength(1);
    await toAbout();
    await toSecurity();
    out.answer().reject(dropped());
    await expect.element(status(UNSURE)).toBeVisible();
    await aWhile();
    expect(allStatuses()).toBe(UNSURE);
    await asks();
    await shows();
    await confirms();
    await expect.poll(() => out.keys).toHaveLength(2);
    await toAbout();
    out.answer().resolve(undefined);
    await expect.element(notice(DONE)).toBeVisible();
    await toSecurity();
    await aWhile();
    expect(allStatuses()).toBe("");
  });
});

describe("a secret whose answer is lost (O6's half)", () => {
  /** The first try gets no answer, and the next one hears that the server has given it. */
  function losing() {
    const server = securityServer();
    server.enrolTotp.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL)).mockRejectedValueOnce(refusal(409, "answer-shown-once", DETAIL));
    return server;
  }

  it("the dialog says that the old app still counts, and Försök igen, which hears that the answer was given, closes it: the card says so, with the focus, and starts again with a new key and a new verification", async () => {
    const { client, enrolTotp } = losing();
    await showSecurity(client());
    await asks();
    await expect.element(page.getByRole("dialog").getByRole("alert").getByText(t("outside.server-failed-then", { what: NOT_MADE }), { exact: true })).toBeVisible();
    await userEvent.click(retry());
    await expect.element(dialog()).not.toBeInTheDocument();
    const said = card(CARD).getByRole("alert");
    await expect.element(said).toHaveTextContent(LOST);
    await expect.element(said).toHaveFocus();
    expect(onPage()).not.toContain(DETAIL);
    expect(qrCode().elements()).toEqual([]);
    expect(new Set(keysOf(enrolTotp)).size).toBe(1);
    // A press starts a new change, which asks for the password again, and what was said is over.
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).toHaveValue("");
    await verify();
    await shows();
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
    expect(keysOf(enrolTotp)[2]).not.toBe(keysOf(enrolTotp)[0]);
    expect(enrolTotp.mock.calls[2]?.[0]).toEqual({ verification: { password: PASSWORD } });
  });

  it("what the card says of it is over at the next press, also for a person who closes that dialog: the focus is then on Byt autentiseringsapp", async () => {
    await showSecurity(losing().client());
    await asks();
    await userEvent.click(retry());
    await expect.element(card(CARD).getByRole("alert")).toHaveFocus();
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(change()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(LOST);
  });

  it("an answer that comes once the person has closed the dialog is not shown, and Byt autentiseringsapp is busy until it has come, so two secrets are never on their way at once", async () => {
    const late = watchedLater<TotpEnrolment>(() => ({ otpauthUri: URI }));
    const server = securityServer();
    let calls = 0;
    await showSecurity(server.client({
      enrolTotp: () => {
        calls += 1;
        return late.call();
      },
    }));
    await asks();
    await expect.poll(() => calls).toBe(1);
    // While the dialog is open its own button is the busy one, and not the card's behind it.
    await expect.element(button("Verifiera")).toHaveAttribute("aria-busy", "true");
    await expect.element(page.getByRole("button", { name: CHANGE, exact: true, includeHidden: true })).not.toHaveAttribute("aria-busy");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(change()).toHaveFocus();
    await expect.element(change()).toHaveAttribute("aria-busy", "true");
    await userEvent.keyboard("{Enter}");
    late.answer();
    await expect.element(change()).not.toHaveAttribute("aria-busy");
    await aWhile();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(qrCode().elements()).toEqual([]);
    expectGone();
    expect(calls).toBe(1);
    await userEvent.click(change());
    await expect.element(password()).toHaveFocus();
  });
});

describe("what the page keeps of the secret (O1, O3 and O5's halves)", () => {
  it("is in no storage, no history and no address while it shows and once it is confirmed (plan 2.17)", async () => {
    await renderAppInHistory(securityServer().client(), "/me/security");
    await expect.element(card(CARD)).toBeVisible();
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    const secrets = [URI, KEYS[0], GROUPED_KEY, CODE, PASSWORD];
    for (const secret of secrets) {
      await expectNowhere(secret);
      expect(location.href).not.toContain(secret);
    }
    await userEvent.keyboard("{Enter}");
    await expect.element(notice(DONE)).toBeVisible();
    for (const secret of secrets) {
      await expectNowhere(secret);
      expect(location.href).not.toContain(secret);
    }
    expectGone();
  });

  it("goes from the page as the browser leaves it, in the event itself, since the browser may keep it for Back", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    leavePage();
    expectGone();
    expect(onPage()).not.toContain(CODE);
    // Shown again, the page has the card as it was before.
    await expect.element(change()).toBeVisible();
  });

  it("goes with the section, and does not come back with it", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
    await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toHaveFocus();
    expectGone();
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    await expect.element(change()).toBeVisible();
    expectGone();
  });

  it("goes with the session: a 401, as after a new password in another browser, shows the login page and keeps nothing", async () => {
    const { client, confirmTotp } = securityServer();
    confirmTotp.mockRejectedValueOnce(SIGNED_OUT());
    await showSecurity(client());
    await asks();
    await shows();
    await confirms();
    await expect.element(button(t("login.submit"))).toBeVisible();
    expectGone();
  });

  /** Goes to Säkerhet from another section, in the browser's own history, so its Back leaves the section. */
  async function fromAnotherSection(client: Operations) {
    await renderAppInHistory(client, "/me/about");
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    await expect.element(card(CARD)).toBeVisible();
  }
  const logsOut = async () => {
    await userEvent.click(button("Logga ut"));
    await expect.element(button(t("login.submit"))).toBeVisible();
  };
  const goesBack = async () => {
    history.back();
    await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toBeVisible();
  };

  it.each<readonly [string, () => Promise<void>]>([
    ["Avbryt", async () => {
      await userEvent.click(cancel());
      await expect.element(change()).toHaveFocus();
    }],
    ["the code that confirms it", async () => {
      await confirms();
      await expect.element(notice(DONE)).toBeVisible();
    }],
    ["a move to another section", goesBack],
    ["the logout", logsOut],
  ])("is in the tab's memory while it shows, and not after %s", async (_, closes) => {
    const made = watched<TotpEnrolment>(() => ({ otpauthUri: URI }));
    await fromAnotherSection(securityServer().client({ enrolTotp: made.call, logout: () => Promise.resolve() }));
    await asks();
    await shows();
    expect(await made.alive()).toBe(1);
    await closes();
    await expect.poll(made.alive).toBe(0);
    expectGone();
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["a move to another section", goesBack],
    ["the logout", logsOut],
  ])("is not in the tab's memory after %s while a code is checked, before that has its answer", async (_, leaves) => {
    const made = watched<TotpEnrolment>(() => ({ otpauthUri: URI }));
    const out = held<undefined>();
    await fromAnotherSection(securityServer().client({ enrolTotp: made.call, confirmTotp: (_code, options) => out.call(options), logout: () => Promise.resolve() }));
    await asks();
    await shows();
    await confirms();
    await expect.poll(() => out.keys).toHaveLength(1);
    expect(await made.alive()).toBe(1);
    await leaves();
    await expect.poll(made.alive).toBe(0);
    expectGone();
    out.answer().reject(wrongCode());
  });

  it("goes from the tab's memory as the browser leaves the page, which nothing draws again while the browser keeps it", async () => {
    const made = watched<TotpEnrolment>(() => ({ otpauthUri: URI }));
    await showSecurity(securityServer().client({ enrolTotp: made.call }));
    await asks();
    await shows();
    await userEvent.fill(code(), CODE);
    expect(await made.alive()).toBe(1);
    leavePage();
    expect(await made.alive()).toBe(0);
    expect([URI, KEYS[0], GROUPED_KEY, CODE].map(heldByReact)).toEqual([[], [], [], []]);
  });

  it("leaves the tab's memory with the elements that showed it as the browser leaves the page while the session cannot be read, though the page gives the focus back to what had it once it shows again", async () => {
    const server = securityServer(SESSION_IN_COMPANY);
    await showSecurity(server.client());
    await asks();
    await expect.poll(() => document.activeElement?.textContent).toBe(ADD);
    // The element that has the focus, in the view, not given to expect.element (test/in-memory.ts).
    const kept = watchedElement(() => document.activeElement ?? document.body);
    server.getSession.mockImplementation(() => Promise.reject(refusal(500, "internal-error", DETAIL)));
    anotherTabTells("company");
    await expect.element(page.getByRole("alert").filter({ hasText: t("app.session-failed") })).toBeVisible();
    expect(await kept()).toBe(true);
    leavePage();
    await expect.poll(kept).toBe(false);
  });

  it.each<readonly [string, () => Promise<void> | boolean]>([
    ["the browser leaves the page", leavePage],
    ["the code has confirmed it, with Enter", async () => {
      await userEvent.keyboard("{Enter}");
      await expect.element(status(DONE)).toBeVisible();
    }],
    ["a move to another section", goesBack],
  ])("leaves the tab's memory with the elements that showed it, though the focus was in Kod, which React keeps until the focus moves: %s", async (_, closes) => {
    await renderAppInHistory(securityServer().client(), "/me/about");
    await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
    // Neither the card nor its view is given to expect.element, which keeps it until the test ends (test/in-memory.ts).
    await expect.poll(() => change().elements()).toHaveLength(1);
    await asks();
    await expect.poll(() => document.activeElement?.textContent).toBe(ADD);
    await userEvent.fill(code(), CODE);
    const inView = (what: string) => {
      const found = [...document.querySelectorAll(what)].find(({ textContent }) => what !== "p" || textContent === GROUPED_KEY);
      if (found === undefined) {
        throw new Error(`The view has no ${what}.`);
      }
      return found;
    };
    const kept = ["p", "svg[role=img]"].map((what) => watchedElement(() => inView(what)));
    const alive = () => Promise.all(kept.map((one) => one()));
    expect(await alive()).toEqual([true, true]);
    await closes();
    await expect.poll(alive).toEqual([false, false]);
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["the dialog has closed", async () => {
      await userEvent.keyboard("{Escape}");
      await expect.element(dialog()).not.toBeInTheDocument();
    }],
    ["the section has changed", goesBack],
    ["the person has logged out", async () => {
      await userEvent.keyboard("{Escape}");
      await expect.element(dialog()).not.toBeInTheDocument();
      await logsOut();
    }],
  ])("never gets into the tab's memory when its answer comes once %s", async (_, leaves) => {
    const late = watchedLater<TotpEnrolment>(() => ({ otpauthUri: URI }));
    let sent = false;
    await fromAnotherSection(securityServer().client({
      enrolTotp: () => {
        sent = true;
        return late.call();
      },
      logout: () => Promise.resolve(),
    }));
    await asks();
    await expect.poll(() => sent).toBe(true);
    await leaves();
    late.answer();
    await aWhile();
    // At once: nothing has to render before it goes.
    expect(await late.alive()).toBe(0);
    expectGone();
  });

  it("nor when its answer comes in the moment that the section goes", async () => {
    const late = watchedLater<TotpEnrolment>(() => ({ otpauthUri: URI }));
    let sent = false;
    await fromAnotherSection(securityServer().client({
      enrolTotp: () => {
        sent = true;
        return late.call();
      },
    }));
    await asks();
    await expect.poll(() => sent).toBe(true);
    // As the card leaves the document, before anything else runs on the page.
    const watcher = new MutationObserver(() => {
      if (change().elements().length === 0) {
        watcher.disconnect();
        late.answer();
      }
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    await goesBack();
    await aWhile();
    expect(await late.alive()).toBe(0);
  });
});

describe("a file of the app that fails while the secret shows", () => {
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

  it("reloads the page only once the view has closed: a reload would not bring the secret back", async () => {
    const reload = vi.spyOn(reloading, "reload").mockImplementation(() => undefined);
    const server = securityServer();
    await showSecurity(server.client());
    await asks();
    await shows();
    server.becomes({ ...server.me(), user: { ...server.me().user, language: "en" } });
    window.dispatchEvent(new Event("focus"));
    await expect.poll(() => failing.mock.calls.length).toBeGreaterThan(0);
    await aWhile();
    expect(reload).not.toHaveBeenCalled();
    await userEvent.click(cancel());
    await expect.poll(() => reload.mock.calls.length).toBe(1);
  });
});
