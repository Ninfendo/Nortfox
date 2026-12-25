// SPDX-License-Identifier: AGPL-3.0-only

// The bar at the top of a page outside the frame while the browser is
// offline (docs/design/rules.md, section 5; docs/design/screens/login.md,
// sections 1 and 5): the warning tint, the wifi-off icon, and what needs the
// connection there. The login page and the company picker's page show it,
// the pages that slice 2c's links open (shared/page-message.tsx), and the
// page of a session that could not be read (router.tsx).

import { WifiOff } from "lucide-react";

export function OfflineBar({ text }: { readonly text: string }) {
  return (
    <p role="status" data-look="offline" className="flex items-start gap-2 rounded-lg bg-warning-tint p-3 text-warning-ink">
      <WifiOff aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{text}</span>
    </p>
  );
}
