// SPDX-License-Identifier: AGPL-3.0-only

// The pages of Hantera NortFox ID, under /me (docs/design/screens/
// profile.md; issue #148), in a file of their own with their words
// (texts.ts): each section of sections.ts at its own address, in the page
// that they share (profile-layout.tsx). Any other address under /me goes to
// Personuppgifter, in its place in the history, and so does a section's
// address before the section is built, or when the link that the section
// shows is not set. The router gives them to a person who is signed in,
// with a company or with none (app/router.tsx).
//
// The pages are the person's: a company that another tab chooses leaves them
// as they stand, and changes the cache under them (shared/session-query.ts).
// Kontoaktivitet, which holds nothing to lose, is mounted anew then, also
// when the session could not be read at first.
//
// The operator's links are read here, above the choice of a section, once
// for the whole visit, since they change only when the server starts again.
// After a call that failed, a move to another section makes it again: one
// failure must not hide the privacy notice for the whole visit. The page
// that the sections share stays while an answer sends the person to
// Personuppgifter, so that section's heading takes the focus, as at any
// move between them.
//
// The notice of a change is kept here too, above the sections, so one that
// is said on the way to a section shows there (shared/notices.tsx).

import type { OperatorLinks, Session } from "@nortfox/client";
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { matchPath, useLocation } from "react-router";
import { call } from "../api/call.ts";
import { useClient } from "../api/client.ts";
import { GoTo } from "../app/go.tsx";
import { useCovered } from "../app/kept-page.tsx";
import { keyOf } from "../app/session.tsx";
import { AboutPage } from "./about/about-page.tsx";
import { ActivityPage } from "./activity/activity-page.tsx";
import { PersonalPage } from "./personal/personal-page.tsx";
import { PrivacyPage } from "./privacy/privacy-page.tsx";
import { ProfileLayout } from "./profile-layout.tsx";
import { SECTIONS, isSet, listedSections, type Section } from "./sections.ts";
import { SecurityPage } from "./security/security-page.tsx";
import { NoticesProvider } from "./shared/notices.tsx";
import { useInstallQuery } from "./shared/session-query.ts";
import { TermsPage } from "./terms/terms-page.tsx";
import "../signed-in.css";

/** What goes while the page is hidden, since the session could not be read, and is mounted anew once it shows again. */
function Anew({ children }: { readonly children: ReactNode }) {
  return useCovered() ? null : children;
}

/** What each section shows under its heading. */
const PAGES = {
  "/me": (session) => <PersonalPage session={session} />,
  "/me/security": (session) => <SecurityPage session={session} />,
  "/me/activity": (session) => (
    <Anew>
      <ActivityPage key={keyOf(session)} />
    </Anew>
  ),
  "/me/privacy": (_, links) => <PrivacyPage links={links} />,
  "/me/terms": (_, links) => <TermsPage links={links} />,
  "/me/about": () => <AboutPage />,
} as const satisfies Record<Section["path"], (session: Session, links: UseQueryResult<OperatorLinks>) => ReactNode>;

/** The operator's links, read once for the visit, and again at each move to another section after the call failed. */
function useOperatorLinks(section: Section | undefined): UseQueryResult<OperatorLinks> {
  const client = useClient();
  const links = useInstallQuery<OperatorLinks>({ queryKey: ["operator-links"], queryFn: ({ signal }) => call((options) => client.getOperatorLinks(options), { signal, counts: false }) });
  const { isError, refetch } = links;
  const last = useRef(section);
  useEffect(() => {
    if (last.current !== section) {
      last.current = section;
      if (isError) {
        void refetch();
      }
    }
  }, [section, isError, refetch]);
  return links;
}

export default function MeRoutes({ session }: { readonly session: Session }) {
  return (
    <NoticesProvider>
      <Pages session={session} />
    </NoticesProvider>
  );
}

/** The section that the address names, in the page that the sections share. */
function Pages({ session }: { readonly session: Session }) {
  const { pathname } = useLocation();
  const section = SECTIONS.find(({ path }) => matchPath(path, pathname) !== null);
  const links = useOperatorLinks(section);
  if (section === undefined) {
    return <GoTo to="/me" replace />;
  }
  return (
    <ProfileLayout session={session} section={section} sections={listedSections(links.data, section)}>
      {links.data === undefined || isSet(section, links.data) ? PAGES[section.path](session, links) : <GoTo to="/me" replace />}
    </ProfileLayout>
  );
}
