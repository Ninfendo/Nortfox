// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of packages/ui runs under a look, as a screen does:
// theme.css and the style Nova, with made-up token values. The tests of
// theme/apply.ts check that the engine's default values give the default
// look.
//
// From here on, before the test file loads, one watch is kept on the page
// until a short while after the file's last test: a <link>, <style> or
// <script> that is added fails a test, since only theme/apply.ts makes one,
// and so does a frame or a shadow root, which the watch does not see into
// (added-elements.ts). After each test the setup checks what was added since
// the check before, so an element that lands between two tests fails the
// next one. After the last test it waits a few frames and a timer, and
// checks again, so an element that lands then fails the file.

import { afterAll, afterEach } from "vitest";
import { applyLook } from "../src/theme/apply.ts";
import "../src/theme/theme.css";
import { checkAddedElements, checkLateElements, seeShadowRoots, watchAddedElements } from "./added-elements.ts";

seeShadowRoots();

await applyLook({
  fonts: { body: "inter", heading: "inter", numbers: "inter" },
  style: "nova",
  mode: "light",
  tokens: [
    { name: "--background", value: "oklch(1 0 0)" },
    { name: "--foreground", value: "oklch(0.2 0 0)" },
    { name: "--popover", value: "oklch(1 0 0)" },
    { name: "--popover-foreground", value: "oklch(0.2 0 0)" },
    { name: "--primary", value: "oklch(0.3 0 0)" },
    { name: "--primary-foreground", value: "oklch(0.98 0 0)" },
    { name: "--border", value: "oklch(0.9 0 0)" },
    { name: "--input", value: "oklch(0.9 0 0)" },
    { name: "--ring", value: "oklch(0.7 0 0)" },
    { name: "--radius", value: "0.625rem" },
  ],
});

watchAddedElements();

afterEach(() => {
  checkAddedElements();
});

afterAll(async () => {
  await checkLateElements();
});
