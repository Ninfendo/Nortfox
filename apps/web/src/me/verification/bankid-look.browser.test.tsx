// SPDX-License-Identifier: AGPL-3.0-only

// How the choice of BankID looks and is worked with the keyboard, in the
// verification dialog of the row Namn (issue #148, X5 to X7; docs/design/
// rules.md, sections 7 and 9; docs/design/screens/profile.md, The
// verification dialog). The Playwright specs ask the same of the other
// dialogs of /me on a server that runs, which has no BankID, so this asks it
// here, in each state that the made-up server can give: no sideways scroll
// and no text cut off at 320 and 360 px, the whole code in the window as it
// first shows, no violation that axe finds in light or in dark mode, and the
// controls in Tab's order.

import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { qrCode } from "../../../test/bankid.ts";
import { BANKID_SESSION, ORDER_FAILED, asksForName, choice, choosesBankId, primary, secondPressPassed, startsOrder, verificationServer, type VerificationServer } from "../../../test/bankid-verification.ts";
import { setColourScheme } from "../../../test/colour-scheme.ts";
import { deferred, refusal } from "../../../test/fake-client.ts";
import type { HeldClock } from "../../../test/held-clock.ts";
import { holdOrderClock } from "../../../test/order-clock.ts";
import { password, personServer, row } from "../../../test/personal-rows.ts";
import { ME_TEXTS } from "../../../test/profile.ts";
import { drawn } from "../../../test/privacy-notice.ts";
import { renderApp } from "../../../test/render-app.tsx";

const { t } = ME_TEXTS.sv;

let clock: HeldClock;
let order: VerificationServer;

beforeEach(async () => {
  await page.viewport(1280, 800);
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  order = verificationServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await setColourScheme("light");
  await page.viewport(1280, 800);
});

/** Opens the dialog of the row Namn in a session from a BankID login. */
async function opens() {
  await renderApp(personServer(BANKID_SESSION).client(order.operations), "/me");
  await expect.poll(() => row("Namn")).toBeDefined();
  await asksForName();
}

const dialogOf = () => page.getByRole("dialog").element();

/** The states of the choice, and how the person comes to each from the open dialog. */
const STATES: readonly { readonly name: string; readonly comes: () => Promise<void> }[] = [
  { name: "the password with the choice", comes: () => Promise.resolve() },
  { name: "BankID chosen", comes: choosesBankId },
  {
    name: "a start that waits",
    comes: async () => {
      order.start = () => deferred<never>().promise;
      await choosesBankId();
      await userEvent.click(primary());
      await expect.poll(() => document.querySelector("[role=dialog] [data-slot=loading]")).not.toBeNull();
    },
  },
  { name: "the code", comes: startsOrder },
  {
    name: "an order that failed",
    comes: async () => {
      order.collect = () => Promise.resolve({ status: "failed", hintCode: "userCancel" });
      await startsOrder();
      await clock.pass(1000);
      await expect.element(choice.alert()).toHaveTextContent(ORDER_FAILED);
    },
  },
  {
    name: "BankID's maintenance",
    comes: async () => {
      order.start = () => Promise.reject(refusal(503, "bankid-unavailable", "Made-up detail.", {}, 1));
      await choosesBankId();
      await userEvent.click(primary());
      await clock.pass(3000);
      await expect.element(choice.alert()).toHaveAttribute("data-look", "warning");
    },
  },
  {
    name: "a start that the server failed",
    comes: async () => {
      order.start = () => Promise.reject(refusal(500, "internal-error", "Made-up detail.", { errorId: "0f1e2d3c-4b5a-4697-8877-665544332211" }));
      await choosesBankId();
      await userEvent.click(primary());
      await expect.element(page.getByRole("button", { name: t("outside.copy-error-id"), exact: true })).toBeVisible();
    },
  },
];

/** Waits until the page's motion has ended, but for the kind that never ends, as a skeleton's and a spinner's: axe would read its colours half way. */
async function still(): Promise<void> {
  await expect.poll(() => document.getAnimations().some((animation) => animation.playState === "running" && animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)).toBe(false);
}

describe.each(STATES)("$name", ({ comes }) => {
  it("does not scroll sideways and cuts no text off, at 320 px, 360 px and 1280 px, and axe finds nothing in light and in dark mode", async () => {
    await opens();
    await comes();
    await drawn();
    for (const width of [320, 360, 1280]) {
      await page.viewport(width, 640);
      await still();
      const at = `at ${String(width)} px`;
      const dialog = dialogOf();
      expect(document.documentElement.scrollWidth, at).toBeLessThanOrEqual(width);
      expect(dialog.scrollWidth, at).toBeLessThanOrEqual(dialog.clientWidth);
      const place = dialog.getBoundingClientRect();
      expect([place.left >= 0, place.right <= width], at).toEqual([true, true]);
      const parts = [...dialog.querySelectorAll<HTMLElement>("h2, p, label, input, button, svg[role=img]")].filter((part) => part.checkVisibility() && part.getBoundingClientRect().width > 1);
      expect(parts.length, at).toBeGreaterThan(3);
      for (const part of parts) {
        const what = `${part.tagName} ${part.textContent} ${at}`;
        const { left, right, height } = part.getBoundingClientRect();
        expect([left >= place.left, right <= place.right], what).toEqual([true, true]);
        expect(part.scrollWidth, what).toBeLessThanOrEqual(Math.max(part.clientWidth, Math.ceil(right - left)));
        if (part instanceof HTMLButtonElement) {
          expect(height, what).toBeGreaterThanOrEqual(24);
        }
      }
    }
    for (const mode of ["light", "dark"] as const) {
      await setColourScheme(mode);
      await expect.poll(() => document.documentElement.classList.contains("dark")).toBe(mode === "dark");
      await still();
      const { violations } = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"], resultTypes: ["violations"] });
      expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`), mode).toEqual([]);
    }
  });
});

describe("the code", () => {
  it.each([
    { width: 320, height: 400 },
    { width: 360, height: 640 },
  ])("is whole inside a window of $width by $height px as it first shows, black on white, also in dark mode, and moves nothing after that", async ({ width, height }) => {
    await setColourScheme("dark");
    await page.viewport(width, height);
    await opens();
    await startsOrder();
    const inside = () => {
      const { top, bottom } = choice.code().element().getBoundingClientRect();
      const box = dialogOf().getBoundingClientRect();
      return top >= Math.max(box.top, 0) && bottom <= Math.min(box.bottom, height);
    };
    await expect.poll(inside).toBe(true);
    const code = choice.code().element();
    expect(getComputedStyle(code.parentElement ?? code).backgroundColor).toBe("rgb(255, 255, 255)");
    expect(code.querySelector("path")?.getAttribute("fill")).toBe("#000");
    // The person scrolls on, and the next code leaves the dialog where it is.
    dialogOf().scrollTop = 0;
    const { scrollTop } = dialogOf();
    const before = choice.drawn();
    await clock.pass(1000);
    expect(choice.drawn()).not.toBe(before);
    expect(dialogOf().scrollTop).toBe(scrollTop);
  });

  it("has its name, and is read out as no news: only the dialog's status is", async () => {
    await opens();
    await startsOrder();
    expect(choice.code().element().closest("[aria-live], [role=status], [role=alert]")).toBeNull();
    expect(choice.said()).toBe("Väntar på BankID.");
    expect(dialogOf().outerHTML).not.toContain(qrCode(1, 0));
  });
});

describe("with the keyboard alone", () => {
  /** The control that Tab gives the focus to. The dialog's guard at each end takes it first, and passes it on a moment later. */
  async function next() {
    await userEvent.tab();
    await expect.poll(() => document.activeElement?.hasAttribute("data-base-ui-focus-guard")).toBe(false);
    return document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? document.activeElement?.tagName;
  }

  it("the choice, the way back, an order and Avbryt are each reached in the order that they stand in, and the focus is never lost", async () => {
    await opens();
    expect([await next(), await next()]).toEqual([t("login.show-password"), "Verifiera med BankID"]);
    await userEvent.keyboard("{Enter}");
    await expect.element(choice.password()).toHaveFocus();
    expect([await next(), await next(), await next()]).toEqual(["Avbryt", "Verifiera", "Använd lösenord i stället"]);
    await userEvent.keyboard("{Enter}");
    await expect.element(password()).toHaveFocus();
    await next();
    await next();
    await userEvent.keyboard("{Enter}");
    await next();
    await next();
    await userEvent.keyboard("{Enter}");
    await expect.element(choice.code()).toBeVisible();
    // The busy button keeps the focus, and Tab goes round as before.
    await expect.element(primary()).toHaveFocus();
    expect([await next(), await next()]).toEqual(["Använd lösenord i stället", "Avbryt"]);
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Spara", exact: true })).toHaveFocus();
  });

  it("a held Enter on Verifiera med BankID chooses it once, and does not go back or start an order", async () => {
    await opens();
    (choice.bankId().element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter>5/}");
    await expect.element(choice.password()).toHaveFocus();
    await clock.pass(1000);
    await expect.element(choice.chosen()).toBeVisible();
    expect(order.calls).toEqual([]);
  });

  it("the second half of a double-click on either way of the switch does nothing", async () => {
    await opens();
    await userEvent.dblClick(choice.bankId());
    await expect.element(choice.password()).toHaveFocus();
    await secondPressPassed();
    await userEvent.dblClick(choice.password());
    await expect.element(password()).toHaveFocus();
    await expect.element(choice.bankId()).toBeVisible();
    expect(order.calls).toEqual([]);
  });
});
