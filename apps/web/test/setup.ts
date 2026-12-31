// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of the web app runs with the app's own CSS, as the page
// does: packages/ui's theme and the classes of the web app's sources, in the
// app's two style files, in the order in which the page loads them. A test
// may render a part of the frame, or of Hantera NortFox ID, without the file
// that brings the second. The root of the app puts the default look on the
// page when a test renders it.
// A test fails when the page called a method that its made-up client lacks
// (fake-client.ts, #209): the page would show a failure that the test did
// not ask for.
// The test's page has the focus from the start of each test, as a tab that a
// person looks at has. Else the first real click of a file would give it,
// which the app takes for the tab's return, and reads the session again:
// a test that counts the reads would then pass after another test, and fail
// alone.
// The half second after a press in which the page takes no click ends with
// the test (src/shared/second-click.ts): the next one runs in the same page,
// and its first click is no half of a double-click. No test opens the BankID
// app or goes to an address of BankID's (bankid-app.ts).

import { afterEach, beforeEach, expect } from "vitest";
import { forgetSecondClick } from "../src/shared/second-click.ts";
import "../src/styles.css";
import "../src/signed-in.css";
import { neverOpenBankId } from "./bankid-app.ts";
import { takeMissingCalls } from "./fake-client.ts";

neverOpenBankId();

beforeEach(async () => {
  window.focus();
  await expect.poll(() => document.hasFocus()).toBe(true);
});

afterEach(() => {
  forgetSecondClick();
  expect(takeMissingCalls(), "the methods that the page called and the test's client lacks").toEqual([]);
});
