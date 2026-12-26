// SPDX-License-Identifier: AGPL-3.0-only

// Om NortFox ID (docs/design/screens/profile.md, section 6): what a NortFox
// ID is, in two paragraphs. It makes no call of its own.

import { useMeTexts } from "../texts.ts";

export function AboutPage() {
  const { t } = useMeTexts();
  return (
    <>
      <p>{t("me.about.what")}</p>
      <p>{t("me.about.yours")}</p>
    </>
  );
}
