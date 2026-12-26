// SPDX-License-Identifier: AGPL-3.0-only

// What axe finds in each state of the login page's BankID view by the QR way
// (issue #153, section 9, W13; docs/design/screens/login.md, section 1): no
// violation by the tags of WCAG 2.2 AA, in light and in dark mode, on a
// phone and on a computer. The Playwright specs ask axe about the pages of a
// server that runs (e2e/support/pages.ts), and that server has no BankID, so
// this asks it here, about each state that the made-up server can give.

import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { VIEW_STATES } from "../../test/bankid-states.ts";
import { bankId, openBankId } from "../../test/bankid-view.ts";
import { bankIdServer, type BankIdServer } from "../../test/bankid.ts";
import { setColourScheme } from "../../test/colour-scheme.ts";
import type { HeldClock } from "../../test/held-clock.ts";
import { holdOrderClock } from "../../test/order-clock.ts";
import { drawn } from "../../test/privacy-notice.ts";

let clock: HeldClock;
let server: BankIdServer;

beforeEach(() => {
  clock = holdOrderClock(Date.UTC(2090, 2, 15, 9));
  server = bankIdServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
  await setColourScheme("light");
  await page.viewport(1280, 800);
});

/** Waits until the page's motion has ended, but for the kind that never ends, as a skeleton's: axe would read its colours half way. */
async function still(): Promise<void> {
  await expect.poll(() => document.getAnimations().some((animation) => animation.playState === "running" && animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)).toBe(false);
}

/** What axe finds on the page by the tags of WCAG 2.2 AA, each as its rule and its nodes. */
async function violations(): Promise<string[]> {
  await still();
  const { violations: found } = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"], resultTypes: ["violations"] });
  return found.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`);
}

describe("the BankID view by the QR way", () => {
  it.each(VIEW_STATES)("has no violation that axe finds in $name", async ({ show }) => {
    await show(server, clock);
    await drawn();
    for (const mode of ["light", "dark"] as const) {
      await setColourScheme(mode);
      await expect.poll(() => document.documentElement.classList.contains("dark")).toBe(mode === "dark");
      for (const width of [320, 1280]) {
        await page.viewport(width, 800);
        expect(await violations(), `in ${mode} mode at ${String(width)} px`).toEqual([]);
      }
    }
  });

  it("would show one here, had it one", async () => {
    await openBankId(server);
    await drawn();
    bankId.code().element().removeAttribute("aria-label");
    expect(await violations()).toEqual([expect.stringMatching(/^button-name: /)]);
  });
});
