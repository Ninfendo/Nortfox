// SPDX-License-Identifier: AGPL-3.0-only

// The user menu at the bottom of the sidebar (issue #13; plan 2.8;
// docs/design/app-shell.md, User menu; D7 and D54). Its button shows the
// person's initials, name and current company, not the e-mail address;
// collapsed to its icons, the initials alone, with the rest for a screen
// reader. It opens upward as a menu, 272 px wide: the header with the name,
// the company, and "Systemadministratör" as a badge where the person is one
// there, which getMe's membership tells, so no badge shows until it answers
// or when it fails; then "Språk" with the current language, "Kortkommandon"
// with ?, a separator, and "Logga ut från NortFox". "Utseende" comes with
// slice 2d's part 5, and "Hantera NortFox ID" with slice 2g. "Språk" expands
// two radio items in the same menu, Svenska and Engelska: choosing one
// saves it at once with updateMe, loads its texts, changes the screen with
// no reload, and closes the menu; the frame confirms it in a status, and
// shows a failure at the top of its content area (frame.tsx). While a change
// runs, the same language chosen again sends nothing more. The language is
// the person's, in every company. Under 768 px the menu is in the sheet,
// and choosing a language or the logout closes the sheet too, so the
// confirmation or the failure at the top of the content area is seen, and
// focus goes to the sheet's toggle, "Öppna menyn" (app-shell.md: choosing an
// item closes it). While the browser is offline, Språk's items and the
// logout say "Kräver anslutning" and send nothing. The button takes the
// ring of the sidebar's other controls.

import type { Me, Profile } from "@nortfox/client";
import type { Language } from "@nortfox/i18n";
import { Badge, initialsOf, Menu, MenuContent, MenuGroup, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuShortcut, MenuTrigger, useSidebar } from "@nortfox/ui";
import { ChevronsUpDown, Keyboard, Languages, LogOut } from "lucide-react";
import { useCallback, useId, useRef, useState, type RefObject } from "react";
import { failureOf, keyedWrite, type Failure, type KeyedWrite } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import type { Logout } from "../app/logout.tsx";
import { useOnline } from "../app/online.ts";
import { useSession } from "../app/session.tsx";
import { textsOf, useTexts } from "../app/texts.tsx";
import type { SessionInCompany } from "./frame.tsx";
import { useOpenShortcuts } from "./shortcuts.tsx";

/** A change of the language that failed: why, and a way to send it again with its key. */
export interface FailedChange {
  readonly failure: Failure;
  readonly retry: () => void;
}

/** A change of the language: its call, the change that failed, and the language it set last, which the frame confirms. */
export interface LanguageChange {
  readonly choose: (language: Language) => void;
  readonly failed: FailedChange | undefined;
  readonly confirmed: Language | undefined;
}

/**
 * The person's language, changed with updateMe and a key, which "Försök
 * igen" sends again. The new language's texts load before the session takes
 * the answer, so the screen changes in one update. Another tab takes it at
 * its next read of the session (D41).
 */
export function useLanguageChange(): LanguageChange {
  const client = useClient();
  const { userChanged } = useSession();
  const [failed, setFailed] = useState<FailedChange | undefined>(undefined);
  const [confirmed, setConfirmed] = useState<Language | undefined>(undefined);
  // The change that runs or failed, with its key, and whether its call runs.
  const pending = useRef<{ readonly language: Language; readonly change: KeyedWrite<Profile>; running: boolean } | undefined>(undefined);
  const run = useCallback(
    async (language: Language) => {
      const kept = pending.current?.language === language ? pending.current : { language, change: keyedWrite((options) => client.updateMe({ language }, options)), running: false };
      // The same change runs: a second call would send its key while the first runs, which the server refuses.
      if (kept.running) {
        return;
      }
      pending.current = kept;
      kept.running = true;
      setFailed(undefined);
      try {
        const profile = await kept.change.run();
        await textsOf(profile.user.language);
        pending.current = undefined;
        setFailed(undefined);
        setConfirmed(profile.user.language);
        userChanged(profile.user);
      } catch (error) {
        setFailed({ failure: failureOf(error), retry: () => void run(language) });
      } finally {
        kept.running = false;
      }
    },
    [client, userChanged],
  );
  const choose = useCallback(
    (language: Language) => {
      void run(language);
    },
    [run],
  );
  return { choose, failed, confirmed };
}

export interface UserMenuProps {
  readonly session: SessionInCompany;
  /** getMe's answer, once it has come: its membership tells whether the person is a system administrator here. */
  readonly me: Me | undefined;
  readonly language: LanguageChange;
  readonly logout: Logout;
  /** The sheet's toggle, "Öppna menyn", where focus goes when a choice in the menu closed the sheet. */
  readonly toggle: RefObject<HTMLButtonElement | null>;
}

export function UserMenu({ session, me, language, logout, toggle }: UserMenuProps) {
  const { t } = useTexts();
  const { online } = useOnline();
  const { openNarrow, setOpenNarrow } = useSidebar();
  const openShortcuts = useOpenShortcuts();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // Whether a choice closed the sheet as well as the menu: focus goes to the sheet's toggle then.
  const sheetClosed = useRef(false);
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
  const current = user.language;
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
      <MenuTrigger
        ref={button}
        render={
          <button
            type="button"
            className="flex w-full min-w-0 items-center gap-2 overflow-hidden rounded-md p-2 text-left outline-none group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0.5 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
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
      <MenuContent
        side="top"
        align="start"
        finalFocus={() => {
          const closed = sheetClosed.current;
          sheetClosed.current = false;
          return closed ? toggle.current : true;
        }}
        className="w-[272px] max-w-[calc(100vw-2rem)]"
      >
        <div className="flex flex-col gap-1 px-2 py-1.5 text-sm">
          <span className="font-medium">{user.name}</span>
          <span className="text-muted-foreground">{company.name}</span>
          {me?.membership?.adminLevel !== undefined && <Badge variant="secondary">{t("companies.system-administrator")}</Badge>}
        </div>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem
            closeOnClick={false}
            aria-expanded={languages}
            onClick={() => {
              setLanguages((shown) => !shown);
            }}
          >
            <Languages aria-hidden />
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
                  {reason !== undefined && (
                    <span aria-hidden className="mr-6 text-xs text-muted-foreground">
                      {reason}
                    </span>
                  )}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          )}
          <MenuItem
            onClick={() => {
              openShortcuts(button.current);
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
          aria-describedby={why}
          onClick={() => {
            leaveSheet();
            void logout.run();
          }}
        >
          <LogOut aria-hidden />
          <span className="flex-1">{t("session.logout")}</span>
          {reason !== undefined && (
            <span aria-hidden className="text-xs text-muted-foreground">
              {reason}
            </span>
          )}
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
