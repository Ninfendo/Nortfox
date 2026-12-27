// SPDX-License-Identifier: AGPL-3.0-only

// Each browser test of the web app runs with the app's own CSS, as the page
// does: packages/ui's theme and the classes of the web app's sources. The
// root of the app puts the default look on the page when a test renders it.
// A test fails when the page called a method that its made-up client lacks
// (fake-client.ts, #209): the page would show a failure that the test did
// not ask for. The half second after a press in which the page takes no click
// ends with the test (src/shared/second-click.ts): the next one runs in the
// same page, and its first click is no half of a double-click. No test opens
// the BankID app or goes to an address of BankID's (bankid-app.ts).

import { afterEach, expect } from "vitest";
import { forgetSecondClick } from "../src/shared/second-click.ts";
import "../src/styles.css";
import { neverOpenBankId } from "./bankid-app.ts";
import { takeMissingCalls } from "./fake-client.ts";

neverOpenBankId();

afterEach(() => {
  forgetSecondClick();
  expect(takeMissingCalls(), "the methods that the page called and the test's client lacks").toEqual([]);
});
