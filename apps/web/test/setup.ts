// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of the web app runs with the app's own CSS, as the page
// does: packages/ui's theme and the classes of the web app's sources. The
// root of the app puts the default look on the page when a test renders it.
// A test fails when the page called a method that its made-up client lacks
// (fake-client.ts, #209): the page would show a failure that the test did
// not ask for. A page that has asked for its reload takes no more input
// (chunk-reload.tsx): a test replaces that reload, so the page of the next
// one takes input again.

import { afterEach, expect } from "vitest";
import "../src/styles.css";
import { takeMissingCalls } from "./fake-client.ts";

afterEach(() => {
  document.body.inert = false;
  expect(takeMissingCalls(), "the methods that the page called and the test's client lacks").toEqual([]);
});
