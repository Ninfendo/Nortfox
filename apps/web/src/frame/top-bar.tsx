// SPDX-License-Identifier: AGPL-3.0-only

// The frame's top bar (docs/design/app-shell.md, Top bar; plan 2.6 and
// 2.7): 52 px, with the sidebar's toggle, a hairline, the page's title in
// one line, and at its right end the place for slice 3r's messages and
// bell, which holds nothing in 2d (D28). Empty, it is hidden, so it takes
// no width, not even the bar's gap before it. The toggle is
// "Öppna menyn" under 768 px, where it opens the sheet, and "Meny" from
// 768 px, where it collapses the sidebar to its icons (D54). Until slice
// 2d's part 4b brings the user menu, "Logga ut från NortFox" stands here,
// so a person can log out from every page of the frame. Its failure shows
// under the top bar, which has no room for it (frame.tsx).

import { SidebarTrigger, useSidebar } from "@nortfox/ui";
import type { ReactNode, Ref } from "react";
import { LogoutAction, type Logout } from "../app/logout.tsx";
import { texts } from "../texts.ts";

export interface TopBarProps {
  /** The page's title. */
  readonly title: string;
  /** What the place at the right end holds: nothing in 2d; a test puts buttons there. */
  readonly place?: ReactNode;
  /** The logout of the button that stands where the user menu will go. */
  readonly logout: Logout;
  /** The toggle, which the frame puts focus on after the tab's own switch from the sheet. */
  readonly toggleRef?: Ref<HTMLButtonElement>;
}

export function TopBar({ title, place, logout, toggleRef }: TopBarProps) {
  const { t } = texts;
  const { narrow } = useSidebar();
  return (
    <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border bg-background px-4 max-[768px]:px-2">
      <SidebarTrigger ref={toggleRef} label={narrow ? t("frame.open-menu") : t("frame.menu")} className="shrink-0" />
      <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
      <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h1>
      <div className="shrink-0">
        <LogoutAction logout={logout} />
      </div>
      <div data-slot="place" className="flex shrink-0 items-center gap-1 empty:hidden">
        {place}
      </div>
    </header>
  );
}
