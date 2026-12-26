// SPDX-License-Identifier: AGPL-3.0-only

// Talformat on screen (issue #13, F1; plan 2.3, D5, D47 and D49; docs/
// design/theming.md, Talformat): the last control of the theme switcher, a
// radio group of three whose examples are drawn as every amount is. The
// default follows the browser's languages, the first that is Swedish or
// English, and hears a change of them; a fixed form does not. A change
// writes every amount on the screen anew at once, with no navigation, and
// is saved like the look. "Återställ" gives the browser's form back. A
// switch of company keeps the person's form, as it keeps the look.

import type { MyAppearance, Session } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { Amount } from "@nortfox/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { ANOTHER_IN_COMPANY, SESSION_IN_B, SESSION_IN_COMPANY, deferred, meIn, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, setting } from "../../test/switcher.ts";
import { TAB_CHANNEL } from "../app/tabs.ts";
import type { MenuItem } from "../frame/menu.ts";

const { t } = translator("sv", sv);
const NOTE = "Gäller belopp på skärmen. Filer och exporter behåller sina fasta format.";
const BROWSER = "Som webbläsarens språk";

/** A page with two amounts, as a list draws them. */
const MENU: readonly MenuItem[] = [{ id: "start", path: "/", label: "start.title", operation: null }];
const PAGES = {
  start: (
    <div data-testid="amounts">
      <Amount minor={-123450n} currency="SEK" allSek />
      <Amount minor={42000000n} currency="EUR" allSek />
    </div>
  ),
};

/** What an amount shows: a gap by layout as a space, and every character as it is. */
const seen = (amount: Element) => [...amount.childNodes].map((piece) => piece.textContent).join(" ");
const amounts = () => [...page.getByTestId("amounts").element().querySelectorAll("[data-slot=amount]")].map(seen);
/** The examples of the control's three choices. */
const examples = () => [...setting("Talformat").element().querySelectorAll("[data-slot=amount]")].map(seen);
/** The choice at `at`: browser, space-comma or comma-point. */
const choice = (at: 0 | 1 | 2) => setting("Talformat").getByRole("radio").nth(at);
const checked = () => setting("Talformat").getByRole("radio").elements().map((radio) => radio.getAttribute("aria-checked"));

/** Gives the browser these languages. */
function speak(...languages: string[]): void {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
}

/** Another tab changed the session: this one reads it. */
function newsFromAnotherTab(): void {
  const other = new BroadcastChannel(TAB_CHANNEL);
  other.postMessage({ news: "company" });
  other.close();
}

/** Shows the page with its amounts and the panel. */
async function show(saved?: MyAppearance) {
  const server = appearanceServer(saved);
  const app = await renderApp(server.client, "/", { menu: MENU, pages: PAGES });
  await openPanel();
  return { ...server, ...app };
}

beforeEach(async () => {
  await page.viewport(1280, 800);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Talformat (F1)", () => {
  it.each(["the panel", "Mitt utseende"] as const)("is the last control in %s, after Typsnitt: three radios with their examples, one Tab stop, and what it is for", async (place) => {
    speak("sv-SE");
    if (place === "the panel") {
      await show();
    } else {
      await renderApp(appearanceServer().client, "/settings/appearance");
      await expect.element(setting("Talformat")).toBeVisible();
    }
    const headings = [...document.querySelectorAll("[role=radiogroup]")].map((group) => (group.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" "));
    expect(headings.slice(-2)).toEqual(["Typsnitt Rubriker", "Talformat"]);
    expect(setting("Talformat").getByRole("radio").elements()).toHaveLength(3);
    expect(checked()).toEqual(["true", "false", "false"]);
    expect(examples()).toEqual(["-1 234,50", "-1 234,50", "-1,234.50"]);
    await expect.element(choice(0)).toHaveAccessibleName(`${BROWSER} -1234,50`);
    await expect.element(choice(1)).toHaveAccessibleName("-1234,50");
    await expect.element(choice(2)).toHaveAccessibleName("-1,234.50");
    await expect.element(setting("Talformat")).toHaveAccessibleDescription(NOTE);
    await expect.element(page.getByText(NOTE)).toBeVisible();
    (choice(0).element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(choice(1)).toHaveFocus();
    expect(checked()).toEqual(["false", "true", "false"]);
    await userEvent.keyboard("{Tab}");
    await expect.element(choice(2)).not.toHaveFocus();
    expect(setting("Talformat").element().contains(document.activeElement)).toBe(false);
  });

  it.each([
    [["sv-SE"], "-1 234,50", "420 000,00 EUR"],
    [["en-GB"], "-1,234.50", "420,000.00 EUR"],
    [["de-DE", "en-US", "sv"], "-1,234.50", "420,000.00 EUR"],
    [["de-DE", "fi"], "-1 234,50", "420 000,00 EUR"],
  ])("follows the browser's languages %j by default (D49)", async (languages, first, second) => {
    speak(...languages);
    await show();
    expect(amounts()).toEqual([first, second]);
    expect(examples()[0]).toBe(first);
  });

  it("reads the browser's languages again when they change", async () => {
    speak("sv-SE");
    await show();
    expect(amounts()[0]).toBe("-1 234,50");
    speak("en-GB");
    window.dispatchEvent(new Event("languagechange"));
    await expect.poll(() => amounts()[0]).toBe("-1,234.50");
    expect(examples()).toEqual(["-1,234.50", "-1 234,50", "-1,234.50"]);
  });

  it("keeps a fixed form whatever the browser says", async () => {
    speak("en-US");
    await show(ownAppearance({ numberFormat: "space-comma" }));
    expect(amounts()[0]).toBe("-1 234,50");
    expect(checked()).toEqual(["false", "true", "false"]);
    speak("en-GB");
    window.dispatchEvent(new Event("languagechange"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(amounts()[0]).toBe("-1 234,50");
    // What the browser would give stays by its own choice.
    expect(examples()).toEqual(["-1,234.50", "-1 234,50", "-1,234.50"]);
  });

  it("writes every amount on the screen anew at once, with no navigation, and is saved once after 400 ms", async () => {
    speak("sv-SE");
    const wait = holdSaveWait();
    const { updateMyAppearance, location } = await show();
    const nodes = [...page.getByTestId("amounts").element().children];
    const loads = performance.getEntriesByType("navigation").length;
    await choice(1).click();
    await choice(2).click();
    expect(amounts()).toEqual(["-1,234.50", "420,000.00 EUR"]);
    expect([...page.getByTestId("amounts").element().children]).toEqual(nodes);
    expect(updateMyAppearance).not.toHaveBeenCalled();
    expect(wait.lengths()).toEqual([400, 400]);
    wait.end();
    await expect.poll(() => updateMyAppearance.mock.calls.length).toBe(1);
    expect(updateMyAppearance.mock.calls[0]?.[0]).toMatchObject({ numberFormat: "comma-point" });
    expect(location()).toBe("/");
    expect(performance.getEntriesByType("navigation")).toHaveLength(loads);
  });

  it.each([
    ["first character to its last", 1, "-1234,50"],
    ["last character to its first", 1, "-1234,50"],
    ["first character to its last", 2, "-1,234.50"],
    ["last character to its first", 2, "-1,234.50"],
  ] as const)("lets the mouse mark an example, as every other amount, from its %s, and chooses and saves nothing: choice %i", async (way, at, text) => {
    speak("sv-SE");
    const wait = holdSaveWait();
    // On the page, which does not slide in as the panel does: the mouse finds the example where it is measured.
    await renderApp(appearanceServer().client, "/settings/appearance");
    await expect.element(choice(0)).toBeVisible();
    // The look and its fonts come after the first paint, and move what is measured.
    await expect.poll(() => document.documentElement.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
    await document.fonts.ready;
    const example = setting("Talformat").element().querySelectorAll("[data-slot=amount]")[at];
    if (example === undefined) {
      throw new Error("No example shows.");
    }
    example.scrollIntoView({ block: "center" });
    const { width, height } = example.getBoundingClientRect();
    const ends = [{ x: 1, y: height / 2 }, { x: width - 1, y: height / 2 }];
    // Forced: the mouse goes down where it is told to, whatever lies there, as a person's does.
    const [sourcePosition, targetPosition] = way.startsWith("first") ? ends : ends.toReversed();
    await userEvent.dragAndDrop(example, example, { sourcePosition, targetPosition, force: true });
    expect(getSelection()?.toString()).toBe(text);
    expect(checked()).toEqual(["true", "false", "false"]);
    expect(wait.lengths()).toEqual([]);
    // A click that marks nothing chooses the form that it is on.
    await userEvent.click(example);
    expect(checked()).toEqual([false, at === 1, at === 2].map(String));
  });

  it("goes back to the browser's form with Återställ", async () => {
    speak("sv-SE");
    await show(ownAppearance({ numberFormat: "comma-point" }));
    expect(amounts()[0]).toBe("-1,234.50");
    await page.getByRole("button", { name: t("appearance.reset") }).click();
    expect(amounts()[0]).toBe("-1 234,50");
    expect(checked()).toEqual(["true", "false", "false"]);
  });

  it("shows the browser's form until the person's values have come", async () => {
    speak("en-GB");
    const read = deferred<MyAppearance>();
    await renderApp(appearanceServer(undefined, { getMyAppearance: () => read.promise }).client, "/", { menu: MENU, pages: PAGES });
    await expect.element(page.getByTestId("amounts")).toBeVisible();
    expect(amounts()[0]).toBe("-1,234.50");
    read.resolve(ownAppearance({ numberFormat: "space-comma" }));
    await expect.poll(() => amounts()[0]).toBe("-1 234,50");
  });

  it.each([
    ["while the new frame's read runs", SESSION_IN_B, () => new Promise<never>(() => undefined), "-1 234,50"],
    ["when that read fails", SESSION_IN_B, () => Promise.reject(refusal(500, "internal-error", t("problem.internal-error"))), "-1 234,50"],
    ["and never gives it to another person", ANOTHER_IN_COMPANY, () => new Promise<never>(() => undefined), "-1,234.50"],
  ] as const)("holds over a switch of company %s", async (_when, next, answer, form) => {
    speak("en-US");
    const forms: string[] = [];
    let session: Session = SESSION_IN_COMPANY;
    const getMyAppearance = vi.fn<() => Promise<MyAppearance>>(() => Promise.resolve(ownAppearance({ numberFormat: "space-comma" })));
    const { client } = appearanceServer(undefined, { getSession: () => Promise.resolve(session), getMe: () => Promise.resolve(meIn(session, [])), getMyAppearance });
    await renderApp(client, "/", { menu: MENU, pages: PAGES });
    await expect.element(page.getByTestId("amounts")).toBeVisible();
    await expect.poll(() => amounts()[0]).toBe("-1 234,50");
    const first = page.getByTestId("amounts").element();
    // Every form that the first amount shows from now on, in the old frame and in the new one.
    const watch = new MutationObserver(() => {
      const amount = document.querySelector("[data-testid=amounts] [data-slot=amount]");
      if (amount !== null && forms.at(-1) !== seen(amount)) {
        forms.push(seen(amount));
      }
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    getMyAppearance.mockImplementation(answer);
    getMyAppearance.mockClear();
    session = next;
    newsFromAnotherTab();
    await expect.poll(() => getMyAppearance.mock.calls.length).toBeGreaterThan(0);
    await expect.poll(() => page.getByTestId("amounts").element() !== first).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    watch.disconnect();
    expect(amounts()).toEqual([form, form === "-1 234,50" ? "420 000,00 EUR" : "420,000.00 EUR"]);
    expect(forms).toEqual([form]);
  });

  it("shows a refused value on its control", async () => {
    const wait = holdSaveWait();
    const detail = "Fältet /numberFormat måste vara ett av: browser, space-comma, comma-point.";
    const { updateMyAppearance } = await show();
    updateMyAppearance.mockImplementationOnce(() => Promise.reject(refusal(400, "invalid-value", "Made up", { errors: [{ pointer: "/numberFormat", code: "invalid-value", detail }] })));
    await choice(2).click();
    wait.end();
    await expect.element(page.getByRole("alert")).toHaveTextContent(detail);
    await expect.element(setting("Talformat")).toHaveAttribute("aria-invalid", "true");
    await expect.element(setting("Talformat")).toHaveAccessibleDescription(`${NOTE} ${detail}`);
  });
});
