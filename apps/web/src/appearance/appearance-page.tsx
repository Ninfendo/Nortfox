// SPDX-License-Identifier: AGPL-3.0-only

// The page "Mitt utseende", at /settings/appearance (docs/design/
// theming.md, The switcher; app-shell.md, Module navigation): the same
// controls as in the side panel, with the save's status line under the
// page's title, which the top bar holds, and whose values they are with
// "Återställ" at the end. A word that is wider than the page breaks, as with
// a large font in the browser.

import { useFrameAppearance } from "../app/appearance.ts";
import { useLookLost } from "../app/person-look.tsx";
import { SaveStatusLine } from "./save-status.tsx";
import { ResetButton, SourceText, Switcher } from "./switcher.tsx";

export function AppearancePage() {
  const { status } = useFrameAppearance();
  const lookLost = useLookLost();
  return (
    <div className="flex w-full max-w-[720px] flex-col gap-4 wrap-anywhere">
      <SaveStatusLine status={status} lookLost={lookLost} className="min-h-5" />
      <Switcher level={2} />
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
        <SourceText />
        <ResetButton />
      </div>
    </div>
  );
}
