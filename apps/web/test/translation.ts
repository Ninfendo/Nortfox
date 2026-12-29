// SPDX-License-Identifier: AGPL-3.0-only

// What a browser that translates the page sends of it to a translation
// service: the page's texts, also those that come later (docs/design/
// rules.md, section 3, "A secret shown once"). It leaves out what stands in
// an element that says translate="no", and what has the class notranslate,
// which is the older way to say it. A text is taken for left out here only
// when both say so. What a field holds is no text of the page.

/** The page's texts that go to the service, one under the other. */
export function textsToTranslate(): string {
  const texts: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() !== null) {
    const place = walker.currentNode.parentElement;
    if (place !== null && (place.translate || place.closest(".notranslate") === null)) {
      texts.push(walker.currentNode.textContent ?? "");
    }
  }
  return texts.join("\n");
}
