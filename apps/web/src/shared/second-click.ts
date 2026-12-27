// SPDX-License-Identifier: AGPL-3.0-only

// The second half of a double-click, where the first half has put something
// else under the pointer: it would press what the person never saw. A part
// of the page that closes at a press, and gives its place to other controls,
// has the page take no click for that long: the BankID view's "Avbryt"
// (login/login-page.tsx). That button takes none itself for as long after the
// view has opened, since it may stand where the press was
// (bankid/bankid-login.tsx). The dialog of the idle warning stays as long
// itself (app/idle-dialog.tsx).

/** How long after a press the second half of a double-click may come, in milliseconds. */
export const SECOND_CLICK_MS = 500;

/** Whether an event may be of the second half of a double-click whose first half was at `since`, on the page's clock (performance.now()). The time is the event's own, so a page that was busy meanwhile says the same. */
export function mayBeSecondClick(event: { readonly timeStamp: number }, since: number): boolean {
  return event.timeStamp - since < SECOND_CLICK_MS;
}

/**
 * Has the page take no click from now on until half a second has passed, nor
 * the mousedown before it, which would move the focus. Gives the function
 * that ends it.
 */
export function ignoreSecondClick(): () => void {
  const since = performance.now();
  // On the way down, so before the page's own listeners.
  const options = { capture: true } as const;
  const ignore = (event: MouseEvent) => {
    if (mayBeSecondClick(event, since)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  document.addEventListener("mousedown", ignore, options);
  document.addEventListener("click", ignore, options);
  return () => {
    document.removeEventListener("mousedown", ignore, options);
    document.removeEventListener("click", ignore, options);
  };
}
