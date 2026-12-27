// SPDX-License-Identifier: AGPL-3.0-only

// The user menu at the bottom of the sidebar (issue #13; plan 2.8;
// docs/design/app-shell.md, User menu; D7 and D54). Its button shows the
// person's initials, name and current company, not the e-mail address;
// collapsed to its icons, the initials alone, with the rest for a screen
// reader and as a tooltip, which takes no pointer, while the menu is
// closed. It opens upward as a menu, 272 px wide, with focus on its first
// item at every open, a click's too: the header with the name, the company,
// and "Systemadministratör" as a badge where the person is one there, which
// getMe's membership tells, so no badge shows until it answers or when it
// fails; then "Hantera NortFox ID", which opens the person's own page, /me
// (slice 2g); "Utseende", which opens the side panel (appearance/panel.tsx),
// or, when its controls are on the screen already, takes focus to them: to
// the open panel's "Stäng", or on "Mitt utseende" to the page's content;
// "Språk" with the current language, "Kortkommandon" with ?, a separator,
// and "Logga ut från NortFox". The page of /me stands outside the frame, so
// the menu, the sheet under 768 px and an open side panel go with the frame.
// "Språk" expands two radio items in the same menu, Svenska and Engelska:
// choosing one saves it at once with updateMe, loads its texts, changes the
// screen with no reload, and closes the menu; the frame confirms it in a
// status, and shows a failure at the top of its content area (frame.tsx).
// While a change runs, the menu shows the language chosen last, and the
// change waits for the one that runs (person-actions.tsx, which keeps the
// language and the logout above the routes). While either runs, its entry
// keeps its label, with a spinner in place of its icon and aria-busy
// (rules.md, section 5): the logout takes no click then, and Språk still
// does. The language is the person's, in every company. Under 768 px the
// menu is in the sheet, and choosing Utseende, a language or the logout
// closes the sheet too, so the confirmation or the failure at the top of
// the content area is seen, and focus goes to the sheet's toggle, "Öppna
// menyn" (app-shell.md: choosing an item closes it). At every width focus
// stays where it is when it stands outside the menu and the sidebar by then,
// as in the side panel or in Kortkommandon. While the browser is offline,
// Språk's items and the logout say "Kräver anslutning" and send nothing.

import type { Me } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import {
  Badge,
  initialsOf,
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuReason,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  Spinner,
  Tooltip,
  TooltipTrigger,
  useSidebar,
} from "@nortfox/ui";
import { ChevronsUpDown, Keyboard, Languages, LogOut, Palette, UserRoundCog } from "lucide-react";
import { useId, useRef, useState, type RefObject } from "react";
import { useGo } from "../app/go.tsx";
import { useOnline } from "../app/online.ts";
import type { LanguageChange, Logout } from "../app/person-actions.tsx";
import { useTexts } from "../app/texts.tsx";
import { NamesTip } from "../companies/names-tip.tsx";
import type { SessionInCompany } from "./frame.tsx";
import { useOpenShortcuts } from "./shortcuts.tsx";

export interface UserMenuProps {
  readonly session: SessionInCompany;
  /** getMe's answer, once it has come: its membership tells whether the person is a system administrator here. */
  readonly me: Me | undefined;
  readonly language: LanguageChange;
  readonly logout: Logout;
  /** Opens the side panel "Utseende", unless its controls are on the screen already: then it gives what takes focus there. */
  readonly openAppearance: () => HTMLElement | null;
  /** The menu's button, which the side panel gives focus back to. */
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  /** The sheet's toggle, "Öppna menyn", where focus goes when a choice in the menu closed the sheet. */
  readonly toggle: RefObject<HTMLButtonElement | null>;
}

export function UserMenu({ session, me, language, logout, openAppearance, buttonRef, toggle }: UserMenuProps) {
  const { t } = useTexts();
  const { online } = useOnline();
  const { openNarrow, setOpenNarrow, state, narrow } = useSidebar();
  const openShortcuts = useOpenShortcuts();
  const go = useGo();
  const first = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Whether a choice closed the sheet as well as the menu: focus goes to the sheet's toggle then.
  const sheetClosed = useRef(false);
  // Where focus goes when Utseende was chosen with its controls on the screen already.
  const toAppearance = useRef<HTMLElement>(null);
  /** Closes the sheet under 768 px, when the menu stands in it, since choosing an item closes it. */
  const leaveSheet = () => {
    if (openNarrow) {
      sheetClosed.current = true;
      setOpenNarrow(false);
    }
  };
  // Språk's two items show once Språk is activated, until the menu closes.
  const [languages, setLanguages] = useState(false);
  const { user, company } = session;
  // The session's language, or the one chosen last while a change runs.
  const current = language.chosen ?? user.language;
  const name = (shown: Language) => (shown === "sv" ? t("language.sv") : t("language.en"));
  const reason = online ? undefined : t("outside.needs-connection");
  const reasonId = useId();
  // The reason is each item's description, not part of its name.
  const why = reason === undefined ? undefined : reasonId;
  return (
    <Menu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setLanguages(false);
        }
      }}
    >
      <Tooltip disabled={open || state === "expanded" || narrow} disableHoverablePopup>
        <MenuTrigger
          ref={buttonRef}
          render={
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 overflow-hidden rounded-md p-2 text-left group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0.5 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                />
              }
            />
          }
        >
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-xs font-medium text-sidebar-accent-foreground">
            {initialsOf(user.name)}
          </span>
          <span className="flex min-w-0 flex-1 flex-col group-data-[collapsible=icon]:sr-only">
            <span className="truncate text-sm font-medium">{user.name}</span>
            <span className="truncate text-xs text-sidebar-secondary">{company.name}</span>
          </span>
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 group-data-[collapsible=icon]:hidden" />
        </MenuTrigger>
        <NamesTip name={user.name} more={company.name} />
      </Tooltip>
      <MenuContent
        side="top"
        align="start"
        // Every open, a click's too, puts focus on the first item, Hantera NortFox ID (app-shell.md).
        initialFocus={() => first.current}
        finalFocus={() => {
          const closed = sheetClosed.current;
          sheetClosed.current = false;
          const there = toAppearance.current;
          toAppearance.current = null;
          if (there !== null) {
            there.focus();
            return false;
          }
          const focused = document.activeElement;
          // The side panel, or Kortkommandon, may have taken focus before the menu is gone.
          if (focused !== document.body && focused?.closest("[role=menu], [data-slot=sidebar]") === null) {
            return false;
          }
          return closed ? toggle.current : true;
        }}
        className="w-[272px] max-w-[calc(100vw-2rem)]"
      >
        <div className="flex flex-col gap-1 px-2 py-1.5 text-sm">
          <span className="font-medium wrap-anywhere">{user.name}</span>
          <span className="text-muted-foreground wrap-anywhere">{company.name}</span>
          {me?.membership?.adminLevel !== undefined && <Badge variant="secondary">{t("companies.system-administrator")}</Badge>}
        </div>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem
            ref={first}
            onClick={() => {
              go("/me");
            }}
          >
            <UserRoundCog aria-hidden />
            <span className="flex-1">{t("user-menu.nortfox-id")}</span>
          </MenuItem>
          <MenuItem
            onClick={() => {
              leaveSheet();
              toAppearance.current = openAppearance();
            }}
          >
            <Palette aria-hidden />
            <span className="flex-1">{t("appearance.title")}</span>
          </MenuItem>
          <MenuItem
            closeOnClick={false}
            aria-expanded={languages}
            aria-busy={language.chosen !== undefined || undefined}
            onClick={() => {
              setLanguages((shown) => !shown);
            }}
          >
            {language.chosen === undefined ? <Languages aria-hidden /> : <Spinner />}
            <span className="flex-1">{t("user-menu.language")}</span>
            <MenuShortcut>{name(current)}</MenuShortcut>
          </MenuItem>
          {languages && (
            <MenuRadioGroup
              value={current}
              onValueChange={(chosen: Language) => {
                if (chosen !== current) {
                  language.choose(chosen);
                }
              }}
            >
              {(["sv", "en"] as const).map((one) => (
                <MenuRadioItem key={one} value={one} closeOnClick disabled={reason !== undefined} aria-describedby={why} onClick={leaveSheet} className="pl-8">
                  <span className="flex-1">{name(one)}</span>
                  {reason !== undefined && <MenuReason className="mr-6">{reason}</MenuReason>}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          )}
          <MenuItem
            onClick={() => {
              openShortcuts(buttonRef.current);
            }}
          >
            <Keyboard aria-hidden />
            <span className="flex-1">{t("user-menu.shortcuts")}</span>
            <MenuShortcut>{t("shortcuts.key.help")}</MenuShortcut>
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          disabled={reason !== undefined || logout.busy}
          aria-busy={logout.busy || undefined}
          aria-describedby={why}
          onClick={() => {
            leaveSheet();
            void logout.run();
          }}
        >
          {logout.busy ? <Spinner /> : <LogOut aria-hidden />}
          <span className="flex-1">{t("session.logout")}</span>
          {reason !== undefined && <MenuReason>{reason}</MenuReason>}
        </MenuItem>
        {reason !== undefined && (
          <span id={reasonId} hidden>
            {reason}
          </span>
        )}
      </MenuContent>
    </Menu>
  );
}
