// SPDX-License-Identifier: AGPL-3.0-only

// What has the focus stands inside the window (docs/design/rules.md, section
// 9; docs/design/screens/profile.md, The verification dialog). The browser
// scrolls to a control as it gets the focus, but not where Base UI gives it
// back as a dialog closes, nor where the control has it already and an error
// comes under it, or the page over it grows. On a phone, or with a large
// font, it may then be outside the window, or outside the part of a dialog
// that shows. What a card of Säkerhet says of its change stands right under
// its button (security/card.tsx), and shows with the button. A text that
// takes the focus, such as why a change was not made (verification/
// change-failure.tsx), may itself be higher than the window, or than its
// dialog, with a large font. It then shows from its start, which says what
// happened.

/**
 * Brings a control that has the focus into the window, and leaves the page
 * where it is when the control stands there already. A field brings its form
 * along, with its text, its error and its buttons, or what of that has room:
 * the field with its error goes first, then the error alone, since a box's
 * own words may be higher than the window, and the field itself before all. A
 * card's button brings what the card says of its change. The room for the
 * focus ring is the place's own, `scroll-my-2` on what stands in it
 * (profile-layout.tsx, verification/verify-dialog.tsx).
 */
export function bringIntoView(control: Element | null | undefined): void {
  const field = control?.closest("[data-slot=field]");
  const status = control?.closest("section")?.querySelector("[data-slot=card-status]:not(:empty)");
  for (const part of [field?.closest("form") ?? status, field, field?.querySelector("[data-slot=field-error]")]) {
    part?.scrollIntoView({ block: "nearest" });
  }
  const room = control?.closest("[role=dialog]")?.clientHeight ?? window.innerHeight;
  control?.scrollIntoView({ block: control.clientHeight > room ? "start" : "nearest" });
}

/** Gives the focus to a text that says what happened, and brings it into the window. The browser alone brings its middle there when it is higher than what shows of the window or of its dialog. */
export function focusText(text: HTMLElement | null | undefined): void {
  text?.focus();
  bringIntoView(text);
}

/** The `onOpenChangeComplete` of a dialog: once it has gone, what then has the focus stands inside the window. It gets the focus as the dialog leaves the document, right after this. */
export function bringsFocusIntoView(opened: boolean): void {
  if (!opened) {
    requestAnimationFrame(() => {
      bringIntoView(document.activeElement);
    });
  }
}

/** Gives the focus to a field that says what is wrong with it, and brings both into the window. The text is on the page already. */
export function focusWrong(field: HTMLElement | null | undefined): void {
  field?.focus();
  bringIntoView(field);
}
