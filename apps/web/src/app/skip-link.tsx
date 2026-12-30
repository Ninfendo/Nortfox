// SPDX-License-Identifier: AGPL-3.0-only

// "Hoppa till innehållet": the first Tab stop of every page, which goes past
// the header and the menus to the page's content (WCAG 2.2, 2.4.1). It shows
// only while it has focus, over the page, 16 px from the window's top and
// its left side. It keeps as much from the right side, so its ring shows
// whole where a large font in a narrow window gives it no more room.

import { useTexts } from "./texts.tsx";

export function SkipLink() {
  const { t } = useTexts();
  return (
    <a
      href="#content"
      className="absolute left-4 top-4 z-50 mr-4 rounded-md bg-background px-3 py-2 not-focus:sr-only"
    >
      {t("outside.skip")}
    </a>
  );
}
