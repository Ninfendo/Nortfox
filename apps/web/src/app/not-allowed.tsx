// SPDX-License-Identifier: AGPL-3.0-only

// The you-may-not look (docs/design/rules.md, section 5; plan D44): a
// neutral surface, the card with its border, and the shield-x icon, with
// what is blocked and what is needed. It names no person, and it has no
// retry: the same call would be refused again. A refusal that the person's
// action brought, such as the last system administrator's when leaving a
// company (D31), is an alert, so a screen reader reads it at once. A look
// given a ref can take focus, for a page whose action it replaces, such as
// the consent page's BankID refusal (login.md, section 1).

import { ShieldX } from "lucide-react";
import type { ReactNode, Ref } from "react";

export interface NotAllowedProps {
  readonly children: ReactNode;
  readonly alert?: boolean;
  /** The look's element, which then can take focus. */
  readonly ref?: Ref<HTMLDivElement> | undefined;
}

export function NotAllowed({ children, alert = false, ref }: NotAllowedProps) {
  return (
    <div
      ref={ref}
      role={alert ? "alert" : undefined}
      tabIndex={ref === undefined ? undefined : -1}
      data-look="not-allowed"
      className="flex items-start gap-2 rounded-lg border border-border bg-card p-4 text-card-foreground"
    >
      <ShieldX aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}
