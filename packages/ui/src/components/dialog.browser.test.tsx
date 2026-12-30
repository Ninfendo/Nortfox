// SPDX-License-Identifier: AGPL-3.0-only

import { sv, translator } from "@nortfox/i18n";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { Button } from "./button.tsx";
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

// The texts come from the catalogue, as a screen's do. A test needs some
// text, not a particular one, so each is a key whose text suits its part.
const { t } = translator("sv", sv);
const OPEN = t("mail.reset.link");
const TITLE = t("mail.reset.subject");
const TEXT = t("mail.reset.body");
const CLOSE = t("dialog.close");
const DONE = t("permission.supplier-invoices.save");
const BEHIND = t("permission.vouchers.book");

/** The colours of the picture that the screen shows of an element, down its middle, each as "red green blue". */
async function coloursDown(element: Element): Promise<string[]> {
  const png = Uint8Array.from(atob(await page.screenshot({ element, save: false })), (character) => character.charCodeAt(0));
  const picture = await createImageBitmap(new Blob([png], { type: "image/png" }));
  const context = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
  if (context === null) {
    throw new Error("The browser gives no canvas.");
  }
  context.drawImage(picture, 0, 0);
  const { data } = context.getImageData(Math.floor(picture.width / 2), 0, 1, picture.height);
  return Array.from({ length: picture.height }, (_row, at) => data.slice(at * 4, at * 4 + 3).join(" "));
}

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

  it("keeps what it holds while it is closed when it is told to, off the screen and out of reach, and shows it again", async () => {
    const dialog = (open: boolean) => (
      <Dialog open={open}>
        <DialogContent showCloseButton={false} keepMounted>
          <DialogTitle>{TITLE}</DialogTitle>
          <input aria-label={TEXT} />
        </DialogContent>
      </Dialog>
    );
    const shown = await render(dialog(true));
    const field = page.getByRole("textbox");
    await field.fill("made-up text");
    await shown.rerender(dialog(false));
    await expect.poll(() => page.getByRole("dialog").elements()).toEqual([]);
    expect(document.querySelector("input")?.checkVisibility()).toBe(false);
    await shown.rerender(dialog(true));
    await expect.element(page.getByRole("dialog", { name: TITLE })).toBeVisible();
    await expect.element(field).toHaveValue("made-up text");
  });

  it.each([
    { window: [801, 600], dialog: [420, 219] },
    { window: [800, 601], dialog: [421, 220] },
    { window: [800, 600], dialog: [420, 220] },
  ])("stands in the middle of the window on whole pixels, so a line in it, such as a field's border, is as sharp and as strong as its colour: $window px and $dialog px (#228)", async ({ window: [width = 0, height = 0], dialog: [wide = 0, high = 0] }) => {
    onTestFinished(() => page.viewport(1280, 800));
    await page.viewport(width, height);
    await render(
      <Dialog defaultOpen>
        <DialogContent showCloseButton={false} style={{ width: wide, height: high, maxWidth: "none" }}>
          <DialogTitle>{TITLE}</DialogTitle>
          <hr style={{ margin: 0, border: 0, borderTop: "1px solid rgb(0 0 200)" }} />
        </DialogContent>
      </Dialog>,
    );
    const dialog = page.getByRole("dialog", { name: TITLE });
    await expect.element(dialog).toBeVisible();
    // It zooms in as it opens.
    await expect.poll(() => document.getAnimations().filter((one) => one.playState === "running")).toEqual([]);
    const place = dialog.element().getBoundingClientRect();
    expect([place.width, place.height]).toEqual([wide, high]);
    expect(Math.abs(place.left - (width - wide) / 2)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(place.top - (height - high) / 2)).toBeLessThanOrEqual(0.5);
    const blue = (await coloursDown(dialog.element())).filter((colour) => {
      const [red = 0, , third = 0] = colour.split(" ").map(Number);
      return third - red > 20;
    });
    expect(blue).toEqual(["0 0 200"]);
  });

  it("shows the whole focus ring of each control that Tab and Shift+Tab scroll to in a dialog higher than the window (#207)", async () => {
    onTestFinished(() => page.viewport(1280, 800));
    await page.viewport(1280, 300);
    await render(
      <Dialog open>
        <DialogContent showCloseButton={false} className="max-w-md">
          <DialogTitle>{TITLE}</DialogTitle>
          {Array.from({ length: 12 }, (_button, at) => (
            <Button key={at}>{`${DONE} ${String(at)}`}</Button>
          ))}
        </DialogContent>
      </Dialog>,
    );
    const dialog = page.getByRole("dialog", { name: TITLE }).element();
    await expect.poll(() => dialog.getAnimations({ subtree: true })).toEqual([]);
    /** What has focus, and whether its ring, 4 px outside it, lies in the part of the dialog that shows. */
    const seen = () => {
      const now = (document.activeElement ?? document.body).getBoundingClientRect();
      const top = dialog.getBoundingClientRect().top + dialog.clientTop;
      return [document.activeElement?.textContent, now.top - 4 >= top - 0.5 && now.bottom + 4 <= top + dialog.clientHeight + 0.5];
    };
    const names = Array.from({ length: 12 }, (_button, at) => `${DONE} ${String(at)}`);
    await expect.element(page.getByRole("button", { name: `${DONE} 0`, exact: true })).toHaveFocus();
    for (const [key, shown] of [["{Tab}", names.slice(1)], ["{Shift>}{Tab}{/Shift}", names.slice(0, -1).reverse()]] as const) {
      for (const name of shown) {
        await userEvent.keyboard(key);
        expect(seen()).toEqual([name, true]);
      }
    }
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

  it("lets Tab go on past its last control when it is not modal, with no stop on Base UI's own focus guard, and keeps Tab inside while it is modal", async () => {
    /** A sheet that no trigger of its own opened, as the side panel is. */
    const sheet = (modal: boolean) => (
      <>
        <button type="button">{BEHIND}</button>
        <Dialog modal={modal} open disablePointerDismissal={!modal}>
          <SheetContent showCloseButton={false}>
            <SheetTitle>{TITLE}</SheetTitle>
            <DialogClose>{CLOSE}</DialogClose>
            <DialogClose>{DONE}</DialogClose>
          </SheetContent>
        </Dialog>
      </>
    );
    const { rerender } = await render(sheet(false));
    const [first, last, behind] = [CLOSE, DONE, BEHIND].map((name) => page.getByRole("button", { name, exact: true }));
    /** Tab from the sheet's last control, until a control has focus: the page is a frame here, and past its end stand the browser's own. */
    const past = async () => {
      (last?.element() as HTMLElement).focus();
      for (let press = 0; press === 0 || (press < 30 && document.activeElement === document.body); press += 1) {
        await userEvent.keyboard("{Tab}");
      }
      return document.activeElement;
    };
    // The sheet takes focus a frame after it opened. When that frame comes late, it would take the focus that a Tab has just moved.
    await expect.poll(() => document.activeElement).toBe(first?.element());
    expect(await past()).toBe(behind?.element());
    await rerender(sheet(true));
    await expect.poll(past).toBe(first?.element());
    await rerender(sheet(false));
    expect(await past()).toBe(behind?.element());
  });

  it("opens on the right by default, and dims the page behind it when it is modal", async () => {
    await render(
      <Dialog defaultOpen>
        <SheetContent showCloseButton={false}>
          <SheetTitle>{TITLE}</SheetTitle>
        </SheetContent>
      </Dialog>,
    );
    await expect.element(page.getByRole("dialog", { name: TITLE })).toHaveAttribute("data-side", "right");
    expect(document.querySelector("[data-slot=sheet-overlay]")).not.toBeNull();
  });

  it.each([
    ["a sheet", <SheetContent key="sheet" showCloseButton={false}><SheetTitle>{TITLE}</SheetTitle></SheetContent>],
    ["a dialog", <DialogContent key="dialog" showCloseButton={false}><DialogTitle>{TITLE}</DialogTitle></DialogContent>],
  ])("leaves the page behind %s in use when it is not modal: no backdrop covers it", async (_case, content) => {
    const behind = vi.fn();
    await render(
      <>
        <button type="button" onClick={behind}>
          {BEHIND}
        </button>
        <Dialog modal={false} defaultOpen>
          {content}
        </Dialog>
      </>,
    );
    await expect.element(page.getByRole("dialog", { name: TITLE })).toBeVisible();
    expect(document.querySelector("[data-slot=sheet-overlay], [data-slot=dialog-overlay]")).toBeNull();
    await page.getByRole("button", { name: BEHIND }).click({ timeout: 2000 });
    expect(behind).toHaveBeenCalledTimes(1);
  });
});
