// SPDX-License-Identifier: AGPL-3.0-only

// The second half of a double-click, where the first half has put something
// else under the pointer: it would press what the person never saw, or take
// the focus from where the press has put it. So a part of the page whose
// press gives a control's place to others has the page take no click for that
// long: the BankID view as it opens and at its own buttons
// (bankid/bankid-login.tsx), and the login page as that view closes
// (login/login-page.tsx) and as its form takes the place of the line that a
// sign-in goes on in another tab (bankid/other-tab.tsx). The dialog of the
// idle warning stays as long itself (app/idle-dialog.tsx).
//
// It ends by the time alone, and not when the part of the page goes: a
// sign-in that succeeds between the two halves brings the company picker,
// whose rows the second half must not press either (issue #274).
//
// A press that the page makes itself is no half of a person's double-click,
// so it goes through (ownPress): the BankID app's link, which the page
// presses as the order's start answers, most often within that half second
// (bankid/app-link.tsx).

/** How long after a press the second half of a double-click may come, in milliseconds. */
export const SECOND_CLICK_MS = 500;

/** Whether an event may be of the second half of a double-click whose first half was at `since`, on the page's clock (performance.now()). The time is the event's own, so a page that was busy meanwhile says the same. */
function mayBeSecondClick(event: { readonly timeStamp: number }, since: number): boolean {
  return event.timeStamp - since < SECOND_CLICK_MS;
}

/** Whether a press of the page's own runs now. */
let isOwn = false;

/** Runs `press`, which presses a control of the page: its click goes through, also in the half second in which the page takes none of a person's. */
export function ownPress(press: () => void): void {
  isOwn = true;
  try {
    press();
  } finally {
    isOwn = false;
  }
}

/** What ends each half second that still runs. */
const running = new Set<AbortController>();

/**
 * Has the page take no click from now on until half a second has passed, nor
 * the mousedown before it, which would move the focus. The first of these
 * events after that ends it.
 */
export function ignoreSecondClick(): void {
  const since = performance.now();
  const over = new AbortController();
  running.add(over);
  const ignore = (event: MouseEvent) => {
    if (!mayBeSecondClick(event, since)) {
      over.abort();
      running.delete(over);
    } else if (!isOwn) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  // On the way down, so before the page's own listeners.
  const options = { capture: true, signal: over.signal } as const;
  document.addEventListener("mousedown", ignore, options);
  document.addEventListener("click", ignore, options);
}

/** A test ends within the half second of its last press, and the next one's first click comes in the same page: test/setup.ts ends it between them. The app never calls it. */
export function forgetSecondClick(): void {
  for (const over of running) {
    over.abort();
  }
  running.clear();
}
