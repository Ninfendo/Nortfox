// SPDX-License-Identifier: AGPL-3.0-only

// The size of the browser's window, for a test that opens a list of a
// Select, such as "Avsnitt", soon after the window has got its size. The
// browser sends the window's resize with a frame, often after
// page.viewport's answer, and a resize closes a list that is just opening.

import { page } from "vitest/browser";

/** Gives the window a size, and waits two frames, until the page has heard of it. */
export async function resize(width: number, height: number): Promise<void> {
  await page.viewport(width, height);
  await new Promise<unknown>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
