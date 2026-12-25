// SPDX-License-Identifier: AGPL-3.0-only

// The one status line of a save of the appearance values (docs/design/
// theming.md, Saving): "Sparar.", then "Sparat.", or that it could not save,
// in the error's colour with cloud-off. The theme switcher shows it in the
// side panel's header and under the page's title, and Kortkommandon under
// its switch. It is empty until the first change, and stands on the page
// from the start, so a screen reader reads what comes into it.

import { cn } from "@nortfox/ui";
import { CloudOff } from "lucide-react";
import type { SaveStatus } from "../app/appearance-changes.tsx";
import { useTexts } from "../app/texts.tsx";

export function SaveStatusLine({ status, className }: { readonly status: SaveStatus; readonly className?: string }) {
  const { t } = useTexts();
  return (
    <p role="status" className={cn(status === "failed" ? "flex items-start gap-2 text-sm text-destructive-ink" : "text-sm text-muted-foreground", className)}>
      {status === "failed" && <CloudOff aria-hidden className="mt-0.5 size-4 shrink-0" />}
      {status === "saving" && t("appearance.saving")}
      {status === "saved" && t("appearance.saved")}
      {status === "failed" && <span>{t("appearance.save-failed")}</span>}
    </p>
  );
}
