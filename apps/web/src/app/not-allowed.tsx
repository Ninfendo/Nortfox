// SPDX-License-Identifier: AGPL-3.0-only

// The you-may-not look (docs/design/rules.md, section 5; plan D44): a
// neutral surface, the card with its border, and the shield-x icon, with
// what is blocked and what is needed. It names no person, and it has no
// retry: the same call would be refused again. A refusal that the person's
// action brought, such as the last system administrator's when leaving a
// company (D31), is an alert, so a screen reader reads it at once.

import { ShieldX } from "lucide-react";
import type { ReactNode } from "react";

export function NotAllowed({ children, alert = false }: { readonly children: ReactNode; readonly alert?: boolean }) {
  return (
    <div role={alert ? "alert" : undefined} data-look="not-allowed" className="flex items-start gap-2 rounded-lg border border-border bg-card p-4 text-card-foreground">
      <ShieldX aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}
