// SPDX-License-Identifier: AGPL-3.0-only

// The one status line of a save of the appearance values (docs/design/
// theming.md, Saving): "Sparar.", then "Sparat.", or that it could not save,
// in the error's colour with cloud-off. The theme switcher shows it in the
// side panel's header and under the page's title, and Kortkommandon under
// its switch. In the switcher it also says when a file of the saved look did
// not load, so the page keeps an older style, in the error's colour with
// server-off (rules.md, section 5). It is empty until the first change, and
// stands on the page from the start, so a screen reader reads what comes into
// it.

import { cn } from "@nortfox/ui";
import { CloudOff, ServerOff } from "lucide-react";
import type { SaveStatus } from "../app/appearance-changes.tsx";
import { useTexts } from "../app/texts.tsx";

interface SaveStatusLineProps {
  readonly status: SaveStatus;
  /** Whether the look could not be shown (useLookLost), which is so for saved values alone. */
  readonly lookLost?: boolean;
  readonly className?: string;
}

export function SaveStatusLine({ status, lookLost = false, className }: SaveStatusLineProps) {
  const { t } = useTexts();
  const failed = status === "failed";
  const said = [status === "saving" && t("appearance.saving"), status === "saved" && t("appearance.saved"), failed && t("appearance.save-failed"), lookLost && t("appearance.look-failed")];
  const words = said.filter((one) => one !== false).join(" ");
  if (!failed && !lookLost) {
    return (
      <p role="status" className={cn("text-sm text-muted-foreground", className)}>
        {words}
      </p>
    );
  }
  return (
    <p role="status" className={cn("flex items-start gap-2 text-sm text-destructive-ink", className)}>
      {failed ? <CloudOff aria-hidden className="mt-0.5 size-4 shrink-0" /> : <ServerOff aria-hidden className="mt-0.5 size-4 shrink-0" />}
      <span>{words}</span>
    </p>
  );
}
