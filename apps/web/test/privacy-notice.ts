// SPDX-License-Identifier: AGPL-3.0-only

// The link to the operator's privacy notice on the login page and on the
// invitation page (issue #245; docs/design/screens/login.md, sections 3
// and 7), as both pages' tests read it: its name in the issue's own words,
// that it is the last line of the card, the places of all that stands above
// it, and the calls that give no link. The addresses are made up.

import type { Operations, OperatorLinks } from "@nortfox/client";
import { expect, onTestFinished, vi } from "vitest";
import { page } from "vitest/browser";
import { CALL_TIMEOUT_MS } from "../src/api/call.ts";
import { BOTH_LINKS, refusal } from "./fake-client.ts";
import { dropped, goOffline } from "./online.ts";

/** The link by its whole name, which also says that it opens in a new tab. */
export const noticeLink = (language: "sv" | "en" = "sv") =>
  page.getByRole("link", { name: language === "sv" ? "Integritetsmeddelande öppnas i en ny flik" : "Privacy notice opens in a new tab", exact: true });

/** The address of each link of the page that opens in a new tab or leads to another site. */
export const linksOut = (): readonly (string | null)[] => [...document.querySelectorAll('a[target], a[href^="http"]')].map((link) => link.getAttribute("href"));

/** Waits for the look and its fonts, since a text is as wide as its font makes it. */
export async function drawn(): Promise<void> {
  await expect.poll(() => document.documentElement.classList.contains("style-nova"), { timeout: 10_000 }).toBe(true);
  // The page's layout asks for its fonts, and then they load.
  document.body.getBoundingClientRect();
  await document.fonts.ready;
}

/** The link shows, leads to the notice, and is the last line of the page's card: the last in the document, and under all else on the screen. */
export async function expectLastLine(language: "sv" | "en" = "sv"): Promise<void> {
  await expect.element(noticeLink(language)).toBeVisible();
  await expect.element(noticeLink(language)).toHaveAttribute("href", BOTH_LINKS.privacyNotice);
  const link = noticeLink(language).element();
  const card = document.querySelector("#content > div");
  expect(card?.lastElementChild).toBe(link);
  const others = [...(card?.children ?? [])].filter((one) => one !== link && one.checkVisibility());
  expect(others.length).toBeGreaterThan(0);
  for (const other of others) {
    expect(other.getBoundingClientRect().bottom).toBeLessThanOrEqual(link.getBoundingClientRect().top);
  }
  expect(linksOut()).toEqual([BOTH_LINKS.privacyNotice]);
}

/** Each field, button and link that shows in the card, but the notice's: what it is, its value, and its place and size. */
export function placesAbove(): readonly string[] {
  return [...document.querySelectorAll<HTMLElement>("#content :is(input, button, a, [role=radio], h1, p)")]
    .filter((one) => one.checkVisibility() && one.getAttribute("href") !== BOTH_LINKS.privacyNotice)
    .map((one) => {
      const { x, y, width, height } = one.getBoundingClientRect();
      return `${one.tagName} ${one.getAttribute("name") ?? one.textContent}: ${one instanceof HTMLInputElement ? one.value : ""} at ${[x, y, width, height].map((side) => side.toFixed(2)).join(" ")}`;
    });
}

/** The ways that the call gives no answer (issue #245). */
export const NO_ANSWER = ["a failed call", "a call with no answer in 30 seconds", "a browser that is offline"] as const;

/**
 * getOperatorLinks whose first call gives no answer in the way given, and
 * whose later ones answer with both addresses. Call it before the page
 * shows; `settled` waits until that first call has ended.
 */
export function noAnswerFirst(way: (typeof NO_ANSWER)[number]) {
  const ended = vi.fn();
  const getOperatorLinks = vi.fn<Operations["getOperatorLinks"]>(() => Promise.resolve(BOTH_LINKS));
  getOperatorLinks.mockImplementationOnce(({ signal } = {}) => {
    if (way === "a call with no answer in 30 seconds") {
      return new Promise<OperatorLinks>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          ended();
          reject(new DOMException("The call gave up.", "AbortError"));
        });
      });
    }
    ended();
    return Promise.reject(way === "a failed call" ? refusal(500, "internal-error", "Made-up detail of internal-error.") : dropped());
  });
  const timesOut = way === "a call with no answer in 30 seconds";
  if (way === "a browser that is offline") {
    goOffline();
  } else if (timesOut) {
    // The page's timers are the test's, so the call gives up by its own timer with no wait of 30 seconds.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
  }
  const settled = async () => {
    await expect.poll(() => getOperatorLinks.mock.calls.length, { timeout: 10_000 }).toBe(1);
    if (timesOut) {
      expect(ended).not.toHaveBeenCalled();
      vi.advanceTimersByTime(CALL_TIMEOUT_MS);
      vi.useRealTimers();
    }
    await expect.poll(() => ended.mock.calls.length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
  };
  return { getOperatorLinks, settled };
}
