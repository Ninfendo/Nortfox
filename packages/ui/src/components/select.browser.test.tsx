// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { setForcedColours } from "../../test/forced-colours.ts";
import { FieldLabel } from "./field.tsx";
import { UiProvider } from "./provider.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const LABEL = t("user-menu.language");
const ITEMS = { sv: t("language.sv"), en: t("language.en"), menu: t("frame.menu") };

/** What a select tells its caller: the value that is chosen. */
type Chosen = (value: string) => void;

/** A labelled select whose caller holds its value, which is Svenska's to begin with. */
function Choice({ chosen, items = ITEMS }: { readonly chosen: Chosen; readonly items?: Readonly<Record<string, string>> }) {
  const [value, setValue] = useState("sv");
  return (
    <UiProvider>
      <FieldLabel htmlFor="choice">{LABEL}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          setValue(next);
          chosen(next);
        }}
      >
        <SelectTrigger id="choice" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent aria-label={LABEL} className="max-w-96">
          {Object.entries(items).map(([one, text]) => (
            <SelectItem key={one} value={one}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </UiProvider>
  );
}

const trigger = () => page.getByRole("combobox", { name: LABEL });

/** Shows the select with its three options. */
async function shown(chosen: Chosen = vi.fn()) {
  await render(<Choice chosen={chosen} />);
  return trigger();
}

const list = () => page.getByRole("listbox");
const option = (name: string) => page.getByRole("option", { name, exact: true });

/** The popup of the open list. */
const popup = () => list().element().closest("[data-slot=select-content]") ?? document.body;

/** Presses letters with no time between them: the next one comes before the open list has the focus. */
function typeAtOnce(letters: string): void {
  for (const key of letters) {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  }
}

afterEach(async () => {
  await setForcedColours("none");
});

describe("Select", () => {
  it("the label names the control", async () => {
    const control = await shown();
    await expect.element(control).toHaveTextContent(ITEMS.sv);
    await expect.element(control).toHaveClass("cn-select-trigger", "w-48");
    await expect.element(control).toHaveAttribute("aria-expanded", "false");
  });

  it("the open list has its caller's name, as ARIA asks of a listbox, and the box around it, which is no part of the control, has none", async () => {
    const control = await shown();
    await control.click();
    await expect.element(page.getByRole("listbox", { name: LABEL, exact: true })).toBeVisible();
    expect(popup().getAttribute("role")).toBe("presentation");
    expect(popup().hasAttribute("aria-label")).toBe(false);
    expect([...popup().classList]).toEqual(expect.arrayContaining(["cn-select-content", "max-w-96"]));
  });

  it.each(["{ArrowDown}", "{ArrowUp}", "{ArrowLeft}", "{ArrowRight}", "{Home}", "{End}"])(
    "arrow keys on the closed control may open the list, and change no value: %s",
    async (key) => {
      const chosen = vi.fn<Chosen>();
      const control = await shown(chosen);
      await userEvent.tab();
      await expect.element(control).toHaveFocus();
      await userEvent.keyboard(key);
      await userEvent.keyboard(key);
      expect(chosen).not.toHaveBeenCalled();
      expect(control.element().textContent).toBe(ITEMS.sv);
    },
  );

  it.each(["e", "E", "M", "x"])("a letter typed on the closed control opens the list and changes no value: %s", async (letter) => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await userEvent.tab();
    await userEvent.keyboard(letter);
    await expect.element(list()).toBeVisible();
    expect(chosen).not.toHaveBeenCalled();
    expect(control.element().textContent).toBe(ITEMS.sv);
    await expect.element(option(ITEMS.sv)).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    ["e", ITEMS.en],
    ["E", ITEMS.en],
    ["m", ITEMS.menu],
    ["s", ITEMS.sv],
    // No option starts with it: the list opens on the chosen one.
    ["x", ITEMS.sv],
  ])("the letter that opens the list also moves the highlight to the option that starts with it, which Enter then chooses: %s (plan, G21)", async (letter, name) => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await userEvent.tab();
    await userEvent.keyboard(letter);
    await expect.element(option(name)).toHaveFocus();
    expect(chosen).not.toHaveBeenCalled();
    await userEvent.keyboard("{Enter}");
    await expect.element(control).toHaveTextContent(name);
  });

  const TOWNS = { sv: "Svedala", kalmar: "Kalmar", karlstad: "Karlstad", kiruna: "Kiruna" } as const;

  it.each([
    ["karls", TOWNS.karlstad],
    ["ki", TOWNS.kiruna],
    // The same letter again goes to the next one that starts with it.
    ["kk", TOWNS.karlstad],
  ])("letters typed fast on the closed control look for one option together, also before the open list has the focus: %s", async (letters, name) => {
    const chosen = vi.fn<Chosen>();
    await render(<Choice chosen={chosen} items={TOWNS} />);
    await userEvent.tab();
    await expect.element(trigger()).toHaveFocus();
    typeAtOnce(letters);
    await expect.element(option(name)).toHaveFocus();
    await expect.element(trigger()).toHaveAttribute("aria-expanded", "true");
    expect(chosen).not.toHaveBeenCalled();
  });

  it("a letter on a control whose list does not open chooses nothing", async () => {
    const chosen = vi.fn<Chosen>();
    await render(
      <UiProvider>
        <Select items={ITEMS} value="sv" open={false} onValueChange={chosen}>
          <SelectTrigger aria-label={LABEL}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent aria-label={LABEL}>
            <SelectItem value="sv">{ITEMS.sv}</SelectItem>
            <SelectItem value="en">{ITEMS.en}</SelectItem>
          </SelectContent>
        </Select>
      </UiProvider>,
    );
    await userEvent.tab();
    await userEvent.keyboard("e");
    await expect.element(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(chosen).not.toHaveBeenCalled();
  });

  it("the letters follow the options' texts when those change, as when the page changes its language", async () => {
    const app = await render(<Choice chosen={vi.fn()} items={{ sv: "Bil", en: "Cykel" }} />);
    await trigger().click();
    await expect.element(option("Cykel")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(list()).not.toBeInTheDocument();
    await app.rerender(<Choice chosen={vi.fn()} items={{ sv: "Vagn", en: "Hoj" }} />);
    await trigger().click();
    await expect.element(option("Vagn")).toHaveFocus();
    await userEvent.keyboard("h");
    await expect.element(option("Hoj")).toHaveFocus();
    // The old text's letter finds nothing.
    await userEvent.keyboard("b");
    await expect.element(option("Hoj")).toHaveFocus();
  });

  it("a choice of the option that is chosen already closes the list, and tells the caller nothing", async () => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await control.click();
    await option(ITEMS.sv).click();
    await expect.element(list()).not.toBeInTheDocument();
    await control.click();
    await expect.element(option(ITEMS.sv)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(list()).not.toBeInTheDocument();
    expect(chosen).not.toHaveBeenCalled();
  });

  it("a text that is wider than its place breaks onto more lines, in the control, which grows with it, and in the list, where it ends before the check", async () => {
    const long = `${ITEMS.sv} ${"n".repeat(40)} ${ITEMS.en}`;
    await render(<Choice chosen={vi.fn()} items={{ sv: long, en: ITEMS.en }} />);
    const control = trigger();
    await expect.element(control).toHaveTextContent(long);
    /** Where the text of an element stands, also past the end of its box. */
    const placeOfText = (element: Element | null) => {
      const range = document.createRange();
      range.selectNodeContents(element ?? document.body);
      return range.getBoundingClientRect();
    };
    const words = placeOfText(control.element().querySelector("[data-slot=select-value]"));
    const room = control.element().getBoundingClientRect();
    expect(words.height).toBeGreaterThan(32);
    expect(words.right).toBeLessThanOrEqual(control.element().querySelector("svg")?.getBoundingClientRect().left ?? 0);
    expect(words.top).toBeGreaterThanOrEqual(room.top);
    expect(words.bottom).toBeLessThanOrEqual(room.bottom);
    await control.click();
    await expect.element(option(long)).toBeVisible();
    const inList = placeOfText(option(long).element().querySelector(".cn-select-item-text"));
    expect(inList.right).toBeLessThanOrEqual(option(long).element().querySelector("svg")?.getBoundingClientRect().left ?? 0);
    expect(inList.bottom).toBeLessThanOrEqual(option(long).element().getBoundingClientRect().bottom);
  });

  it("the open list is opaque, so nothing behind it shows through", async () => {
    document.documentElement.style.setProperty("--popover", "rgb(250, 250, 250)");
    onTestFinished(() => {
      document.documentElement.style.removeProperty("--popover");
    });
    const control = await shown();
    await control.click();
    await expect.element(list()).toBeVisible();
    expect(getComputedStyle(popup()).backgroundColor).toBe("rgb(250, 250, 250)");
  });

  it("the open list has an edge in a contrast theme, which drops its shadow", async () => {
    await setForcedColours("active");
    const control = await shown();
    await control.click();
    await expect.element(list()).toBeVisible();
    const { boxShadow, outlineStyle, outlineWidth } = getComputedStyle(popup());
    expect([boxShadow, outlineStyle]).toEqual(["none", "solid"]);
    expect(Number.parseFloat(outlineWidth)).toBeGreaterThanOrEqual(1);
  });

  it("a letter with a modifier key is the browser's, and opens nothing", async () => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await userEvent.tab();
    for (const keys of ["{Control>}e{/Control}", "{Alt>}e{/Alt}", "{Meta>}e{/Meta}"]) {
      await userEvent.keyboard(keys);
    }
    await expect.element(control).toHaveAttribute("aria-expanded", "false");
    expect(chosen).not.toHaveBeenCalled();
  });

  it("moving through the open list changes nothing until an option is chosen, and Enter chooses", async () => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect.element(option(ITEMS.sv)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(option(ITEMS.en)).toHaveFocus();
    // A letter moves in the open list, to the option that starts with it.
    await userEvent.keyboard("m");
    await expect.element(option(ITEMS.menu)).toHaveFocus();
    expect(chosen).not.toHaveBeenCalled();
    expect(control.element().textContent).toBe(ITEMS.sv);
    await userEvent.keyboard("{Enter}");
    expect(chosen.mock.calls).toEqual([["menu"]]);
    await expect.element(list()).not.toBeInTheDocument();
    await expect.element(control).toHaveTextContent(ITEMS.menu);
    await expect.element(control).toHaveFocus();
  });

  it("a click chooses, and the chosen option has its check", async () => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await control.click();
    await expect.element(list()).toBeVisible();
    await expect.element(option(ITEMS.sv)).toHaveAttribute("aria-selected", "true");
    expect(option(ITEMS.sv).element().querySelector("svg")).not.toBeNull();
    expect(option(ITEMS.en).element().querySelector("svg")).toBeNull();
    await option(ITEMS.en).click();
    expect(chosen.mock.calls).toEqual([["en"]]);
    await expect.element(control).toHaveTextContent(ITEMS.en);
  });

  it("Esc closes and focus returns to the trigger, with the value as it was", async () => {
    const chosen = vi.fn<Chosen>();
    const control = await shown(chosen);
    await userEvent.tab();
    // One key at a time: an arrow key that comes before the open list has the focus moves nothing (issue #272).
    await userEvent.keyboard("{Enter}");
    await expect.element(option(ITEMS.sv)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(option(ITEMS.en)).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(list()).not.toBeInTheDocument();
    await expect.element(control).toHaveFocus();
    expect(chosen).not.toHaveBeenCalled();
    expect(control.element().textContent).toBe(ITEMS.sv);
  });

  it("the trigger and the option that the keys reach show the focus ring of every control (plan 2.20)", async () => {
    const control = await shown();
    await userEvent.tab();
    const ring = (element: Element) => {
      const style = getComputedStyle(element);
      return [style.outlineStyle, style.outlineWidth, style.outlineOffset];
    };
    await expect.poll(() => ring(control.element())).toEqual(["solid", "2px", "2px"]);
    await userEvent.keyboard("{Enter}");
    await expect.element(option(ITEMS.sv)).toHaveFocus();
    await expect.poll(() => ring(option(ITEMS.sv).element())).toEqual(["solid", "2px", "2px"]);
  });

  // The watch of test/setup.ts fails each test here that adds one; this test says so itself, with the list open.
  it("it adds no style element, and theme.css hides the scroll bar of a list with scroll arrows", async () => {
    const before = document.querySelectorAll("style").length;
    const many = Array.from({ length: 200 }, (_, index) => String(index + 1));
    await render(
      <UiProvider>
        <Select value="1" onValueChange={vi.fn()}>
          <SelectTrigger aria-label={LABEL}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent aria-label={LABEL}>
            {many.map((value) => (
              <SelectItem key={value} value={value}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </UiProvider>,
    );
    await page.getByRole("combobox", { name: LABEL }).click();
    await expect.element(list()).toHaveClass("base-ui-disable-scrollbar");
    expect(getComputedStyle(list().element()).scrollbarWidth).toBe("none");
    expect(document.querySelectorAll("style")).toHaveLength(before);
  });
});
