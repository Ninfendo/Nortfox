// SPDX-License-Identifier: AGPL-3.0-only

// How a dialog of /me, or a section, looks in a window of a width (issue
// #148, X5 and X7), for the states that a server that runs does not give:
// nothing scrolls sideways or is cut off, and axe finds no violation in
// light or in dark mode.

import axe from "axe-core";
import { expect } from "vitest";
import { NO_SIDE_MENU } from "../src/me/profile-layout.tsx";
import { setColourScheme } from "./colour-scheme.ts";

/** Waits until the page's motion has ended, but for the kind that never ends, as a skeleton's and a spinner's: axe would read its colours half way. */
export async function still(): Promise<void> {
  await expect.poll(() => document.getAnimations().some((animation) => animation.playState === "running" && animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)).toBe(false);
}

/** The page and `box` scroll nothing sideways in a window of `width`, `box` is inside it, and each text, field and button of `box` is whole and inside `box`. */
export async function expectNothingCut(box: Element, width: number): Promise<void> {
  const at = `at ${String(width)} px`;
  // The page takes its other layout a moment after the window has become narrow, or wide: "Avsnitt" then stands in the side menu's place, or the side menu in its.
  await expect.poll(() => ({ width: window.innerWidth, laidOut: (document.querySelector("nav [role=combobox]") !== null) === matchMedia(NO_SIDE_MENU).matches }), { message: at }).toEqual({ width, laidOut: true });
  await still();
  expect(document.documentElement.scrollWidth, at).toBeLessThanOrEqual(width);
  expect(box.scrollWidth, at).toBeLessThanOrEqual(box.clientWidth);
  const place = box.getBoundingClientRect();
  expect([place.left >= 0, place.right <= width], at).toEqual([true, true]);
  const parts = [...box.querySelectorAll<HTMLElement>("h2, h3, p, li, label, input, button, svg[role=img]")].filter((part) => part.checkVisibility() && part.getBoundingClientRect().width > 1);
  expect(parts.length, at).toBeGreaterThan(3);
  for (const part of parts) {
    const what = `${part.tagName} ${part.textContent} ${at}`;
    const { left, right, height } = part.getBoundingClientRect();
    expect([left >= place.left, right <= place.right], what).toEqual([true, true]);
    // A field on one line may hold more than it shows.
    if (!(part instanceof HTMLInputElement) || part.value === "") {
      expect(part.scrollWidth, what).toBeLessThanOrEqual(Math.max(part.clientWidth, Math.ceil(right - left)));
    }
    if (part instanceof HTMLButtonElement) {
      expect(height, what).toBeGreaterThanOrEqual(24);
    }
  }
}

/** axe finds no violation of WCAG 2.2 at level AA on the page, in light and in dark mode. */
export async function expectAxeFindsNothing(): Promise<void> {
  for (const mode of ["light", "dark"] as const) {
    await setColourScheme(mode);
    await expect.poll(() => document.documentElement.classList.contains("dark")).toBe(mode === "dark");
    await still();
    const { violations } = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"], resultTypes: ["violations"] });
    expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`), mode).toEqual([]);
  }
}
