// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./popover.tsx";

const TRIGGER = "Byt företag";
const TITLE = "Företag";
const TEXT = "Välj det företag du vill arbeta i.";
const TIP = "Visar kortkommandon";

describe("Popover", () => {
  it("opens from its trigger, and Esc closes it and gives focus back to the trigger", async () => {
    await render(
      <Popover>
        <PopoverTrigger>{TRIGGER}</PopoverTrigger>
        <PopoverContent className="w-80" side="top" align="start">
          <PopoverHeader>
            <PopoverTitle>{TITLE}</PopoverTitle>
            <PopoverDescription>{TEXT}</PopoverDescription>
          </PopoverHeader>
        </PopoverContent>
      </Popover>,
    );
    const trigger = page.getByRole("button", { name: TRIGGER });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog).toHaveAccessibleDescription(TEXT);
    await expect.element(dialog).toHaveClass("cn-popover-content", "w-80");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(trigger).toHaveFocus();
  });
});

describe("Tooltip", () => {
  it("shows its text while its trigger has focus", async () => {
    await render(
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger>{TRIGGER}</TooltipTrigger>
          <TooltipContent className="max-w-sm" side="bottom">
            {TIP}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    await userEvent.tab();
    await expect.element(page.getByText(TIP)).toBeVisible();
    await expect.element(page.getByText(TIP)).toHaveClass("cn-tooltip-content", "max-w-sm");
  });
});
