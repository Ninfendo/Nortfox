// SPDX-License-Identifier: AGPL-3.0-only

// The app's frame (issue #13; plan 2.6, 2.7 and 2.15; docs/design/
// app-shell.md), in a code-split file of its own. The sidebar holds the
// company switcher on top and the menu; the top bar the toggle, the page's
// title and the place for slice 3r; the content area scrolls on its own.
// Under 768 px the sidebar is a sheet over the page, a modal dialog whose
// focus starts on the company switcher, and choosing an item closes it
// (D54). The permissions are getMe's, read once the company is chosen: an
// entry the session lacks is hidden, and its address shows the you-may-not
// look (D44). A switch takes the session that selectCompany answers; the
// route stays, but one that names a record of the old company lands on
// Startsida (D54). The router keys the frame by the person and the company,
// so a switch leaves nothing of the old company in it.

import type { Company, Session } from "@nortfox/client";
import type { TextKey } from "@nortfox/i18n";
import {
  NARROW_SCREEN,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "@nortfox/ui";
import { useQuery } from "@tanstack/react-query";
import { Dot, House } from "lucide-react";
import { useCallback, useId, type ReactNode } from "react";
import { Link, Route, Routes, useLocation } from "react-router";
import { call, errorIdOf, failureOf } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { ServerFailed } from "../app/failure.tsx";
import { appPath, GoTo, useGo } from "../app/go.tsx";
import { NotAllowed } from "../app/not-allowed.tsx";
import { useSession } from "../app/session.tsx";
import { CompanySwitcher } from "../companies/switcher.tsx";
import { StartPage } from "../start/start-page.tsx";
import { texts } from "../texts.ts";
import { MENU, allows, entriesOf, isGroup, permissionOf, shownItems, type MenuEntry, type MenuItem } from "./menu.ts";
import { TopBar } from "./top-bar.tsx";

/** The pages of the frame, by their menu entry's id. */
const PAGES: Readonly<Record<string, ReactNode>> = { start: <StartPage /> };

/** What a test may give the frame in place of slice 2d's own: its menu, its pages, and what the top bar's place holds. */
export interface FrameProps {
  readonly menu?: readonly MenuItem[] | undefined;
  readonly pages?: Readonly<Record<string, ReactNode>> | undefined;
  readonly place?: ReactNode;
}

/** A session that works in a company. */
export type SessionInCompany = Session & { readonly company: Company };

/** A text of the catalogue by a key that the menu holds or that is made at run time, such as a permission's label (D37). */
function textOf(key: TextKey): string {
  return texts.text({ key });
}

export default function Frame({ session, menu = MENU, pages = PAGES, place }: FrameProps & { readonly session: SessionInCompany }) {
  const { t } = texts;
  const client = useClient();
  const go = useGo();
  const { chose } = useSession();
  const { pathname } = useLocation();
  const me = useQuery({ queryKey: ["me"], queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }) });
  const permissions = me.data?.permissions ?? [];
  const entries = entriesOf(menu);
  const current = entries.find((entry) => entry.path === pathname);
  const onChosen = useCallback(
    (chosen: Session) => {
      if (current?.namesRecord === true) {
        go("/");
      }
      chose(chosen);
    },
    [current, go, chose],
  );
  return (
    <SidebarProvider narrowQuery={NARROW_SCREEN} className="h-svh overflow-hidden">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {t("outside.skip")}
      </a>
      <Sidebar label={t("frame.menu")}>
        <SidebarHeader className="p-2">
          <CompanySwitcher company={session.company} onChosen={onChosen} />
        </SidebarHeader>
        <SidebarContent>
          <MenuNav items={shownItems(menu, permissions)} current={current} />
        </SidebarContent>
      </Sidebar>
      <SidebarInset className="h-svh min-w-0">
        <TopBar title={current === undefined ? "" : textOf(current.label)} place={place} />
        <main id="content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6 outline-none max-md:p-4">
          {me.isError && (
            <ServerFailed
              text={t("frame.me-failed")}
              errorId={errorIdOf(failureOf(me.error))}
              onRetry={() => {
                void me.refetch();
              }}
            />
          )}
          <Routes>
            {entries.map((entry) => (
              <Route key={entry.id} path={entry.path} element={<EntryPage entry={entry} permissions={permissions} loaded={me.isSuccess} page={pages[entry.id]} />} />
            ))}
            <Route path="*" element={<GoTo to="/" replace />} />
          </Routes>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/** An entry's page, or the you-may-not look when the session lacks its permission. Nothing while the permissions load. */
function EntryPage({ entry, permissions, loaded, page }: { readonly entry: MenuEntry; readonly permissions: readonly string[]; readonly loaded: boolean; readonly page: ReactNode }) {
  const { t } = texts;
  if (allows(entry, permissions)) {
    return page;
  }
  if (!loaded) {
    return null;
  }
  return (
    <NotAllowed>
      <p className="font-medium">{t("not-allowed.page", { page: textOf(entry.label) })}</p>
      <p>{t("not-allowed.needs", { permission: textOf(`permission.${permissionOf(entry)}` as TextKey) })}</p>
    </NotAllowed>
  );
}

/** The menu: its entries and groups, the current entry marked. Choosing an entry closes the sheet on a narrow screen. */
function MenuNav({ items, current }: { readonly items: readonly MenuItem[]; readonly current: MenuEntry | undefined }) {
  const { t } = texts;
  return (
    <nav aria-label={t("frame.menu")} className="flex flex-col">
      {items.map((item) =>
        isGroup(item) ? (
          <Group key={item.id} label={textOf(item.label)}>
            {item.entries.map((entry) => (
              <Entry key={entry.id} entry={entry} current={entry === current} />
            ))}
          </Group>
        ) : (
          <SidebarGroup key={item.id} className="p-2">
            <SidebarMenu>
              <Entry entry={item} current={item === current} />
            </SidebarMenu>
          </SidebarGroup>
        ),
      )}
    </nav>
  );
}

function Group({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <SidebarGroup role="group" aria-labelledby={id} className="p-2">
      <SidebarGroupLabel id={id} className="px-2 py-1 text-xs font-medium text-sidebar-secondary">
        {label}
      </SidebarGroupLabel>
      <SidebarMenu>{children}</SidebarMenu>
    </SidebarGroup>
  );
}

/** An entry's icon, which stays when the sidebar is collapsed to its icons: Startsida's house (app-shell.md). */
function EntryIcon({ id }: { readonly id: string }) {
  return id === "start" ? <House aria-hidden /> : <Dot aria-hidden />;
}

function Entry({ entry, current }: { readonly entry: MenuEntry; readonly current: boolean }) {
  const { setOpenNarrow } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={current}
        className="data-active:bg-nav-active-bg data-active:text-nav-active-fg"
        render={
          <Link
            to={appPath(entry.path)}
            aria-current={current ? "page" : undefined}
            onClick={() => {
              setOpenNarrow(false);
            }}
          />
        }
      >
        <EntryIcon id={entry.id} />
        <span>{textOf(entry.label)}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
