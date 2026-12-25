// SPDX-License-Identifier: AGPL-3.0-only

// The names on a button of the sidebar that shows initials alone while the
// sidebar is collapsed to its icons: the company switcher's and the user
// menu's (docs/design/app-shell.md: labels remain as tooltips). The button
// itself still holds them for a screen reader.

import { TooltipContent } from "@nortfox/ui";

/** The tooltip beside the button: the name, and the line under it. */
export function NamesTip({ name, more }: { readonly name: string; readonly more: string }) {
  return (
    <TooltipContent side="right" className="flex-col items-start gap-0">
      <span className="font-medium wrap-anywhere">{name}</span>
      <span className="wrap-anywhere">{more}</span>
    </TooltipContent>
  );
}
