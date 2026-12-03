// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Menu, MenuContent, MenuGroup, MenuItem, MenuLabel, MenuSeparator, MenuShortcut, MenuTrigger } from "./menu.tsx";

const OPEN = "Användarmeny";
const GROUP = "Konto";
const LANGUAGE = "Språk";
const KEYS = "Kortkommandon";
const LEAVE = "Logga ut från NortFox";

describe("Menu", () => {
  it("runs the entry that is chosen, and closes", async () => {
    const leave = vi.fn();
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent className="w-64" side="top" align="end">
          <MenuGroup>
            <MenuLabel>{GROUP}</MenuLabel>
            <MenuItem>{LANGUAGE}</MenuItem>
            <MenuItem>
              {KEYS}
              <MenuShortcut>?</MenuShortcut>
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={leave}>
            {LEAVE}
          </MenuItem>
        </MenuContent>
      </Menu>,
    );
    await page.getByRole("button", { name: OPEN }).click();
    const menu = page.getByRole("menu");
    await expect.element(menu).toHaveClass("cn-dropdown-menu-content", "w-64");
    await expect.element(page.getByRole("group", { name: GROUP })).toBeInTheDocument();
    await expect.element(page.getByRole("separator")).toBeInTheDocument();
    await expect.element(page.getByRole("menuitem", { name: LANGUAGE })).toHaveAttribute("data-variant", "default");
    const leaveItem = page.getByRole("menuitem", { name: LEAVE });
    await expect.element(leaveItem).toHaveAttribute("data-variant", "destructive");
    await leaveItem.click();
    expect(leave).toHaveBeenCalledTimes(1);
    await expect.element(menu).not.toBeInTheDocument();
  });

  it("moves with the arrow keys, and Esc closes it and gives focus back to its trigger", async () => {
    await render(
      <Menu>
        <MenuTrigger>{OPEN}</MenuTrigger>
        <MenuContent>
          <MenuItem>{LANGUAGE}</MenuItem>
          <MenuItem>{KEYS}</MenuItem>
        </MenuContent>
      </Menu>,
    );
    const trigger = page.getByRole("button", { name: OPEN });
    await userEvent.tab();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: LANGUAGE })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(page.getByRole("menuitem", { name: KEYS })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
  });
});
