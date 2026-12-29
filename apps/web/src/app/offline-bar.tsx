// SPDX-License-Identifier: AGPL-3.0-only

// The bar at the top of a page outside the frame while the browser is
// offline (docs/design/rules.md, section 5; docs/design/screens/login.md,
// sections 1 and 5): the warning tint, the wifi-off icon, and what needs the
// connection there. The login page and the company picker's page show it,
// the pages that slice 2c's links open (shared/page-message.tsx), and the
// page of a session that could not be read (router.tsx). In a window under
// 12 rem wide, as a phone's is with a font of twice the size, the icon goes,
// so the words have the room, and a word longer than its line breaks.

import { WifiOff } from "lucide-react";

/** The icon before a look's words, which goes in a window under 12 rem wide. The server-failed look has it too (failure.tsx). */
export const LOOK_ICON = "mt-0.5 size-4 shrink-0 max-[12rem]:hidden";

export function OfflineBar({ text }: { readonly text: string }) {
  return (
    <p role="status" data-look="offline" className="flex items-start gap-2 rounded-lg bg-warning-tint p-3 wrap-anywhere text-warning-ink">
      <WifiOff aria-hidden className={LOOK_ICON} />
      <span>{text}</span>
    </p>
  );
}
