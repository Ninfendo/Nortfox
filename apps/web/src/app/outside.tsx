// SPDX-License-Identifier: AGPL-3.0-only

// The frame of the pages outside the app (docs/design/screens/login.md,
// section 1): the skip link as the first Tab stop, the word NortFox centred
// at the top, and one column below it, the whole width under 600 px and a
// card from 600 px.

import type { ReactNode } from "react";
import { texts } from "../texts.ts";

export function OutsidePage({ children }: { readonly children: ReactNode }) {
  const { t } = texts;
  return (
    <div className="min-h-svh bg-background text-foreground">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {t("outside.skip")}
      </a>
      <p className="pt-6 text-center text-xl font-semibold sm:pt-10">{t("app.name")}</p>
      <main id="content" tabIndex={-1} className="mx-auto w-full px-4 py-6 outline-none sm:max-w-[400px] sm:px-0">
        <div className="flex flex-col gap-4 sm:rounded-xl sm:border sm:border-border sm:bg-card sm:p-8">{children}</div>
      </main>
    </div>
  );
}
