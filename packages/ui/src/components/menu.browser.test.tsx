// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Menu, MenuContent, MenuGroup, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuReason, MenuSeparator, MenuShortcut, MenuTrigger } from "./menu.tsx";

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const OPEN = t("permission.vouchers.view");
const GROUP = t("scope.bookkeeping");
const BOOK = t("permission.vouchers.book");
const ALTER = t("permission.vouchers.alter");
const REMOVE = t("permission.vouchers.delete");

describe("Menu", () => {
  it("runs the entry that is chosen, and closes", async () => {
    const remove = vi.fn();
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent className="w-64" side="top" align="end">
          <MenuGroup>
            <MenuLabel>{GROUP}</MenuLabel>
            <MenuItem>{BOOK}</MenuItem>
            <MenuItem>
              {ALTER}
              <MenuShortcut>?</MenuShortcut>
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={remove}>
            {REMOVE}
          </MenuItem>
        </MenuContent>
      </Menu>,
    );
    await page.getByRole("button", { name: OPEN }).click();
    const menu = page.getByRole("menu");
    await expect.element(menu).toHaveClass("cn-dropdown-menu-content", "w-64");
    await expect.element(page.getByRole("group", { name: GROUP })).toBeInTheDocument();
    await expect.element(page.getByRole("separator")).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: BOOK })).toHaveAttribute("data-variant", "default");
    const removeItem = page.getByRole("menuitem", { name: REMOVE });
    await expect.element(removeItem).toHaveAttribute("data-variant", "destructive");
    await removeItem.click();
    expect(remove).toHaveBeenCalledTimes(1);
    await expect.element(menu).not.toBeInTheDocument();
  });

  it("moves with the arrow keys, and Esc closes it and gives focus back to its trigger", async () => {
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent>
          <MenuItem>{BOOK}</MenuItem>
          <MenuItem>{ALTER}</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const trigger = page.getByRole("button", { name: OPEN });
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: BOOK })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: ALTER })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
  });

  it("holds radio items, one of them checked, and chooses one with a click", async () => {
    const chosen = vi.fn();
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent>
          <MenuRadioGroup defaultValue="book" onValueChange={chosen}>
            <MenuRadioItem value="book">{BOOK}</MenuRadioItem>
            <MenuRadioItem value="alter" closeOnClick>
              {ALTER}
            </MenuRadioItem>
          </MenuRadioGroup>
        </MenuContent>
      </Menu>,
    );
    await page.getByRole("button", { name: OPEN }).click();
    await expect.element(page.getByRole("menuitemradio", { name: BOOK })).toHaveAttribute("aria-checked", "true");
    await expect.element(page.getByRole("menuitemradio", { name: ALTER })).toHaveAttribute("aria-checked", "false");
    await page.getByRole("menuitemradio", { name: ALTER }).click();
    expect(chosen).toHaveBeenLastCalledWith("alter", expect.anything());
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  });

  it("is opaque, so its texts keep their contrast over the sidebar of every menu colour that it opens over (theming.md)", async () => {
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent>
          <MenuItem>{BOOK}</MenuItem>
        </MenuContent>
      </Menu>,
    );
    await page.getByRole("button", { name: OPEN }).click();
    const style = getComputedStyle(page.getByRole("menu").element());
    expect([style.backgroundColor, style.opacity]).toEqual(["oklch(1 0 0)", "1"]);
  });

  it("shows the focus ring of every control on the item that the keys reach (plan 2.15)", async () => {
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent>
          <MenuItem>{BOOK}</MenuItem>
        </MenuContent>
      </Menu>,
    );
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    const item = page.getByRole("menuitem", { name: BOOK });
    await expect.element(item).toHaveFocus();
    const style = getComputedStyle(item.element());
    await expect.poll(() => [style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual(["solid", "2px", "2px"]);
  });

  it("shows that ring, and the reason, in full on an item that cannot be chosen now, with focus and without: only its other parts are dimmed (rules.md, section 4)", async () => {
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent>
          <MenuItem>{REMOVE}</MenuItem>
          <MenuItem disabled>
            {BOOK}
            <MenuReason>{GROUP}</MenuReason>
          </MenuItem>
          <MenuRadioGroup value="alter">
            <MenuRadioItem value="alter" disabled>
              {ALTER}
              <MenuReason>{GROUP}</MenuReason>
            </MenuRadioItem>
          </MenuRadioGroup>
          <MenuItem disabled aria-busy>
            {OPEN}
          </MenuItem>
        </MenuContent>
      </Menu>,
    );
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: REMOVE })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    const items = [page.getByRole("menuitem", { name: BOOK }), page.getByRole("menuitemradio", { name: ALTER })];
    /** Each part of an item that shows a text or an icon, and how opaque the item and the part are. */
    const parts = (item: Element) => [...item.childNodes].map((part) => (part instanceof Element ? `${part.textContent}: ${getComputedStyle(part).opacity} of ${getComputedStyle(item).opacity}` : "a bare text"));
    for (const [place, item] of items.entries()) {
      await expect.element(item).toHaveFocus();
      const style = getComputedStyle(item.element());
      expect([style.outlineStyle, style.outlineWidth]).toEqual(["solid", "2px"]);
      expect(parts(page.getByRole("menuitem", { name: BOOK }).element()), `with focus on item ${String(place)}`).toEqual([`${BOOK}: 0.5 of 1`, `${GROUP}: 1 of 1`]);
      expect(parts(page.getByRole("menuitemradio", { name: ALTER }).element()), `with focus on item ${String(place)}`).toEqual([": 0.5 of 1", `${ALTER}: 0.5 of 1`, `${GROUP}: 1 of 1`]);
      await userEvent.keyboard("{ArrowDown}");
    }
    // The reason is no part of the item's name: a screen reader reads it as the description that the caller gives.
    await expect.element(page.getByRole("menuitem", { name: BOOK })).toHaveAccessibleName(BOOK);
    // An item whose action runs is busy, not one that cannot be chosen: nothing of it is dimmed.
    expect(parts(page.getByRole("menuitem", { name: OPEN }).element())).toEqual([`${OPEN}: 1 of 1`]);
  });
});
