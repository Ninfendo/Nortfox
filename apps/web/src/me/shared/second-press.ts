// SPDX-License-Identifier: AGPL-3.0-only

// The second half of a double press does nothing when the first half has
// changed what stands there (docs/design/screens/profile.md, section 1).
// Many people press a button twice, with a finger or a mouse. On the pages of
// /me a press often opens or closes a row or a dialog. Another control may
// then stand in the button's place, as "Ta bort mobilnummer" does under
// "Ändra" on a phone, and take a press that was not meant for it. Or nothing
// stands there, and the press takes the focus from the field that has just
// got it, so what is typed next goes nowhere.
//
// So a press that comes right after one on a button or a link, near it, and
// finds another thing in that place, takes neither the focus nor effect. The
// browser counts the clicks of a fast double-click itself. Two slower taps
// are two single ones to it, so the time and the place between them tell as
// well: not the time alone, which would hold back a quick press on another
// control, such as "Spara". A button that stands where it stood takes both
// presses, as one that shows a password and hides it again. After a key or a
// typed letter the next press is one of its own, and so is one after a press
// that a key made, and one after a press that opened a list over its button:
// the option that the person chooses stands there. The page holds the button
// weakly between the two: one that has gone, such as a dialog's, would keep
// the dialog in memory, with the password that was typed in it.
//
// Enter that is held a little too long is the same slip on the keyboard,
// which repeats the key about 30 times a second: each of these would press
// what the one before gave the focus to. A row would open and close again
// and again, also one that has just been saved, and a dialog say that its
// password is missing before anything is typed. So Enter counts once, until
// the key has come up. No field here takes more than one line, where a held
// Enter would mean many.

import { useEffect } from "react";

/** The most time from the one press to the other, in milliseconds. The double-click of Windows is 500 at first, and the person may set it to 900. */
export const APART_MS = 700;
/** The most room between the two, in pixels: a finger does not fall on the same spot twice. */
const NEAR_PX = 32;

/** The last press on a button or a link. */
interface Press {
  readonly control: WeakRef<Element>;
  readonly x: number;
  readonly y: number;
  readonly at: number;
}

/** Lets the second half of a double press, and the third of a triple one, do nothing where the first half has changed what stands there, and so the repeats of a held Enter, for as long as the calling component is on the page. */
export function useIgnoresSecondPress(): void {
  useEffect(() => {
    let last: Press | undefined;
    const forget = () => {
      last = undefined;
    };
    /** Whether the press is the second half of one on `first`, whose place holds something else now. */
    const isSecond = (event: MouseEvent, first: Press) =>
      (event.detail > 1 || (event.timeStamp - first.at <= APART_MS && Math.hypot(event.clientX - first.x, event.clientY - first.y) <= NEAR_PX)) &&
      first.control.deref()?.contains(document.elementFromPoint(first.x, first.y)) !== true;
    /** A mousedown moves the focus, and a click presses what stands there. Both are heard before the page hears them. */
    const press = (event: MouseEvent) => {
      if (last !== undefined && isSecond(event, last)) {
        event.preventDefault();
        event.stopPropagation();
      } else if (event.type === "click") {
        const control = (event.target as Element).closest("button:not([aria-haspopup]), a");
        last = control === null || event.detail === 0 ? undefined : { control: new WeakRef(control), x: event.clientX, y: event.clientY, at: event.timeStamp };
      }
    };
    const key = (event: KeyboardEvent) => {
      forget();
      if (event.key === "Enter" && event.repeat) {
        event.preventDefault();
      }
    };
    document.addEventListener("mousedown", press, true);
    document.addEventListener("click", press, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("input", forget, true);
    return () => {
      document.removeEventListener("mousedown", press, true);
      document.removeEventListener("click", press, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("input", forget, true);
    };
  }, []);
}
