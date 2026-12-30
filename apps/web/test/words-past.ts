// SPDX-License-Identifier: AGPL-3.0-only

// Whether the words of a button stand inside it. In a narrow place with a
// large font a word can be wider than its button, and then it goes over the
// button's sides, where it can be read but looks broken.

/** The buttons under `root` whose words go past their left or right side, each with how many px. Empty when all words stand inside. */
export function wordsPast(root: ParentNode): string[] {
  return [...root.querySelectorAll("button:not([role=radio])")].flatMap((button) => {
    const words = document.createRange();
    words.selectNodeContents(button);
    const [box, written] = [button.getBoundingClientRect(), words.getBoundingClientRect()];
    const past = Math.max(box.left - written.left, written.right - box.right);
    return past > 0 ? [`${button.textContent}: ${past.toFixed(1)} px`] : [];
  });
}
