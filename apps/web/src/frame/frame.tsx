// SPDX-License-Identifier: AGPL-3.0-only

// The app's frame (issue #13; plan 2.6, 2.7 and 2.15; docs/design/
// app-shell.md), in a code-split file of its own. The sidebar holds the
// company switcher on top and the menu; the top bar the toggle, the page's
// title and the place for slice 3r; the content area scrolls on its own.
// Under 768 px the sidebar is a sheet over the page, a modal dialog whose
// focus starts on the company switcher, and choosing an item closes it
// (D54). The permissions are getMe's, read once the company is chosen, and
// again at each later choice, of the company it shows too, the tab's own
// or another tab's (session.tsx): an entry the session lacks is hidden,
// and its address shows the you-may-not look (D44). The current entry is
// the one whose address matches, as the routes match it: with a trailing
// slash or in another letter case too. A switch takes the session that
// selectCompany answers; the route stays, but one that names a record of
// the old company lands on Startsida (D54), in one move with the new
// session, so that route never renders in the new company. A change of
// company that another tab's news or a read on the tab's return brings
// lands there too, before that route renders (the router's `moved`). The
// router keys the frame by the person and the company, so a switch leaves
// nothing of the old company in it. After the tab's own switch, focus goes
// to the new frame's company switcher, or to the toggle when the switcher
// is in the closed sheet; a switch heard from another tab moves no focus.
// A choice of the company that the frame shows keeps the frame and its
// route, a record's too, and the popover gives focus back to its own
// button. The frame keeps the switcher's choice, so a switch that fails
// after the popover or the sheet closed shows its failure once the
// switcher opens again, with its key for "Försök igen"; when the server
// took an earlier choice of another company, the frame that the move
// brings shows the later choice's failure so (choose.tsx). Whether the
// sidebar is collapsed to its icons is the person's choice, which the
// router keeps across a switch. When it is collapsed, each entry's label
// shows as a tooltip, and so do the names on the switcher's and the user
// menu's buttons (app-shell.md). The user menu stands at the bottom
// of the sidebar (user-menu.tsx), and Kortkommandon around the frame
// (shortcuts.tsx), with the keys of the current entry. The frame reads the
// person's appearance values once, and hands them to its parts, with the
// number form that they give to every amount (app/number-format.tsx). The side
// panel "Utseende" (appearance/panel.tsx), which the user menu opens, stands
// last, and the router keeps whether it is open. At the top of the
// content area: the confirmation of Språk, in one polite status, then a
// failed Språk or logout, which the tab keeps above the routes, so one that
// ends after a move shows where the move goes (person-actions.tsx), and a
// failure of the permissions' read, a 403 in the you-may-not look. While
// "Försök igen" runs, its look stays, busy (read-failure.ts). Offline, one
// bar under the top bar, and a call that failed because the browser went
// offline shows nothing beyond it (rules.md, section 5). While the
// permissions load, the menu shows a skeleton after 300 ms (loading.tsx),
// or "Kräver anslutning" while their first read waits for the connection.

import type { Company, Session } from "@nortfox/client";
import type { TextKey, Translator } from "@nortfox/i18n";
import {
  NARROW_SCREEN,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useSidebar,
} from "@nortfox/ui";
import { useQuery } from "@tanstack/react-query";
import { Dot, House, Palette, WifiOff } from "lucide-react";
import { startTransition, useCallback, useEffect, useId, useRef, type ReactNode } from "react";
import { Link, matchPath, Route, Routes, useLocation } from "react-router";
import { call } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { AppearanceContext, useAppearance } from "../app/appearance.ts";
import { LanguageLooks } from "../app/language-looks.tsx";
import { Loading } from "../app/loading.tsx";
import { appPath, GoTo, useGo } from "../app/go.tsx";
import { LogoutFailure } from "../app/logout.tsx";
import { NotAllowed } from "../app/not-allowed.tsx";
import { NumberFormOf } from "../app/number-format.tsx";
import { useOnline } from "../app/online.ts";
import { usePersonActions } from "../app/person-actions.tsx";
import { usePersonLook } from "../app/person-look.tsx";
import { useReadFailure } from "../app/read-failure.ts";
import { keyOf, ME_QUERY_KEY, useSession } from "../app/session.tsx";
import { useTexts } from "../app/texts.tsx";
import { AppearancePage } from "../appearance/appearance-page.tsx";
import { AppearancePanel } from "../appearance/panel.tsx";
import { APPEARANCE_PATH } from "../appearance/path.ts";
import { useChoose } from "../companies/choose.tsx";
import { RowFailure } from "../companies/row-failure.tsx";
import { CompanySwitcher } from "../companies/switcher.tsx";
import { StartPage } from "../start/start-page.tsx";
import { MENU, allows, entriesOf, isGroup, keysOf, permissionOf, shownItems, type MenuEntry, type MenuItem } from "./menu.ts";
import { Shortcuts } from "./shortcuts.tsx";
import { TopBar } from "./top-bar.tsx";
import { UserMenu } from "./user-menu.tsx";

/** The pages of the frame, by their menu entry's id. */
const PAGES: Readonly<Record<string, ReactNode>> = { start: <StartPage />, appearance: <AppearancePage /> };

/** What a test may give the frame in place of slice 2d's own: its menu, its pages, and what the top bar's place holds. */
export interface FrameProps {
  readonly menu?: readonly MenuItem[] | undefined;
  readonly pages?: Readonly<Record<string, ReactNode>> | undefined;
  readonly place?: ReactNode;
}

/** A session that works in a company. */
export type SessionInCompany = Session & { readonly company: Company };

/** A text of the catalogue by a key that the menu holds or that is made at run time, such as a permission's label (D37). */
function textOf(texts: Translator, key: TextKey): string {
  return texts.text({ key });
}

/**
 * The person and the company of the frame that the tab's own switch made,
 * until that frame mounts: it puts focus on its company switcher then, or on
 * the toggle when the switcher is in the closed sheet.
 */
let switchedTo: string | undefined;

export interface FrameOwnProps {
  /** The session, in its company. */
  readonly session: SessionInCompany;
  /** Whether the app stands where the person or the company changed (router.tsx): a route that names a record lands on Startsida from there. */
  readonly moved: boolean;
  /** Whether the sidebar is open or collapsed to its icons: the person's choice, which outlives the frame of a company (router.tsx). */
  readonly sidebar: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void };
  /** Whether the side panel "Utseende" is open, which outlives the frame of a company too (router.tsx). */
  readonly panel: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void };
}

export default function Frame({ session, moved, sidebar, panel, menu = MENU, pages = PAGES, place }: FrameProps & FrameOwnProps) {
  const texts = useTexts();
  const { t } = texts;
  const client = useClient();
  const go = useGo();
  const { chose } = useSession();
  const { pathname } = useLocation();
  // The logout and the language are the person's: kept above the routes, so a move to another company keeps a call that runs.
  const { logout, language } = usePersonActions();
  const appearance = useAppearance();
  // The person's look, on every page of the frame: the root puts it on the page. The amounts take their form from the
  // same values, so a switch of company keeps the form too.
  const look = usePersonLook(session.user.id, appearance.values, appearance.saved);
  const { online } = useOnline();
  const me = useQuery({ queryKey: ME_QUERY_KEY, queryFn: ({ signal }) => call((options) => client.getMe(options), { signal }) });
  const meFailure = useReadFailure(me);
  const permissions = me.data?.permissions ?? [];
  const entries = entriesOf(menu);
  const current = entries.find((entry) => matchPath({ path: entry.path, end: true }, pathname) !== null);
  const key = keyOf(session);
  const onAppearancePage = matchPath(APPEARANCE_PATH, pathname) !== null;
  const switcherButton = useRef<HTMLButtonElement>(null);
  const userButton = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelClose = useRef<HTMLButtonElement>(null);
  // The switch's button went with the old frame: focus would fall to the page.
  useEffect(() => {
    const mine = switchedTo === key;
    switchedTo = undefined;
    if (mine) {
      (switcherButton.current ?? toggle.current)?.focus();
    }
  }, [key]);
  // The move and the new session are one update: the router moves in a
  // transition, so the session alone would first render the old address in
  // the new company.
  const onChosen = useCallback(
    (chosen: Session) => {
      startTransition(() => {
        // A choice of the company that the frame shows keeps this frame and its route, and the popover gives focus
        // back to its button.
        if (keyOf(chosen) !== key) {
          if (current?.namesRecord === true) {
            go("/");
          }
          switchedTo = keyOf(chosen);
        }
        chose(chosen);
      });
    },
    [current, go, chose, key],
  );
  // The switcher's choice shows in this frame, beside the popover and the sheet that hold its lists: a choice that ends
  // after they closed keeps its failure and its key. The tab keeps it above the routes (choose.tsx).
  const switching = useChoose("switcher", onChosen);
  if (moved && current?.namesRecord === true) {
    return <GoTo to="/" replace />;
  }
  const title = current === undefined ? "" : textOf(texts, current.label);
  return (
    <AppearanceContext value={appearance}>
    <NumberFormOf setting={look?.numberFormat ?? "browser"}>
    <SidebarProvider narrowQuery={NARROW_SCREEN} open={sidebar.open} onOpenChange={sidebar.onOpenChange} className="h-svh overflow-hidden">
      <Shortcuts page={title} keys={keysOf(current)} appearance={appearance} toggle={toggle} panel={panel}>
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {t("outside.skip")}
      </a>
      <Sidebar label={t("frame.menu")}>
        <TooltipProvider>
          <SidebarHeader className="p-2">
            <CompanySwitcher company={session.company} choice={switching.choice} choose={switching.choose} buttonRef={switcherButton} />
          </SidebarHeader>
          <SidebarContent>
            <MenuNav items={shownItems(menu, permissions)} current={current} loading={me.isPending && !meFailure.waits} waits={meFailure.waits} />
          </SidebarContent>
          <SidebarFooter className="p-2">
            <UserMenu
              session={session}
              me={me.data}
              language={language}
              logout={logout}
              openAppearance={() => {
                if (onAppearancePage) {
                  return document.getElementById("content");
                }
                if (panel.open) {
                  return panelClose.current;
                }
                panel.onOpenChange(true);
                return null;
              }}
              buttonRef={userButton}
              toggle={toggle}
            />
          </SidebarFooter>
        </TooltipProvider>
      </Sidebar>
      <SidebarInset className="h-svh min-w-0">
        <TopBar title={title} place={place} toggleRef={toggle} />
        <div role="status">
          {!online && (
            <p data-look="offline" className="flex items-start gap-2 bg-warning-tint px-6 py-2 text-sm text-warning-ink max-[768px]:px-4">
              <WifiOff aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>{t("frame.offline")}</span>
            </p>
          )}
        </div>
        <main id="content" tabIndex={-1} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6 outline-none max-[768px]:p-4">
          <LanguageLooks language={language} place="frame" />
          <LogoutFailure logout={logout} />
          {meFailure.failure !== undefined && (
            <RowFailure
              failure={meFailure.failure}
              failedText={t("frame.me-failed")}
              busy={meFailure.retrying}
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
      <AppearancePanel open={panel.open} onOpenChange={panel.onOpenChange} onItsPage={onAppearancePage} closeRef={panelClose} opener={userButton} toggle={toggle} />
      </Shortcuts>
    </SidebarProvider>
    </NumberFormOf>
    </AppearanceContext>
  );
}

/** An entry's page, or the you-may-not look when the session lacks its permission. Nothing while the permissions load. */
function EntryPage({ entry, permissions, loaded, page }: { readonly entry: MenuEntry; readonly permissions: readonly string[]; readonly loaded: boolean; readonly page: ReactNode }) {
  const texts = useTexts();
  const { t } = texts;
  if (allows(entry, permissions)) {
    return page;
  }
  if (!loaded) {
    return null;
  }
  return (
    <NotAllowed>
      <p className="font-medium">{t("not-allowed.page", { page: textOf(texts, entry.label) })}</p>
      <p>{t("not-allowed.needs", { permission: textOf(texts, `permission.${permissionOf(entry)}` as TextKey) })}</p>
    </NotAllowed>
  );
}

interface MenuNavProps {
  readonly items: readonly MenuItem[];
  readonly current: MenuEntry | undefined;
  /** Whether the permissions load, which tell which entries show. */
  readonly loading: boolean;
  /** Whether their first read waits for the connection. */
  readonly waits: boolean;
}

/** The menu: its entries and groups, the current entry marked. Choosing an entry closes the sheet on a narrow screen. */
function MenuNav({ items, current, loading, waits }: MenuNavProps) {
  const texts = useTexts();
  const { t } = texts;
  return (
    <nav aria-label={t("frame.menu")} aria-busy={loading || undefined} className="flex flex-col">
      {items.map((item) =>
        isGroup(item) ? (
          <Group key={item.id} label={textOf(texts, item.label)}>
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
      {loading && (
        <div className="px-2">
          <Loading rows={2} />
        </div>
      )}
      {waits && <MenuWaits />}
    </nav>
  );
}

/** "Kräver anslutning" where the entries that need a permission would come: while the sidebar is collapsed to its icons, an icon, with the words as its tooltip. */
function MenuWaits() {
  const { t } = useTexts();
  const { state, narrow } = useSidebar();
  const words = t("outside.needs-connection");
  return (
    <Tooltip disabled={state === "expanded" || narrow}>
      <TooltipTrigger
        render={<p role="status" className="mx-2 flex items-center px-2 py-1 text-sm text-sidebar-secondary group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0" />}
      >
        <WifiOff aria-hidden className="hidden size-4 shrink-0 group-data-[collapsible=icon]:block" />
        <span className="group-data-[collapsible=icon]:sr-only">{words}</span>
      </TooltipTrigger>
      <TooltipContent side="right">{words}</TooltipContent>
    </Tooltip>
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

/** An entry's icon, which stays when the sidebar is collapsed to its icons: Startsida's house, and for Mitt utseende the palette of the user menu's Utseende (app-shell.md). */
function EntryIcon({ id }: { readonly id: string }) {
  return id === "start" ? <House aria-hidden /> : id === "appearance" ? <Palette aria-hidden /> : <Dot aria-hidden />;
}

/**
 * The current entry's colours: the menu accent's. In forced colours, which
 * take a background's colour away, it has the system's own colours of what
 * is selected.
 */
const CURRENT =
  "data-active:bg-nav-active-bg data-active:text-nav-active-fg forced-colors:data-active:bg-[Highlight] forced-colors:data-active:text-[HighlightText] forced-colors:data-active:ring-0 forced-colors:data-active:forced-color-adjust-none";

/** An entry of the menu: its link, and its label as a tooltip while the sidebar is collapsed to its icons. */
function Entry({ entry, current }: { readonly entry: MenuEntry; readonly current: boolean }) {
  const texts = useTexts();
  const { setOpenNarrow, state, narrow } = useSidebar();
  const label = textOf(texts, entry.label);
  return (
    <SidebarMenuItem>
      <Tooltip disabled={state === "expanded" || narrow}>
        <SidebarMenuButton
          isActive={current}
          className={CURRENT}
          render={
            <TooltipTrigger
              render={
                <Link
                  to={appPath(entry.path)}
                  aria-current={current ? "page" : undefined}
                  onClick={() => {
                    setOpenNarrow(false);
                  }}
                />
              }
            />
          }
        >
          <EntryIcon id={entry.id} />
          <span>{label}</span>
        </SidebarMenuButton>
        <TooltipContent side="right">{label}</TooltipContent>
      </Tooltip>
    </SidebarMenuItem>
  );
}
