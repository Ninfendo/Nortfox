// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of the web app runs with the app's own CSS, as the page
// does: packages/ui's theme and the classes of the web app's sources. The
// root of the app puts the default look on the page when a test renders it.
// A test fails when the page called a method that its made-up client lacks
// (fake-client.ts, #209): the page would show a failure that the test did
// not ask for.

import { afterEach, expect } from "vitest";
import "../src/styles.css";
import { takeMissingCalls } from "./fake-client.ts";

afterEach(() => {
  expect(takeMissingCalls(), "the methods that the page called and the test's client lacks").toEqual([]);
});
