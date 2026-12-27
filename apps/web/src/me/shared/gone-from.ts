// SPDX-License-Identifier: AGPL-3.0-only

// Where the person has gone while a call of theirs ran. An answer that comes
// late may bring something that the focus belongs to, such as a refused
// code's field or a message. The focus goes there only when the person is
// still at the place that sent the call: letters that they type meanwhile in
// another row, or in a dialog over the page, must not go astray, and Tab
// must stay inside such a dialog (docs/design/rules.md, section 9).

/**
 * Whether the focus is in another place of the page than `place`. It is not
 * while nothing has it, nor when what `place` stands in does: a press on the
 * page's text gives it to the page's main part.
 */
export function goneFrom(place: Element | null | undefined): boolean {
  const at = document.activeElement;
  return at !== null && place?.contains(at) === false && !at.contains(place);
}
