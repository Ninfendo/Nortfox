// SPDX-License-Identifier: AGPL-3.0-only

// The pages of Hantera NortFox ID, under /me (docs/design/screens/
// profile.md; issue #148), in a file of their own with their words
// (texts.ts): each section of sections.ts at its own address, in the page
// that they share (profile-layout.tsx). Any other address under /me goes to
// Personuppgifter, in its place in the history, and so does a section's
// address before the section is built. The router gives them to a person
// who is signed in, with a company or with none (app/router.tsx).

import type { Session } from "@nortfox/client";
import type { ReactNode } from "react";
import { matchPath, useLocation } from "react-router";
import { GoTo } from "../app/go.tsx";
import { AboutPage } from "./about/about-page.tsx";
import { ActivityPage } from "./activity/activity-page.tsx";
import { PersonalPage } from "./personal/personal-page.tsx";
import { ProfileLayout } from "./profile-layout.tsx";
import { SECTIONS, type Section } from "./sections.ts";

/** What each section shows under its heading. */
const PAGES = {
  "/me": (session) => <PersonalPage session={session} />,
  "/me/activity": () => <ActivityPage />,
  "/me/about": () => <AboutPage />,
} as const satisfies Record<Section["path"], (session: Session) => ReactNode>;

export default function MeRoutes({ session }: { readonly session: Session }) {
  const { pathname } = useLocation();
  const section = SECTIONS.find(({ path }) => matchPath(path, pathname) !== null);
  if (section === undefined) {
    return <GoTo to="/me" replace />;
  }
  return (
    <ProfileLayout session={session} section={section}>
      {PAGES[section.path](session)}
    </ProfileLayout>
  );
}
