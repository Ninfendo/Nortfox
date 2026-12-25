// SPDX-License-Identifier: AGPL-3.0-only

// The frame of the pages outside the app (docs/design/screens/login.md,
// section 1): the skip link as the first Tab stop, the word NortFox centred
// at the top, and one column below it, the whole width under 600 px and a
// card from 600 px. Tailwind's sm starts at 640 px, so the frame names its
// own width, min-[600px], and leaves sm to packages/ui's components. The
// company picker's column is 640 px wide, with gutters of 24 px from 600
// px, so it is narrower than 640 px where the screen is under 688 px
// (login.md, section 1). The consent page's column is 520 px. A name or an
// address that is wider than its place breaks onto more lines, so no page
// scrolls sideways; only the picker's rows cut a long company name.

import type { ReactNode } from "react";
import { useTexts } from "./texts.tsx";

export function OutsidePage({ children, wide = false, consent = false }: { readonly children: ReactNode; readonly wide?: boolean; readonly consent?: boolean }) {
  const { t } = useTexts();
  return (
    <div className="min-h-svh bg-background text-foreground">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {t("outside.skip")}
      </a>
      <p className="pt-6 text-center text-xl font-semibold min-[600px]:pt-10">{t("app.name")}</p>
      <main
        id="content"
        tabIndex={-1}
        className={`mx-auto w-full px-4 py-6 outline-none ${wide ? "min-[600px]:max-w-[min(640px,calc(100%-48px))]" : consent ? "min-[600px]:max-w-[520px]" : "min-[600px]:max-w-[400px]"} min-[600px]:px-0`}
      >
        <div className="flex flex-col gap-4 break-words min-[600px]:rounded-xl min-[600px]:border min-[600px]:border-border min-[600px]:bg-card min-[600px]:p-8">{children}</div>
      </main>
    </div>
  );
}
