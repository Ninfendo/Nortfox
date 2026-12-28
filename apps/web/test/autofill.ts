// SPDX-License-Identifier: AGPL-3.0-only

// A field that the browser itself has filled in, such as with a saved
// password: Chromium gives it a fill of its own, which no style of the page
// can change (docs/design/theming.md). A test run has no saved password, so
// Chromium's DevTools protocol puts the field in that state.

import { onTestFinished } from "vitest";
import { cdp } from "vitest/browser";
// The commands that the protocol's send takes here.
import type {} from "./still-press.ts";

/** What the attribute that points the protocol to the field is called. */
const MARK = "data-filled-in-by-the-browser";

/** Has the browser show the field as one that it has filled in, until the test ends. */
export async function filledInByTheBrowser(field: Element): Promise<void> {
  field.setAttribute(MARK, "");
  await cdp().send("DOM.enable", {});
  await cdp().send("CSS.enable", {});
  // The test runner shows the test's page in a frame: every document is asked for, and the field is looked for in each.
  await cdp().send("DOM.getDocument", { depth: -1, pierce: true });
  const { result } = (await cdp().send("Runtime.evaluate", {
    expression: `[...document.querySelectorAll("iframe")].map((frame) => frame.contentDocument?.querySelector("[${MARK}]")).find(Boolean)`,
  })) as { readonly result: { readonly objectId: string } };
  const { nodeId } = (await cdp().send("DOM.requestNode", { objectId: result.objectId })) as { readonly nodeId: number };
  await cdp().send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["autofill"] });
  onTestFinished(async () => {
    await cdp().send("CSS.disable", {});
    await cdp().send("DOM.disable", {});
  });
}
