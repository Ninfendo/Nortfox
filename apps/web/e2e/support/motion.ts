// SPDX-License-Identifier: AGPL-3.0-only

// A page's motion, which a spec that reads colours or a ring waits out: a
// menu or a dialog fades in, and a button moves its ring with a transition,
// so a spec would read them half way.

import type { Page } from "@playwright/test";

/** Waits until the page's animations and transitions have ended, but for those that never end, such as a skeleton's. */
export async function motionEnded(page: Page): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running" || animation.effect?.getTiming().iterations === Number.POSITIVE_INFINITY));
}
