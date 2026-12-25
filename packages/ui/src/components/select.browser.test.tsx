// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { FieldLabel } from "./field.tsx";
import { UiProvider } from "./provider.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const LABEL = t("user-menu.language");
const ITEMS = { sv: t("language.sv"), en: t("language.en"), menu: t("frame.menu") };

/** What a select tells its caller: the value that is chosen. */
type Chosen = (value: string | null) => void;

/** A labelled select with three options, of which Svenska is chosen. */
async function shown(chosen: Chosen = vi.fn()) {
  await render(
    <UiProvider>
      <FieldLabel htmlFor="choice">{LABEL}</FieldLabel>
      <Select
        items={ITEMS}
        defaultValue="sv"
        onValueChange={(value) => {
          chosen(value);
        }}
      >
        <SelectTrigger id="choice" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-w-96">
          {Object.entries(ITEMS).map(([value, text]) => (
            <SelectItem key={value} value={value}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </UiProvider>,
  );
  return page.getByRole("combobox", { name: LABEL });
}

const list = () => page.getByRole("listbox");
const option = (name: string) => page.getByRole("option", { name, exact: true });

describe("Select", () => {
  it("the label names the control", async () => {
    const control = await shown();
    await expect.element(control).toHaveTextContent(ITEMS.sv);
    await expect.element(control).toHaveClass("cn-select-trigger", "w-48");
    await expect.element(control).toHaveAttribute("aria-expanded", "false");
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
    await userEvent.keyboard("{Enter}{ArrowDown}");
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
        <Select defaultValue="1">
          <SelectTrigger aria-label={LABEL}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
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
