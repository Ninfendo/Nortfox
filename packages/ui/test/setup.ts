// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of packages/ui runs under a look, as a screen does:
// theme.css, with the classes that the tests name themselves (styles.css),
// and the style Nova, with made-up token values (look.ts). The tests of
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
import { checkAddedElements, checkLateElements, seeShadowRoots, watchAddedElements } from "./added-elements.ts";
import { LOOK } from "./look.ts";
import "./styles.css";

seeShadowRoots();

await applyLook(LOOK);

watchAddedElements();

afterEach(() => {
  checkAddedElements();
});

afterAll(async () => {
  await checkLateElements();
});
