// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./dialog.tsx";

const OPEN = "Kortkommandon";
const TITLE = "Kortkommandon på sidan";
const TEXT = "Tangenterna som sidan tar emot.";
const CLOSE = "Stäng";
const DONE = "Klar";

describe("Dialog", () => {
  it("is named by its title, closes with its close button, and gives focus back to its opener", async () => {
    await render(
      <Dialog>
        <DialogTrigger>{OPEN}</DialogTrigger>
        <DialogContent closeLabel={CLOSE} className="max-w-md">
          <DialogHeader>
            <DialogTitle>{TITLE}</DialogTitle>
            <DialogDescription>{TEXT}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose>{DONE}</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );
    const opener = page.getByRole("button", { name: OPEN });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect.element(dialog).toHaveAccessibleDescription(TEXT);
    await expect.element(dialog).toHaveClass("cn-dialog-content", "max-w-md");
    await page.getByRole("button", { name: CLOSE }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(opener).toHaveFocus();
  });

  it("closes with Esc, and gives focus back to its opener", async () => {
    await render(
      <Dialog>
        <DialogTrigger>{OPEN}</DialogTrigger>
        <DialogContent showCloseButton={false}>
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogClose>{DONE}</DialogClose>
        </DialogContent>
      </Dialog>,
    );
    const opener = page.getByRole("button", { name: OPEN });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect.element(dialog).toBeVisible();
    await expect.element(page.getByRole("button", { name: CLOSE })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(opener).toHaveFocus();
  });
});

describe("Sheet", () => {
  it("opens at its side, and leaves the page in use when it is not modal", async () => {
    await render(
      <Dialog modal={false}>
        <DialogTrigger>{OPEN}</DialogTrigger>
        <SheetContent side="left" closeLabel={CLOSE} className="w-96">
          <SheetHeader>
            <SheetTitle>{TITLE}</SheetTitle>
            <SheetDescription>{TEXT}</SheetDescription>
          </SheetHeader>
          <SheetFooter>
            <DialogClose>{DONE}</DialogClose>
          </SheetFooter>
        </SheetContent>
      </Dialog>,
    );
    const opener = page.getByRole("button", { name: OPEN });
    await opener.click();
    const sheet = page.getByRole("dialog", { name: TITLE });
    await expect.element(sheet).toHaveAttribute("data-side", "left");
    await expect.element(sheet).toHaveAccessibleDescription(TEXT);
    await expect.element(sheet).not.toHaveAttribute("aria-modal", "true");
    await page.getByRole("button", { name: CLOSE }).click();
    await expect.element(sheet).not.toBeInTheDocument();
  });

  it("opens on the right by default", async () => {
    await render(
      <Dialog defaultOpen>
        <SheetContent showCloseButton={false}>
          <SheetTitle>{TITLE}</SheetTitle>
        </SheetContent>
      </Dialog>,
    );
    await expect.element(page.getByRole("dialog", { name: TITLE })).toHaveAttribute("data-side", "right");
  });
});
