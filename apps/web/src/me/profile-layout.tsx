// SPDX-License-Identifier: AGPL-3.0-only

// The page that the sections of Hantera NortFox ID share (docs/design/
// screens/profile.md, The page; plan 2.3; issue #148). It stands outside the
// company frame, as in the established system: no sidebar, no switcher and
// no shortcuts of the frame. A skip link leads past the top bar and the side
// menu to the section. The top bar, which does not stick, so it never
// covers what has focus, has one link back, to the company's Startsida or,
// with no company, to the company picker's page, the greeting with the
// person's first name, or the whole name when no first name is known (issue
// #243), from the session, which a change of it updates at once, and "Logga
// ut", the tab's one logout (app/logout.tsx). A company name that is
// wider than its place ends in an ellipsis, and a tip shows it whole then,
// on hover and on focus. The tip takes no pointer, since it can lie over
// "Logga ut". The words back to the picker, which are the page's
// own, break onto more lines. A person's name shows whole: it breaks in at
// most half the bar, and under 768 px on a line of its own, so the link back
// and "Logga ut" keep their places. With a large font in the browser the
// name has its own line in a wider window too, and "Logga ut" goes under the
// link back where the two have no room beside each other. Below the top bar
// stand the page's looks: the offline bar, a logout that failed, what a
// change of the language ended with, also one that the person started in the
// frame (app/person-actions.tsx), and the notice of any other change
// (shared/notices.tsx). Then the heading. The side menu lists the
// sections that routes.tsx gives it, the current one marked. Under 768 px,
// the frame's own breakpoint, the Select "Avsnitt" takes its place, and the
// focus that the one had goes to the other. So it does in a wider window
// where a large font in the browser would leave the section less room than
// the side menu has. A chosen section's heading takes focus, so a screen
// reader reads it and Tab goes on into the section; the first section of a
// visit moves no focus, as a page that loads does, unless the person comes
// from the link page, whose control had it (oidc/way-back.tsx). The heading
// also takes the focus of a look that goes, such as a failed read's "Försök
// igen" that succeeded. The document's title names the section. The second
// half of a double press on what has just gone does nothing on any of the
// pages (routes.tsx).

import type { Company, Session } from "@nortfox/client";
import {
  Button,
  Field,
  FieldLabel,
  NARROW_SCREEN,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  useMediaQuery,
} from "@nortfox/ui";
import { ArrowLeft } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { appPath, useGo } from "../app/go.tsx";
import { LanguageLooks } from "../app/language-looks.tsx";
import { LogoutFailure, useLogout } from "../app/logout.tsx";
import { OfflineBar } from "../app/offline-bar.tsx";
import { useOnline } from "../app/online.ts";
import { usePersonActions } from "../app/person-actions.tsx";
import { SkipLink } from "../app/skip-link.tsx";
import { useWayBack } from "./oidc/way-back.tsx";
import type { Section } from "./sections.ts";
import { useDocumentTitle } from "./shared/document-title.ts";
import { LanguageLookProvider } from "./shared/language-look.ts";
import { NoticeRegion } from "./shared/notices.tsx";
import { useListOver } from "./shared/over-page.ts";
import { SectionHeadingProvider } from "./shared/section-heading.ts";
import { useMeTexts } from "./texts.ts";

/** Where "Avsnitt" stands in the side menu's place. Beside the section the side menu takes 13rem, the room between them 2rem and the gutters 2rem. */
export const NO_SIDE_MENU = `${NARROW_SCREEN}, (width < 30rem)`;

export interface ProfileLayoutProps {
  readonly session: Session;
  /** The section that the address names. */
  readonly section: Section;
  /** The sections that the side menu lists, `section` among them. */
  readonly sections: readonly Section[];
  /** What the section shows under its heading. */
  readonly children: ReactNode;
}

export function ProfileLayout({ session, section, sections, children }: ProfileLayoutProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const { online } = useOnline();
  const { language } = usePersonActions();
  const logout = useLogout();
  const { user, company } = session;
  const reason = online ? undefined : t("outside.needs-connection");
  useDocumentTitle(t("me.title.section", { section: texts.text(section.name) }));
  const narrow = useMediaQuery(NO_SIDE_MENU);
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const languageLook = useRef<HTMLDivElement>(null);
  // The section that showed last: a move to another one gives its heading focus, and the first one shows without.
  const last = useRef(section);
  const { landing } = useWayBack();
  useEffect(() => {
    if (last.current !== section || landing.current !== undefined) {
      last.current = section;
      heading.current?.focus();
    }
  }, [section, landing]);
  return (
    <TooltipProvider>
      <div className="min-h-svh bg-background text-foreground">
        <SkipLink />
        <header className="@container">
          {/* The width in rem follows the browser's font size, and the window's does not: 42rem is less than any window of 768 px with a font of 16 px. */}
          <div className="flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2 min-[768px]:@2xl:grid min-[768px]:@2xl:grid-cols-[minmax(0,1fr)_fit-content(50%)_auto]">
            <div className="min-w-0 flex-[1_1_8rem]">
              <BackLink company={company} />
            </div>
            <p className="order-last basis-full wrap-anywhere min-[768px]:@2xl:order-none min-[768px]:@2xl:text-right">{t("me.page.welcome", { name: user.firstName ?? user.name })}</p>
            <Button type="button" variant="outline" className="ms-auto" busy={logout.busy} disabledReason={reason} onClick={() => void logout.run()}>
              {t("me.page.logout")}
            </Button>
          </div>
          <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 px-4 pt-6">
            {!online && <OfflineBar text={t("me.page.offline")} />}
            <LogoutFailure logout={logout} disabledReason={reason} />
            <LanguageLooks language={language} place="profile" focusAfter={heading} look={languageLook} />
            <NoticeRegion section={section.path} />
            <h1 className="text-2xl font-semibold">{t("me.page.title")}</h1>
          </div>
        </header>
        <div className={`mx-auto w-full max-w-[960px] gap-x-8 gap-y-6 px-4 py-6 ${narrow ? "flex flex-col" : "grid grid-cols-[13rem_minmax(0,1fr)]"}`}>
          <SideMenu section={section} sections={sections} narrow={narrow} />
          {/* A control that the page scrolls to keeps room for its focus ring. */}
          <main id="content" tabIndex={-1} className="min-w-0 outline-none **:scroll-my-2">
            <section key={section.path} aria-labelledby={headingId} className="flex flex-col gap-4">
              <h2 ref={heading} id={headingId} tabIndex={-1} className="text-xl font-semibold wrap-anywhere outline-none">
                {texts.text(section.heading)}
              </h2>
              <SectionHeadingProvider value={heading}>
                <LanguageLookProvider value={languageLook}>{children}</LanguageLookProvider>
              </SectionHeadingProvider>
            </section>
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}

/** "Tillbaka till {company}", to its Startsida, or to the company picker's page when the session has no company. */
function BackLink({ company }: { readonly company: Company | undefined }) {
  const { t } = useMeTexts();
  const words = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(false);
  const text = company === undefined ? t("me.page.back-to-picker") : t("me.page.back-to-company", { company: company.name });
  return (
    <Tooltip
      disableHoverablePopup
      open={shown}
      onOpenChange={(open) => {
        // Only a name that the ellipsis cuts needs a tip.
        const cut = words.current !== null && words.current.scrollWidth > words.current.clientWidth;
        setShown(open && cut);
      }}
    >
      <TooltipTrigger
        render={<Link to={appPath(company === undefined ? "/companies" : "/")} className="flex w-fit max-w-full items-center gap-2 rounded-sm text-link underline-offset-4 hover:underline" />}
      >
        <ArrowLeft aria-hidden className="size-4 shrink-0" />
        <span ref={words} className={company === undefined ? "min-w-0 wrap-anywhere" : "truncate"}>
          {text}
        </span>
      </TooltipTrigger>
      {/* No wider than the window leaves room for: 20 rem and the margin that Base UI keeps are more than a window of 320 px. */}
      <TooltipContent side="bottom" align="start" className="max-w-[min(20rem,var(--available-width))]">
        <span className="wrap-anywhere">{text}</span>
      </TooltipContent>
    </Tooltip>
  );
}

interface SectionsProps {
  /** The current section. */
  readonly section: Section;
  /** Every section that the menu lists, in order. */
  readonly sections: readonly Section[];
}

interface SideMenuProps extends SectionsProps {
  /** Whether "Avsnitt" stands in its place. */
  readonly narrow: boolean;
}

/**
 * The side menu: the sections' links, or "Avsnitt" in a narrow window
 * (NO_SIDE_MENU). When the window crosses that width, as when a phone is
 * turned or the page is zoomed, the one goes with the focus in it, and the
 * focus would fall to the page's body: the other takes it, on "Avsnitt" or
 * on the current section's link.
 */
function SideMenu({ section, sections, narrow }: SideMenuProps) {
  const { t } = useMeTexts();
  const menu = useRef<HTMLElement>(null);
  // Whether the focus came last to the side menu, or to the open list of "Avsnitt", whose events React brings here from its portal. A control that goes tells no blur, and one keeps its focus while the window has none.
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (focused.current && document.activeElement === document.body) {
      menu.current?.querySelector<HTMLElement>("[role=combobox], [aria-current=page]")?.focus();
    }
  }, [narrow]);
  return (
    <nav
      ref={menu}
      aria-label={t("me.page.section")}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(event) => {
        focused.current = event.target === document.activeElement;
      }}
    >
      {narrow ? <SectionSelect key={section.path} section={section} sections={sections} /> : <SectionLinks section={section} sections={sections} />}
    </nav>
  );
}

/** A link to each section, the current one marked: the one that the router found, also at an address with a slash at its end, which a NavLink takes for another. */
function SectionLinks({ section, sections }: SectionsProps) {
  const texts = useMeTexts();
  return (
    <ul className="flex flex-col gap-1">
      {sections.map(({ path, name }) => (
        <li key={path}>
          <Link
            to={appPath(path)}
            aria-current={path === section.path ? "page" : undefined}
            className="flex h-9 items-center rounded-md px-3 hover:bg-muted aria-[current=page]:bg-nav-active-bg aria-[current=page]:font-medium aria-[current=page]:text-nav-active-fg"
          >
            {texts.text(name)}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Avsnitt", the side menu in a narrow window. A choice moves to the
 * section, whose heading takes focus, and the list that closes leaves it
 * there. Each section has one of its own (its key), so a list that stands
 * open while the browser's Back brings another section goes with the one
 * before.
 */
function SectionSelect({ section, sections }: SectionsProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const go = useGo();
  const id = useId();
  const list = useListOver();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{t("me.page.section")}</FieldLabel>
      <Select
        items={sections.map(({ path, name }) => ({ value: path, label: texts.text(name) }))}
        value={section.path}
        onValueChange={(path: Section["path"]) => {
          go(path);
        }}
        open={list.open}
        onOpenChange={list.onOpenChange}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent aria-label={t("me.page.section")}>
          {sections.map(({ path, name }) => (
            <SelectItem key={path} value={path}>
              {texts.text(name)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
