// SPDX-License-Identifier: AGPL-3.0-only

// Återställning, the fourth card of Säkerhet (issue #148, S4 and S6, and its
// halves of V1, V2, V4, O1, O3, O5, O6 and X3 to X5; docs/design/screens/
// profile.md, section 2). After the password the new recovery code shows
// once, in a dialog that closes only when the person has said that the code
// is saved: the old one stopped working as the new one was made. The code is
// in the page's memory for as long as its dialog is open, and an answer that
// comes once the person has gone never gets there. Its file has tests of its
// own (code-file.browser.test.tsx). The people, the passwords and the codes
// are made up, with the test values of scripts/fixtures/test-values.txt.

import type { Operations, RecoveryCode, Session } from "@nortfox/client";
import type { en } from "@nortfox/i18n/en";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ANOTHER_IN_COMPANY, SESSION, SESSION_IN_B, SESSION_IN_COMPANY, SIGNED_OUT, refusal } from "../../../test/fake-client.ts";
import { setDefaultFontSize } from "../../../test/font-size.ts";
import { held } from "../../../test/held.ts";
import { holdIdleClock } from "../../../test/idle-clock.ts";
import { heldByReact, watched, watchedElement, watchedLater } from "../../../test/in-memory.ts";
import { RING, inWindow, placeLow } from "../../../test/in-window.ts";
import { expectNowhere } from "../../../test/nowhere.ts";
import { dropped, goOffline, goOnline } from "../../../test/online.ts";
import { PASSWORD, button, cancel, dialog, field, notice, password, verify } from "../../../test/personal-rows.ts";
import { BESIDE_THE_PROFILE, ME_TEXTS, anotherTabTells } from "../../../test/profile.ts";
import { renderAppInHistory } from "../../../test/render-app.tsx";
import { CODES, card, securityServer, showSecurity } from "../../../test/security-cards.ts";
import { clickAt, placeIn } from "../../../test/still-press.ts";
import { renderInLanguage } from "../../../test/texts.tsx";
import { textsToTranslate } from "../../../test/translation.ts";
import { CHUNK_FLAG, forgetReload, pageLoad, reloading } from "../../app/chunk-reload.tsx";
import { englishFile } from "../../app/texts.tsx";
import type { SecretBox } from "../shared/secret-views.ts";
import { forgetNotes } from "./notes.ts";
import { RecoveryDialog } from "./recovery-dialog.tsx";

const { t } = ME_TEXTS.sv;

const CARD = "Återställning";
const INTRO = "Med en återställningskod kan du byta personlig e-post eller mobilnummer utan att vara inloggad. En ny kod ersätter den gamla.";
const MAKE = "Skapa en ny återställningskod";
const ONCE = "Koden visas bara nu. Ingen kan visa den igen, inte heller vi.";
const IMPORTANT = "Viktig att spara!";
const TIP =
  "Tips: Spara den på ett säkert ställe där du lätt kan hitta den i framtiden som till exempel i en lösenordshanterare, onlinelagring eller skriv ut och lägg där du har andra viktiga papper.";
const SAVED = "Jag bekräftar att jag sparar denna kod på en säker plats där jag kan hitta den senare om jag behöver den för att återställa mitt konto i framtiden.";
const NOT_SAVED = "Bekräfta att du har sparat koden.";
const LOCKED = "Ditt NortFox ID har ett personnummer, och då gäller ingen återställningskod.";
const LOST = "Koden kan inte visas igen. Den har redan ersatt den gamla, så du behöver en ny. Välj Skapa en ny återställningskod.";
const UNSURE = "Den gamla återställningskoden kan ha slutat gälla. Skapa en ny, så att du har en som gäller.";
const UNSAVED = "Den gamla återställningskoden gäller inte längre. Har du inte sparat den nya, skapa en till.";
const PIN = "19900101-2385";
const DETAIL = "Made-up detail of the server.";
const CODE = CODES[0];

const make = () => button(MAKE);
const codeDialog = () => page.getByRole("dialog", { name: "Återställningskod", exact: true });
const heading = () => codeDialog().getByRole("heading", { level: 2, name: "Återställningskod", exact: true });
const box = () => codeDialog().getByRole("checkbox", { name: SAVED, exact: true });
const back = () => codeDialog().getByRole("button", { name: "Tillbaka", exact: true });
const goOn = () => codeDialog().getByRole("button", { name: "Fortsätt", exact: true });
const locked = () => card(CARD).getByText(LOCKED, { exact: true });
const retry = () => page.getByRole("button", { name: t("outside.retry"), exact: true });
/** What the card says of a code that may have been made. */
const unsure = () => card(CARD).getByRole("status").filter({ hasText: UNSURE });
/** What the card says of a code that went before the person had said that it was saved. */
const unsaved = () => card(CARD).getByRole("status").filter({ hasText: UNSAVED });
/** What every status of the page says. */
const allStatuses = () => page.getByRole("status").elements().map((one) => one.textContent).join("");
/** What the page and its fields hold. */
const onPage = () => [document.documentElement.outerHTML, ...[...document.querySelectorAll("input")].map(({ value }) => value)].join("\n");
const leavePage = () => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 100));
/** Longer than a dialog's fade. */
const faded = () => new Promise((resolve) => setTimeout(resolve, 400));
const wrongPassword = () => refusal(422, "verification-failed", DETAIL, { pointer: "/verification" });
const hasNumber = () => refusal(422, "personal-identity-number-set", DETAIL);
const pressBeside = () => userEvent.click(document.documentElement, { position: { x: 5, y: 5 }, force: true });
/** The keys of the calls for a new code. */
const keysOf = ({ createRecoveryCode }: ReturnType<typeof securityServer>) => createRecoveryCode.mock.calls.map(([, { idempotencyKey }]) => idempotencyKey);
const focus = (control: { readonly element: () => Element }) => {
  (control.element() as HTMLElement).focus();
};
const toAbout = async () => {
  await page.getByRole("link", { name: "Om NortFox ID", exact: true }).click();
  await expect.element(page.getByRole("heading", { level: 2, name: "Om NortFox ID", exact: true })).toHaveFocus();
};
const toSecurity = async () => {
  await page.getByRole("link", { name: "Säkerhet", exact: true }).click();
  await expect.element(card(CARD)).toBeVisible();
};

/** Presses the card's button, and gives the password in the dialog. */
async function asks(typed: string = PASSWORD) {
  await userEvent.click(make());
  await verify(typed);
}

/** The code's dialog shows, with the focus, once the one before it has gone. */
async function shows() {
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(heading()).toHaveFocus();
}

/** Ticks the box, and closes the dialog. */
async function closes() {
  await userEvent.click(box());
  await userEvent.click(goOn());
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
}

/** No code is on the page. */
function expectGone() {
  for (const code of CODES) {
    expect(onPage()).not.toContain(code);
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
  it("says what the code is for, with Skapa en ny återställningskod, and that no code is there to see", async () => {
    await showSecurity(securityServer().client());
    await expect.element(card(CARD).getByRole("heading", { level: 3, name: CARD, exact: true })).toBeVisible();
    await expect.element(card(CARD).getByText(INTRO, { exact: true })).toBeVisible();
    expect(card(CARD).getByRole("button").elements().map((one) => one.textContent)).toEqual([MAKE]);
    await expect.element(make()).not.toHaveAttribute("aria-disabled");
    expect((card(CARD).element() as HTMLElement).innerText.split("\n").filter((line) => line.trim() !== "")).toEqual([CARD, INTRO, MAKE]);
  });

  it("offline, Skapa en ny återställningskod says Kräver anslutning, and the dialog of a code that shows can still be closed", async () => {
    await showSecurity(securityServer().client());
    goOffline();
    await expect.element(make()).toHaveAccessibleDescription("Kräver anslutning");
    goOnline();
    await expect.element(make()).not.toHaveAttribute("aria-disabled");
    await asks();
    await shows();
    goOffline();
    await closes();
    expectGone();
  });
});

describe("with a personnummer", () => {
  it("the card is read-only, with its reason and the lock, and offers no code (S6)", async () => {
    await showSecurity(securityServer(SESSION, { personalIdentityNumber: PIN }).client());
    await expect.element(locked()).toBeVisible();
    expect(card(CARD).element().querySelectorAll("svg.lucide-lock[aria-hidden=true]")).toHaveLength(1);
    expect(card(CARD).element().querySelectorAll("button, input, a, [role=button], [tabindex='0']")).toHaveLength(0);
    expect(card(CARD).element().textContent).not.toContain(INTRO);
    // The number is Personuppgifter's to show.
    expect(onPage()).not.toContain(PIN);
  });

  it("that the server knows of and the page does not, the refusal closes the dialog and the card says the reason at once, with the focus, though the read of the person fails", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(hasNumber());
    await showSecurity(server.client());
    server.becomes({ ...server.me(), personalIdentityNumber: PIN });
    const reads = server.getMe.mock.calls.length;
    server.getMe.mockRejectedValue(refusal(500, "internal-error", DETAIL));
    await asks();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(locked()).toBeVisible();
    await expect.poll(() => document.activeElement?.textContent).toBe(LOCKED);
    expect(make().elements()).toEqual([]);
    expect(onPage()).not.toContain(DETAIL);
    await expect.poll(() => server.getMe.mock.calls.length).toBeGreaterThan(reads);
    await expect.element(locked()).toBeVisible();
  });

  it("that another tab adds while the button has the focus, the reason takes the focus", async () => {
    const server = securityServer();
    await showSecurity(server.client());
    focus(make());
    server.becomes({ ...server.me(), personalIdentityNumber: PIN });
    window.dispatchEvent(new Event("focus"));
    await expect.element(locked()).toBeVisible();
    await expect.poll(() => document.activeElement?.textContent).toBe(LOCKED);
  });

  it("that another tab adds while the code shows, the dialog stays with its code, and closes as ever: the focus is then on the reason", async () => {
    const server = securityServer();
    await showSecurity(server.client());
    await asks();
    await shows();
    server.becomes({ ...server.me(), personalIdentityNumber: PIN });
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByText(LOCKED, { exact: true })).toBeInTheDocument();
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await closes();
    await expect.poll(() => document.activeElement?.textContent).toBe(LOCKED);
  });
});

describe("the password before the code", () => {
  it("is all that the dialog asks for, and nothing goes before it is given", async () => {
    const { client, createRecoveryCode } = securityServer();
    await showSecurity(client());
    await userEvent.click(make());
    await expect.element(password()).toHaveFocus();
    expect([...document.querySelectorAll("[role=dialog] input")].map((one) => one.getAttribute("autocomplete"))).toEqual(["current-password"]);
    expect(createRecoveryCode).not.toHaveBeenCalled();
    await verify();
    await shows();
    expect(createRecoveryCode.mock.calls.map(([body]) => body)).toEqual([{ verification: { password: PASSWORD } }]);
  });

  it("a wrong one shows on Lösenord, no code shows, and the right one then sends the same change with its key (V1's half)", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(wrongPassword());
    await showSecurity(server.client());
    await asks("another-made-up-password");
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    expect(codeDialog().elements()).toEqual([]);
    await verify();
    await shows();
    expect(new Set(keysOf(server)).size).toBe(1);
  });

  it.each([
    [429, "too-many-attempts", "För många försök. Vänta en stund och försök igen."],
    [503, "server-busy", "Servern är upptagen just nu. Vänta en stund och försök igen."],
  ])("%i %s says so in the page's own words, and the dialog stays (X3's half)", async (status, refusedWith, words) => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(refusal(status, refusedWith, DETAIL));
    await showSecurity(server.client());
    await asks();
    await expect.element(dialog().getByRole("alert")).toHaveTextContent(words);
    expect(onPage()).not.toContain(DETAIL);
  });

  it("offers no BankID in a session from a BankID login, and says why (V2's half)", async () => {
    await showSecurity(securityServer({ ...SESSION, method: "bankid" }).client());
    await userEvent.click(make());
    await expect.element(password()).toHaveAccessibleDescription("Den här ändringen kräver ditt lösenord.");
    expect(dialog().element().textContent).not.toContain("BankID");
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["Avbryt", () => userEvent.click(cancel())],
    ["Esc", () => userEvent.keyboard("{Escape}")],
  ])("%s makes no code, says nothing, and gives the focus back to Skapa en ny återställningskod", async (_, ends) => {
    const { client, createRecoveryCode } = securityServer();
    await showSecurity(client());
    // A pressed button gets no focus in Safari, nor in Firefox on macOS.
    focus(field("Nuvarande lösenord"));
    (make().element() as HTMLElement).click();
    await expect.element(password()).toHaveFocus();
    await ends();
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(make()).toHaveFocus();
    expect(createRecoveryCode).not.toHaveBeenCalled();
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
  });
});

describe("the code's dialog", () => {
  it("has the issue's words in their order, and its heading has the focus (S4)", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    expect((codeDialog().element() as HTMLElement).innerText.split("\n").filter((line) => line.trim() !== "")).toEqual([
      "Återställningskod",
      ONCE,
      IMPORTANT,
      TIP,
      CODE,
      "Kopiera",
      "Ladda ner kodfil",
      SAVED,
      "Tillbaka",
      "Fortsätt",
    ]);
    // It is the only dialog, and the code stands in it alone.
    expect(page.getByRole("dialog").elements()).toHaveLength(1);
    expect(onPage().split(CODE)).toHaveLength(2);
    // Its heading keeps the focus once the dialog before it has faded.
    await faded();
    await expect.element(heading()).toHaveFocus();
    // The box is one to tick, and is not ticked.
    await expect.element(box()).toHaveAttribute("aria-required", "true");
    await expect.element(box()).not.toBeChecked();
    // The text that says that the code shows once is the dialog's description.
    await expect.element(codeDialog()).toHaveAccessibleDescription(ONCE);
  });

  it("does not give the code away with the page's other texts when the browser translates the page", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    expect(textsToTranslate()).toContain(ONCE);
    for (const part of [CODE, ...CODE.split("-")]) {
      expect(textsToTranslate()).not.toContain(part);
    }
  });

  it("leaves the focus where the person has gone in it while the dialog before it fades", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await expect.element(heading()).toBeInTheDocument();
    focus(box());
    await faded();
    await expect.element(box()).toHaveFocus();
  });

  it("has no close button", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    expect(codeDialog().getByRole("button").elements().map((one) => one.textContent)).toEqual(["Kopiera", "Ladda ner kodfil", "Tillbaka", "Fortsätt"]);
  });

  it("Esc and a press outside do nothing before the box is ticked, and leave the focus where it was", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    await userEvent.keyboard("{Escape}");
    await pressBeside();
    await faded();
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await expect.element(heading()).toHaveFocus();
    // Nor do they once the box has been ticked and cleared again.
    await userEvent.click(box());
    await userEvent.click(box());
    await userEvent.keyboard("{Escape}");
    await pressBeside();
    await faded();
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await expect.element(box()).toHaveFocus();
  });

  it.each([
    ["Tillbaka", back],
    ["Fortsätt", goOn],
  ])("%s without the box says what is missing at the box, which gets the focus, and the text goes once it is ticked", async (_, press) => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    await expect.element(box()).not.toHaveAccessibleDescription();
    await userEvent.click(press());
    await expect.element(box()).toHaveAccessibleDescription(NOT_SAVED);
    await expect.element(box()).toHaveAttribute("aria-invalid", "true");
    await expect.element(box()).toHaveFocus();
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    // Nor does a second press on either close it.
    for (const again of [back, goOn]) {
      await userEvent.click(again());
      await expect.element(box()).toHaveFocus();
      await expect.element(box()).toHaveAccessibleDescription(NOT_SAVED);
      await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    }
    await userEvent.keyboard(" ");
    await expect.element(box()).toBeChecked();
    expect(codeDialog().getByText(NOT_SAVED, { exact: true }).elements()).toEqual([]);
    await expect.element(box()).toHaveAttribute("aria-invalid", "false");
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["Tillbaka", () => userEvent.click(back())],
    ["Fortsätt", () => userEvent.click(goOn())],
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["a press outside", pressBeside],
  ])("%s closes it once the box is ticked: the code is gone, and the focus is on Skapa en ny återställningskod", async (_, press) => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    // The label's words tick it too.
    await userEvent.click(codeDialog().getByText(SAVED, { exact: true }));
    await expect.element(box()).toBeChecked();
    await press();
    // At once, while the dialog fades.
    await expect.poll(() => onPage().includes(CODE)).toBe(false);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(make()).toHaveFocus();
    expectGone();
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
  });

  it("the next code is another one, made with a new key and a new verification, in a dialog whose box is clear", async () => {
    const server = securityServer();
    await showSecurity(server.client());
    await asks();
    await shows();
    await closes();
    await expect.element(make()).toHaveFocus();
    await userEvent.click(make());
    await expect.element(password()).toHaveValue("");
    await verify();
    await shows();
    await expect.element(codeDialog().getByText(CODES[1], { exact: true })).toBeVisible();
    expect(onPage()).not.toContain(CODE);
    await expect.element(box()).not.toBeChecked();
    expect(codeDialog().getByText(NOT_SAVED, { exact: true }).elements()).toEqual([]);
    expect(new Set(keysOf(server)).size).toBe(2);
  });

  it("Kopiera koden gives the clipboard the code as it shows", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    const copy = codeDialog().getByRole("button", { name: "Kopiera koden", exact: true });
    // Its name starts with the word that it shows (issue #148, for speech control).
    expect(copy.element().textContent).toBe("Kopiera");
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(CODE);
  });

  it("Tab goes through its buttons and its box, and stays inside", async () => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    const walked: (string | null | undefined)[] = [];
    for (let press = 0; press < 6; press += 1) {
      await userEvent.keyboard("{Tab}");
      // Past the last one Base UI hands the focus on to the first.
      await expect.poll(() => document.activeElement?.hasAttribute("data-base-ui-focus-guard")).toBe(false);
      const at = document.activeElement;
      walked.push(at?.getAttribute("role") === "checkbox" ? "the box" : at?.textContent);
    }
    expect(walked).toEqual(["Kopiera", "Ladda ner kodfil", "the box", "Tillbaka", "Fortsätt", "Kopiera"]);
  });

  it("stays, with its code, its tick and its focus, when another tab chooses a company", async () => {
    let session: Session = SESSION_IN_COMPANY;
    const { client, getMe } = securityServer();
    await showSecurity(client({ getSession: () => Promise.resolve(session) }));
    await asks();
    await shows();
    await userEvent.click(box());
    const reads = getMe.mock.calls.length;
    session = SESSION_IN_B;
    anotherTabTells("company");
    await expect.poll(() => document.body.textContent).toContain("Tillbaka till Testbolaget My AB");
    await expect.poll(() => getMe.mock.calls.length).toBeGreaterThan(reads);
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await expect.element(box()).toBeChecked();
    await expect.element(box()).toHaveFocus();
  });

  it("leaves the screen while the session cannot be read after another tab's news, and comes back with its code and its tick", async () => {
    const server = securityServer(SESSION_IN_COMPANY);
    await showSecurity(server.client());
    await asks();
    await shows();
    await userEvent.click(box());
    const reads = server.getSession.getMockImplementation();
    server.getSession.mockImplementation(() => Promise.reject(refusal(500, "internal-error", DETAIL)));
    // Whether the document has the code, each time it changes while the page is covered: the code goes at once, and the dialog fades without it.
    const hasCode: boolean[] = [];
    const watches = new MutationObserver(() => {
      if (document.body.textContent.includes(t("app.session-failed"))) {
        hasCode.push(onPage().includes(CODE));
      }
    });
    watches.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    anotherTabTells("company");
    await expect.element(page.getByRole("alert").filter({ hasText: t("app.session-failed") })).toBeVisible();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    watches.disconnect();
    expect(new Set(hasCode)).toEqual(new Set([false]));
    server.getSession.mockImplementation(() => reads?.() ?? Promise.reject(new Error("The made-up server gives a session.")));
    await userEvent.click(retry());
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await expect.element(box()).toBeChecked();
    // The focus is in it: its heading's Tab stop is the page's own.
    await expect.poll(() => codeDialog().element().contains(document.activeElement)).toBe(true);
    await userEvent.click(goOn());
    await expect.element(make()).toHaveFocus();
    expectGone();
  });

  it("stands behind the idle warning, whose Esc does not reach it, and gets the focus back", async () => {
    const start = Date.UTC(2090, 2, 15, 9);
    const clock = holdIdleClock(start);
    await showSecurity(securityServer({ ...SESSION_IN_COMPANY, idleTimeout: 15 }).client());
    await asks();
    await shows();
    await userEvent.click(box());
    clock.to(start + 12 * 60_000);
    const warning = page.getByRole("alertdialog");
    await expect.element(warning.getByRole("button", { name: t("idle.continue"), exact: true })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(warning).toBeInTheDocument();
    // The warning stays half a second (app/idle.browser.test.tsx).
    for (let past = 0; past <= 2_000; past += 250) {
      clock.to(start + 12 * 60_000 + past);
      await aWhile();
    }
    await expect.element(warning).not.toBeInTheDocument();
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await expect.element(box()).toHaveFocus();
  });

  it("is as wide as the verification dialog before it on a wide window, also with a small font", async () => {
    await setDefaultFontSize(12);
    await showSecurity(securityServer().client());
    await userEvent.click(make());
    await expect.element(password()).toHaveFocus();
    // Its own width, not the one that it is drawn with while it opens.
    const before = (dialog().element() as HTMLElement).offsetWidth;
    await verify();
    await shows();
    expect((codeDialog().element() as HTMLElement).offsetWidth).toBe(before);
  });

  it("once it has closed, the button that gets the focus stands inside a window that has become lower, as on a phone that is turned", async () => {
    await page.viewport(360, 800);
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    await page.viewport(360, 300);
    await closes();
    await expect.element(make()).toHaveFocus();
    await expect.poll(() => Math.ceil(make().element().getBoundingClientRect().bottom)).toBeLessThanOrEqual(300);
    expect(make().element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  });

  it.each([
    [320, 800, 16],
    [320, 256, 16],
    [320, 360, 32],
    [320, 568, 28],
    [320, 568, 32],
    [320, 800, 32],
    [360, 800, 32],
    [640, 360, 32],
    [768, 800, 32],
    [1280, 400, 32],
  ])("fits in a window of %i x %i with a browser font of %i px, nothing scrolls sideways, and what is missing shows with its box (X5's half)", async (width, height, font) => {
    await page.viewport(width, height);
    await setDefaultFontSize(font);
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    // As with the keyboard, whose Tab brings the button into the dialog's part that shows.
    focus(goOn());
    await userEvent.keyboard("{Enter}");
    await expect.element(box()).toHaveFocus();
    const place = codeDialog().element();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(place.scrollWidth).toBeLessThanOrEqual(place.clientWidth);
    const around = place.getBoundingClientRect();
    expect(around.left).toBeGreaterThanOrEqual(0);
    expect(around.right).toBeLessThanOrEqual(width);
    for (const one of place.querySelectorAll("button, [role=checkbox], p, h2, label, [role=alert]")) {
      const { left, right } = one.getBoundingClientRect();
      expect(left, one.textContent).toBeGreaterThanOrEqual(around.left);
      expect(right, one.textContent).toBeLessThanOrEqual(around.right);
    }
    // Inside the part of the dialog that shows, also where the box's own text is higher than that.
    for (const one of [codeDialog().getByText(NOT_SAVED, { exact: true }), box()]) {
      const { top, bottom } = one.element().getBoundingClientRect();
      expect(top).toBeGreaterThanOrEqual(around.top);
      expect(bottom).toBeLessThanOrEqual(around.bottom);
    }
  });
});

describe("a code whose answer is lost (O6's half)", () => {
  /** The first try gets no answer, and the next one hears that the server has given it. */
  function losing() {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(refusal(500, "internal-error", DETAIL)).mockRejectedValueOnce(refusal(409, "answer-shown-once", DETAIL));
    return server;
  }

  it("the dialog says that the old code may have stopped, and Försök igen, which hears that the answer was given, closes it: the card says that the old code is replaced, with the focus, and starts again with a new key and a new verification", async () => {
    const server = losing();
    await showSecurity(server.client());
    await asks();
    await expect.element(dialog().getByRole("alert").getByText(t("outside.server-failed-then", { what: UNSURE }), { exact: true })).toBeVisible();
    await userEvent.click(retry());
    await expect.element(dialog()).not.toBeInTheDocument();
    const said = card(CARD).getByRole("alert");
    await expect.element(said).toHaveTextContent(LOST);
    await expect.element(said).toHaveFocus();
    // It is certain now, so the card does not say that it may be so.
    await aWhile();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
    expect(onPage()).not.toContain(DETAIL);
    expectGone();
    expect(new Set(keysOf(server)).size).toBe(1);
    // A press starts a new change, which asks for the password again, and what was said is over.
    await userEvent.click(make());
    await expect.element(password()).toHaveFocus();
    await expect.element(password()).toHaveValue("");
    await verify();
    await shows();
    expect(card(CARD).element().textContent).not.toContain(LOST);
    expect(keysOf(server)[2]).not.toBe(keysOf(server)[0]);
    expect(server.createRecoveryCode.mock.calls[2]?.[0]).toEqual({ verification: { password: PASSWORD } });
  });

  it("with the connection has no look but the offline bar's: the dialog says that the old code may have stopped, also once the browser is online again, and the next try tells that it has", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockImplementationOnce(() => {
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      return Promise.reject(dropped());
    }).mockRejectedValueOnce(refusal(409, "answer-shown-once", DETAIL));
    await showSecurity(server.client());
    await asks();
    await expect.element(button("Verifiera")).toHaveAccessibleDescription("Kräver anslutning");
    await expect.element(dialog().getByRole("status")).toHaveTextContent(UNSURE);
    expect(dialog().getByRole("alert").elements()).toEqual([]);
    goOnline();
    await expect.element(button("Verifiera")).not.toHaveAttribute("aria-disabled");
    await expect.element(dialog().getByRole("status")).toHaveTextContent(UNSURE);
    await userEvent.click(button("Verifiera"));
    await expect.element(card(CARD).getByRole("alert")).toHaveTextContent(LOST);
    await aWhile();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    expect(new Set(keysOf(server)).size).toBe(1);
  });

  it("what the card says of it is over at the next press, but not that the old code is dead: for a person who closes that dialog, and after a visit to another section, the card says it still, with the focus on Skapa en ny återställningskod", async () => {
    await showSecurity(losing().client());
    await asks();
    await userEvent.click(retry());
    await expect.element(card(CARD).getByRole("alert")).toHaveFocus();
    await userEvent.click(make());
    await expect.element(password()).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(make()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(LOST);
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    await expect.element(unsaved()).toBeVisible();
    await toAbout();
    await toSecurity();
    await expect.element(unsaved()).toBeVisible();
    expect(allStatuses()).toBe(UNSAVED);
  });

  it("and it says so to a person who goes to another section with the text in the card, once they are back", async () => {
    await showSecurity(losing().client());
    await asks();
    await userEvent.click(retry());
    await expect.element(card(CARD).getByRole("alert")).toHaveTextContent(LOST);
    await toAbout();
    await toSecurity();
    await expect.element(unsaved()).toBeVisible();
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
  });
});

describe("a person who gives up on the code while it is made", () => {
  it("after a try that got no answer, the card says that the old code may have stopped working, but while its dialog is open: also once a second one is closed with nothing sent, after another section, and after a second try with no answer, until a code shows", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped());
    await showSecurity(server.client());
    await asks();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(unsure()).toBeVisible();
    // It is said politely, and leaves the focus on the button that makes the new code.
    await expect.element(unsure()).toHaveAttribute("aria-live", "polite");
    await expect.element(make()).toHaveFocus();
    await userEvent.click(make());
    await expect.element(password()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    await userEvent.keyboard("{Escape}");
    await expect.element(unsure()).toBeVisible();
    await toAbout();
    await toSecurity();
    await expect.element(unsure()).toBeVisible();
    await asks();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(unsure()).toBeVisible();
    await asks();
    await shows();
    expect(document.body.textContent).not.toContain(UNSURE);
    await closes();
    await aWhile();
    expect(allStatuses()).toBe("");
  });

  it("with Enter on Avbryt, pressed twice, keeps what the card says of it: the second one opens no dialog, and a later one does", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(dropped());
    await showSecurity(server.client());
    await asks();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    focus(cancel());
    const now = performance.now();
    const clock = vi.spyOn(performance, "now").mockReturnValue(now);
    await userEvent.keyboard("{Enter}");
    await expect.element(make()).toHaveFocus();
    await expect.element(unsure()).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await aWhile();
    expect(dialog().elements()).toEqual([]);
    await expect.element(unsure()).toBeVisible();
    clock.mockReturnValue(now + 701);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
  });

  it("an answer that comes once the dialog has closed is not shown: the card says that the old code is dead, as the answer tells, takes no focus from where the person has gone, and Skapa en ny återställningskod is busy until then, so two codes are never on their way at once", async () => {
    const late = watchedLater<RecoveryCode>(() => ({ code: CODE }));
    let calls = 0;
    await showSecurity(securityServer().client({
      createRecoveryCode: () => {
        calls += 1;
        return late.call();
      },
    }));
    await asks();
    await expect.poll(() => calls).toBe(1);
    // While the dialog is open its own button is the busy one, and not the card's behind it.
    await expect.element(button("Verifiera")).toHaveAttribute("aria-busy", "true");
    await expect.element(page.getByRole("button", { name: MAKE, exact: true, includeHidden: true })).not.toHaveAttribute("aria-busy");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(make()).toHaveFocus();
    await expect.element(make()).toHaveAttribute("aria-busy", "true");
    await userEvent.keyboard("{Enter}");
    expect(card(CARD).element().textContent).not.toContain(UNSURE);
    const elsewhere = field("Nuvarande lösenord");
    await userEvent.click(elsewhere);
    late.answer();
    await expect.element(unsaved()).toBeVisible();
    expect(allStatuses()).toBe(UNSAVED);
    await expect.element(make()).not.toHaveAttribute("aria-busy");
    await aWhile();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await expect.element(elsewhere).toHaveFocus();
    expectGone();
    expect(calls).toBe(1);
  });

  it("another person who signs in in the same tab has a button that is not busy: the call is not theirs", async () => {
    const out = held<RecoveryCode>();
    const { shown } = await showSecurity(securityServer().client({ createRecoveryCode: (_, options) => out.call(options) }));
    await asks();
    await expect.poll(() => out.keys).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(make()).toHaveAttribute("aria-busy", "true");
    await shown.unmount();
    await showSecurity(securityServer(ANOTHER_IN_COMPANY).client());
    await expect.element(make()).not.toHaveAttribute("aria-busy");
    await asks();
    await shows();
    out.answer().reject(wrongPassword());
    await aWhile();
    await closes();
  });

  it("after a try that got no answer, whose next try is refused, the card says nothing: the server would have told that the code was made, so the old one counts", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(wrongPassword());
    await showSecurity(server.client());
    await asks("another-made-up-password");
    await userEvent.click(retry());
    await expect.element(password()).toHaveAccessibleDescription("Lösenordet stämmer inte.");
    await userEvent.click(cancel());
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(make()).toHaveFocus();
    await aWhile();
    expect(allStatuses()).toBe("");
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
  });

  it.each([
    [360, 640],
    [1280, 800],
  ])("what the card says of it stands under Skapa en ny återställningskod, inside a window of %i x %i", async (width, height) => {
    await page.viewport(width, height);
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(dropped());
    await showSecurity(server.client());
    placeLow(make().element());
    await asks();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(unsure()).toBeVisible();
    await expect.poll(() => inWindow(make().element(), RING)).toBe(true);
    expect(inWindow(unsure().element())).toBe(true);
  });

  it("while a try runs that is then refused, the card says nothing: the old code counts", async () => {
    const out = held<RecoveryCode>();
    await showSecurity(securityServer().client({ createRecoveryCode: (_, options) => out.call(options) }));
    await asks("another-made-up-password");
    await expect.poll(() => out.keys).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(make()).toHaveAttribute("aria-busy", "true");
    out.answer().reject(wrongPassword());
    await expect.element(make()).not.toHaveAttribute("aria-busy");
    await aWhile();
    expect(page.getByRole("status").elements().map((one) => one.textContent).join("")).toBe("");
    expect(card(CARD).getByRole("alert").elements()).toEqual([]);
  });

  it("in another section, a notice says so there, once, and that the old code is dead once an answer tells it; and back on Säkerhet the button is busy until the call has ended", async () => {
    const out = held<RecoveryCode>();
    await showSecurity(securityServer().client({ createRecoveryCode: (_, options) => out.call(options) }));
    await asks();
    await expect.poll(() => out.keys).toHaveLength(1);
    out.answer().reject(dropped());
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    await userEvent.click(retry());
    await expect.poll(() => out.keys).toHaveLength(2);
    // As the browser's Back does, from under the dialog.
    (page.getByRole("link", { name: "Om NortFox ID", exact: true, includeHidden: true }).element() as HTMLElement).click();
    await expect.element(notice(UNSURE)).toBeVisible();
    await toSecurity();
    await expect.element(make()).toHaveAttribute("aria-busy", "true");
    focus(make());
    await userEvent.keyboard("{Enter}");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    await toAbout();
    const said: (string | null)[] = [];
    const watcher = new MutationObserver(() => {
      said.push(page.getByRole("status").elements().map((one) => one.textContent).join(""));
    });
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
    out.answer().resolve({ code: CODE });
    await expect.element(notice(UNSAVED)).toBeVisible();
    await aWhile();
    watcher.disconnect();
    expect(said.join("")).not.toContain(UNSURE);
    expect(allStatuses()).toBe(UNSAVED);
    await toSecurity();
    await expect.element(unsaved()).toBeVisible();
    expect(allStatuses()).toBe(UNSAVED);
    await expect.element(make()).not.toHaveAttribute("aria-busy");
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expect(out.keys).toHaveLength(2);
    expectGone();
  });
});

describe("a person who has left the page of the code that they asked for is told in the card, in this load of the page", () => {
  /** The answers to the call that the person leaves, and what the card then says. */
  const ENDS = [
    ["the server makes the code", UNSAVED, (out: ReturnType<typeof held<RecoveryCode>>) => {
      out.answer().resolve({ code: CODE });
    }],
    ["no answer comes", UNSURE, (out: ReturnType<typeof held<RecoveryCode>>) => {
      out.answer().reject(dropped());
    }],
  ] as const;

  it.each(ENDS)("whose session ends while the call runs, once they have signed in again: %s", async (_, says, ends) => {
    const out = held<RecoveryCode>();
    const server = securityServer();
    const { shown } = await showSecurity(server.client({ createRecoveryCode: (_body, options) => out.call(options) }));
    await asks();
    await expect.poll(() => out.keys).toHaveLength(1);
    server.getSession.mockImplementation(() => Promise.reject(SIGNED_OUT()));
    window.dispatchEvent(new Event("focus"));
    await expect.element(button(t("login.submit"))).toBeVisible();
    ends(out);
    await aWhile();
    expect(document.body.textContent).not.toContain(says);
    await shown.unmount();
    const another = await showSecurity(securityServer(ANOTHER_IN_COMPANY).client());
    await expect.element(make()).toBeVisible();
    expect(allStatuses()).toBe("");
    await another.shown.unmount();
    await showSecurity(securityServer().client());
    await expect.element(card(CARD).getByRole("status").filter({ hasText: says })).toBeVisible();
    expect(allStatuses()).toBe(says);
    expectGone();
  });

  it("whose session ends after a try that got no answer, with the dialog open", async () => {
    const server = securityServer();
    server.createRecoveryCode.mockRejectedValueOnce(dropped());
    const { shown } = await showSecurity(server.client());
    await asks();
    await expect.element(dialog().getByRole("alert")).toBeVisible();
    server.getSession.mockImplementation(() => Promise.reject(SIGNED_OUT()));
    window.dispatchEvent(new Event("focus"));
    await expect.element(button(t("login.submit"))).toBeVisible();
    await shown.unmount();
    await showSecurity(securityServer().client());
    await expect.element(unsure()).toBeVisible();
  });

  it.each(ENDS.flatMap(([how, says, ends]) => (["before", "after"] as const).map((order) => [how, order, says, ends] as const)))(
    "who presses the browser's Back out of Hantera NortFox ID while the call runs, as they come back: %s, %s that",
    async (_, order, says, ends) => {
      const out = held<RecoveryCode>();
      await renderAppInHistory(securityServer().client({ ...BESIDE_THE_PROFILE, createRecoveryCode: (_body, options) => out.call(options) }), "/companies");
      await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
      history.pushState(null, "", "/me/security");
      window.dispatchEvent(new PopStateEvent("popstate"));
      await expect.element(card(CARD)).toBeVisible();
      await asks();
      await expect.poll(() => out.keys).toHaveLength(1);
      history.back();
      await expect.poll(() => location.pathname).toBe("/companies");
      await expect.poll(() => card(CARD).elements()).toEqual([]);
      if (order === "before") {
        ends(out);
        await aWhile();
      }
      history.forward();
      await expect.element(card(CARD)).toBeVisible();
      if (order === "after") {
        await expect.element(make()).toHaveAttribute("aria-busy", "true");
        expect(allStatuses()).toBe("");
        ends(out);
      }
      await expect.element(card(CARD).getByRole("status").filter({ hasText: says })).toBeVisible();
      await expect.element(make()).not.toHaveAttribute("aria-busy");
      expect(allStatuses()).toBe(says);
      expectGone();
    },
  );

  it.each(ENDS)("who is back on Säkerhet from another section as the call ends, and not in the page's notice too: %s", async (_, says, ends) => {
    const out = held<RecoveryCode>();
    await showSecurity(securityServer().client({ createRecoveryCode: (_body, options) => out.call(options) }));
    await asks();
    await expect.poll(() => out.keys).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await toAbout();
    await toSecurity();
    await expect.element(make()).toHaveAttribute("aria-busy", "true");
    ends(out);
    await expect.element(card(CARD).getByRole("status").filter({ hasText: says })).toBeVisible();
    await aWhile();
    expect(allStatuses()).toBe(says);
  });
});

describe("what the page keeps of the code (O1, O3 and O5's halves)", () => {
  it("is in no storage, no history and no address while it shows, once its file is made, and once the dialog has closed (plan 2.17)", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await renderAppInHistory(securityServer().client(), "/me/security");
    await expect.element(card(CARD)).toBeVisible();
    await asks();
    await shows();
    await userEvent.click(codeDialog().getByRole("button", { name: "Ladda ner kodfil", exact: true }));
    const nowhere = async () => {
      for (const secret of [CODE, CODE.replaceAll("-", ""), PASSWORD]) {
        await expectNowhere(secret);
        expect(location.href).not.toContain(secret);
      }
    };
    await nowhere();
    // No attribute of the page holds it: it stands there as text alone.
    expect(document.querySelectorAll(`[data-slot=dialog-content] p`)).not.toHaveLength(0);
    for (const element of document.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        expect(value, name).not.toContain(CODE);
      }
    }
    await closes();
    await nowhere();
    expectGone();
  });

  it.each([
    ["clear", false],
    ["ticked", true],
  ])("goes from the page as the browser leaves it, in the event itself, with the box %s", async (_, ticked) => {
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    if (ticked) {
      await userEvent.click(box());
    }
    leavePage();
    expectGone();
    // Shown again, the page has the card as it was before, which says that the old code is dead when the person had not said that the new one was saved.
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(make()).toBeVisible();
    expect(allStatuses()).toBe(ticked ? "" : UNSAVED);
    expect(unsaved().elements()).toHaveLength(ticked ? 0 : 1);
    // And a new code's box is clear.
    await asks();
    await shows();
    await expect.element(box()).not.toBeChecked();
    expect(document.body.textContent).not.toContain(UNSAVED);
  });

  it("goes with the tab's memory of it as the browser leaves the page while the session cannot be read, with the dialog off the screen", async () => {
    const server = securityServer(SESSION_IN_COMPANY);
    await showSecurity(server.client());
    await asks();
    await shows();
    server.getSession.mockImplementation(() => Promise.reject(refusal(500, "internal-error", DETAIL)));
    anotherTabTells("company");
    await expect.element(page.getByRole("alert").filter({ hasText: t("app.session-failed") })).toBeVisible();
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(heldByReact(CODE)).not.toEqual([]);
    leavePage();
    expect(heldByReact(CODE)).toEqual([]);
    expectGone();
  });

  it.each<readonly [string, () => Promise<void>]>([
    ["as the browser leaves the page then", async () => {
      leavePage();
      await aWhile();
    }],
    ["once the session has been read, and another dialog shows the code", async () => {
      await userEvent.click(retry());
      await expect.poll(() => document.querySelector("[role=dialog]")?.textContent).toContain(CODE);
    }],
  ])("the dialog that leaves the screen while the session cannot be read takes the code from the elements that showed it, which the page may hold for longer: %s", async (_, goesOn) => {
    const server = securityServer(SESSION_IN_COMPANY);
    await showSecurity(server.client());
    await asks();
    // No locator looks for anything while the dialog is open (test/in-memory.ts).
    await expect.poll(() => document.activeElement?.textContent).toBe("Återställningskod");
    const kept = watchedElement(() => {
      const shown = [...document.querySelectorAll("[role=dialog] p")].find(({ textContent }) => textContent === CODE);
      if (shown === undefined) {
        throw new Error("The dialog shows no code.");
      }
      return shown;
    });
    expect(await kept()).toBe(true);
    const reads = server.getSession.getMockImplementation();
    server.getSession.mockImplementation(() => Promise.reject(refusal(500, "internal-error", DETAIL)));
    anotherTabTells("company");
    await expect.poll(() => document.querySelector("[role=dialog]")).toBeNull();
    await expect.element(page.getByRole("alert").filter({ hasText: t("app.session-failed") })).toBeVisible();
    server.getSession.mockImplementation(() => reads?.() ?? Promise.reject(new Error("The made-up server gives a session.")));
    await goesOn();
    await expect.poll(kept).toBe(false);
  });

  it("the password that verified it has gone from the tab's memory while the code shows", async () => {
    await showSecurity(securityServer().client());
    await userEvent.click(make());
    await expect.poll(() => document.activeElement?.getAttribute("autocomplete")).toBe("current-password");
    await userEvent.keyboard(PASSWORD);
    const kept = watchedElement(() => password().element());
    await clickAt(placeIn(button("Verifiera").element()));
    await shows();
    await expect.poll(kept).toBe(false);
    expect(heldByReact(PASSWORD)).toEqual([]);
  });

  it("takes the address of its file with it as the browser leaves the page right after Ladda ner kodfil, in the event itself (S5)", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const made = vi.spyOn(URL, "createObjectURL");
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    await showSecurity(securityServer().client());
    await asks();
    await shows();
    // Without a wait: the next task would revoke it too.
    (codeDialog().getByRole("button", { name: "Ladda ner kodfil", exact: true }).element() as HTMLElement).click();
    expect(made).toHaveBeenCalledOnce();
    expect(revoked).not.toHaveBeenCalled();
    leavePage();
    expect(revoked).toHaveBeenCalledExactlyOnceWith(made.mock.results[0]?.value);
  });

  it("goes with the session: the login page shows, and keeps nothing", async () => {
    const server = securityServer(SESSION_IN_COMPANY);
    await showSecurity(server.client());
    await asks();
    await shows();
    server.getSession.mockImplementation(() => Promise.reject(SIGNED_OUT()));
    window.dispatchEvent(new Event("focus"));
    await expect.element(button(t("login.submit"))).toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expectGone();
  });

  /** Goes to Säkerhet from another section, in the browser's own history, so its Back leaves the section. */
  async function fromAnotherSection(client: Operations) {
    await renderAppInHistory(client, "/me/about");
    await toSecurity();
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
    ["Fortsätt", closes],
    ["a move to another section", goesBack],
    ["the logout", async () => {
      await closes();
      await logsOut();
    }],
  ])("is in the tab's memory while it shows, and not after %s", async (_, ends) => {
    const made = watched<RecoveryCode>(() => ({ code: CODE }));
    await fromAnotherSection(securityServer().client({ createRecoveryCode: made.call, logout: () => Promise.resolve() }));
    await asks();
    await shows();
    expect(await made.alive()).toBe(1);
    await ends();
    await expect.poll(made.alive).toBe(0);
    expectGone();
  });

  it("goes from the tab's memory as the browser leaves the page, which nothing draws again while the browser keeps it", async () => {
    const made = watched<RecoveryCode>(() => ({ code: CODE }));
    await showSecurity(securityServer().client({ createRecoveryCode: made.call }));
    await asks();
    await shows();
    expect(await made.alive()).toBe(1);
    leavePage();
    expect(await made.alive()).toBe(0);
    expect(heldByReact(CODE)).toEqual([]);
  });

  it("goes from the box that the card keeps it in as the browser leaves the page, in the event itself: React may keep the box itself for longer", async () => {
    const made: SecretBox<RecoveryCode> = { secret: { code: CODE } };
    const closes = vi.fn();
    const tells = vi.fn();
    await renderInLanguage("sv", <RecoveryDialog made={made} heading={{ current: null }} onClose={closes} onUnsaved={tells} finalFocus={() => null} />);
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    leavePage();
    expect(made.secret).toEqual({ code: "" });
    expect(closes).toHaveBeenCalled();
    expect(tells).toHaveBeenCalled();
  });

  it("goes from that box too as the dialog goes with its section, whatever holds the box still", async () => {
    const made: SecretBox<RecoveryCode> = { secret: { code: CODE } };
    const shown = await renderInLanguage("sv", <RecoveryDialog made={made} heading={{ current: null }} onClose={vi.fn()} onUnsaved={vi.fn()} finalFocus={() => null} />);
    await expect.element(codeDialog().getByText(CODE, { exact: true })).toBeVisible();
    await shown.unmount();
    expect(made.secret).toEqual({ code: "" });
  });

  it.each([
    ["clear", 1280, 800],
    ["clear", 360, 640],
    ["cleared again", 1280, 800],
    ["ticked", 1280, 800],
  ] as const)("a person who presses the browser's Back with the box %s, in a window of %i x %i, is told in the section that then shows that the old code is dead, unless the box was ticked", async (how, width, height) => {
    await fromAnotherSection(securityServer().client());
    await asks();
    await shows();
    for (let press = 0; press < { clear: 0, ticked: 1, "cleared again": 2 }[how]; press += 1) {
      await userEvent.click(box());
    }
    await page.viewport(width, height);
    await goesBack();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    if (how === "ticked") {
      await aWhile();
      expect(allStatuses()).toBe("");
    } else {
      await expect.element(notice(UNSAVED)).toBeVisible();
      await expect.poll(() => inWindow(notice(UNSAVED).element())).toBe(true);
    }
    expectGone();
    // Forward does not bring the code back.
    history.forward();
    await expect.element(make()).toBeVisible();
    expect(page.getByRole("dialog").elements()).toEqual([]);
    expectGone();
  });

  /** The session ends while the code shows with its box clear, and the page that the tab then has is taken away, as at a new sign-in. */
  const sessionEnds = async (server: ReturnType<typeof securityServer>, { shown }: Awaited<ReturnType<typeof showSecurity>>) => {
    server.getSession.mockImplementation(() => Promise.reject(SIGNED_OUT()));
    window.dispatchEvent(new Event("focus"));
    await expect.element(button(t("login.submit"))).toBeVisible();
    expect(document.body.textContent).not.toContain(UNSAVED);
    await shown.unmount();
  };

  it("a person whose session ends with the box clear is told in the card that the old code is dead, once they have signed in again in the tab; the next code that they save ends that", async () => {
    const server = securityServer();
    const app = await showSecurity(server.client());
    await asks();
    await shows();
    await sessionEnds(server, app);
    await showSecurity(securityServer().client());
    await expect.element(unsaved()).toBeVisible();
    expect(card(CARD).getByRole("button").elements().map((one) => one.textContent)).toEqual([MAKE]);
    // It is so until there is a code that they have saved: a dialog that they close without one changes nothing.
    await userEvent.click(make());
    await expect.element(password()).toHaveFocus();
    expect(document.body.textContent).not.toContain(UNSAVED);
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog()).not.toBeInTheDocument();
    await expect.element(unsaved()).toBeVisible();
    await asks();
    await shows();
    expect(document.body.textContent).not.toContain(UNSAVED);
    await closes();
    await expect.element(make()).toHaveFocus();
    expect(allStatuses()).toBe("");
    await toAbout();
    await toSecurity();
    expect(allStatuses()).toBe("");
  });

  it("another person who then signs in in the tab is told nothing, nor is the same one once there is a personnummer", async () => {
    const server = securityServer();
    const app = await showSecurity(server.client());
    await asks();
    await shows();
    await sessionEnds(server, app);
    const { shown } = await showSecurity(securityServer(ANOTHER_IN_COMPANY).client());
    await expect.element(make()).toBeVisible();
    expect(allStatuses()).toBe("");
    await shown.unmount();
    await showSecurity(securityServer(SESSION, { personalIdentityNumber: PIN }).client());
    await expect.element(locked()).toBeVisible();
    expect(document.body.textContent).not.toContain(UNSAVED);
  });

  it("a person who comes back to Säkerhet after Back is told in the card too, but not beside what it says of a later code whose answer is lost", async () => {
    const server = securityServer();
    await fromAnotherSection(server.client());
    await asks();
    await shows();
    await goesBack();
    await expect.element(notice(UNSAVED)).toBeVisible();
    await toSecurity();
    await expect.element(unsaved()).toBeVisible();
    expect(notice(UNSAVED).elements()).toHaveLength(1);
    // One that may have been made since: the code that they saw, and may have saved, may be dead too.
    server.createRecoveryCode.mockRejectedValueOnce(dropped());
    await asks();
    await expect.element(retry()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(unsure()).toBeVisible();
    expect(document.body.textContent).not.toContain(UNSAVED);
    server.createRecoveryCode.mockRejectedValueOnce(dropped()).mockRejectedValueOnce(refusal(409, "answer-shown-once", DETAIL));
    await asks();
    await userEvent.click(retry());
    await expect.element(card(CARD).getByRole("alert")).toHaveTextContent(LOST);
    expect(document.body.textContent).not.toContain(UNSAVED);
    expect(document.body.textContent).not.toContain(UNSURE);
    // That the one before was made is certain, whatever becomes of the next: nobody has seen a code since.
    server.createRecoveryCode.mockRejectedValueOnce(dropped());
    await asks();
    await expect.element(retry()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(unsaved()).toBeVisible();
    expect(document.body.textContent).not.toContain(UNSURE);
  });

  it("a code that goes with its section once the person has a personnummer says nothing: no code counts any more", async () => {
    const server = securityServer();
    await fromAnotherSection(server.client());
    await asks();
    await shows();
    server.becomes({ ...server.me(), personalIdentityNumber: PIN });
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByText(LOCKED, { exact: true })).toBeInTheDocument();
    await goesBack();
    await aWhile();
    expect(allStatuses()).toBe("");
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
    const late = watchedLater<RecoveryCode>(() => ({ code: CODE }));
    let sent = false;
    await fromAnotherSection(securityServer().client({
      createRecoveryCode: () => {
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
});

describe("a file of the app that fails while the code shows", () => {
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

  it("reloads the page only once the dialog has closed: a reload would not bring the code back, and the old one is dead", async () => {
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
    await closes();
    await expect.poll(() => reload.mock.calls.length).toBe(1);
  });
});

// The last one: the page asks for the English file once, and the test above needs that it has not come.
it("the card and the code's dialog are in the person's language", async () => {
  const english: Session = { ...SESSION, user: { ...SESSION.user, language: "en" } };
  const { client } = securityServer(english);
  await renderAppInHistory(client(), "/me/security");
  await userEvent.click(button("Create a new recovery code"));
  await expect.element(page.getByLabelText("Password", { exact: true })).toHaveFocus();
  await userEvent.keyboard(`${PASSWORD}{Enter}`);
  const shown = page.getByRole("dialog", { name: "Recovery code", exact: true });
  await expect.element(shown.getByText("Important to save!", { exact: true })).toBeVisible();
  await expect.element(shown.getByRole("button", { name: "Download code file", exact: true })).toBeVisible();
  await userEvent.click(shown.getByRole("button", { name: "Continue", exact: true }));
  await expect.element(shown.getByRole("checkbox")).toHaveAccessibleDescription("Confirm that you have saved the code.");
});
