// SPDX-License-Identifier: AGPL-3.0-only

// The BankID app, as far as the tests know it: no test opens it, and none
// goes to an address of BankID's. A click on a link to the app does nothing
// here, whoever makes it, and the address that it would have opened is kept
// for the test to read. test/setup.ts puts this in the page of every test,
// so no test of a part that shows such a link can forget it. The tokens in
// the addresses are made up (bankid.ts). The page opens the app by itself
// only while the browser holds the person's press, and a test may say that it
// does, or that it has forgotten it.

import { vi } from "vitest";

/** The addresses that open the BankID app: on a phone or a tablet, and on a computer. */
const APP_ADDRESSES = ["https://app.bankid.com/", "bankid:"];

/** The addresses that the page would have opened, since they were last asked for. */
const opened: string[] = [];

/** The addresses that the page would have opened in the BankID app since the last time, in order; the list starts empty again. */
export function takeOpened(): string[] {
  return opened.splice(0);
}

/** Whether the browser holds a press of the person's now. By itself it forgets one after a few seconds: a test that says so here decides it, so a slow machine does not. Until vi.restoreAllMocks(). */
export function holdPress(held: boolean): void {
  vi.spyOn(navigator.userActivation, "isActive", "get").mockReturnValue(held);
}

/** The address of the BankID app that a click goes to, if it does. */
function appAddressOf({ target }: Event): string | undefined {
  const address = target instanceof Element ? target.closest("a")?.href : undefined;
  return APP_ADDRESSES.some((start) => address?.startsWith(start) === true) ? address : undefined;
}

/** Keeps every click of the page from opening the BankID app. */
export function neverOpenBankId(): void {
  // Before the page's own listeners, so no click opens the app, not one that the page stops on its way either.
  window.addEventListener(
    "click",
    (event) => {
      if (appAddressOf(event) !== undefined) {
        event.preventDefault();
      }
    },
    { capture: true },
  );
  // After them: a click that the page took, as one of a double-click's second half, would have opened nothing.
  window.addEventListener("click", (event) => {
    const address = appAddressOf(event);
    if (address !== undefined) {
      opened.push(address);
    }
  });
}
