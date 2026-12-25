// SPDX-License-Identifier: AGPL-3.0-only

// Talformat on screen (issue #13, F1; plan 2.3, D5, D47 and D49; docs/
// design/theming.md, Talformat): the last control of the theme switcher, a
// radio group of three whose examples are drawn as every amount is. The
// default follows the browser's languages, the first that is Swedish or
// English, and hears a change of them; a fixed form does not. A change
// writes every amount on the screen anew at once, with no navigation, and
// is saved like the look. "Återställ" gives the browser's form back.

import type { MyAppearance } from "@nortfox/client";
import { sv, translator } from "@nortfox/i18n";
import { Amount } from "@nortfox/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { appearanceServer, ownAppearance } from "../../test/appearance-server.ts";
import { deferred, refusal } from "../../test/fake-client.ts";
import { renderApp } from "../../test/render-app.tsx";
import { holdSaveWait } from "../../test/save-wait.ts";
import { openPanel, setting } from "../../test/switcher.ts";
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

  it("lets a person mark an example, as every other amount, though it stands in a radio's label", async () => {
    await show();
    const example = setting("Talformat").element().querySelectorAll("[data-slot=amount]")[1];
    const selection = getSelection();
    if (example === undefined || selection === null) {
      throw new Error("No example shows.");
    }
    selection.selectAllChildren(example);
    expect(selection.toString()).toBe("-1234,50");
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
