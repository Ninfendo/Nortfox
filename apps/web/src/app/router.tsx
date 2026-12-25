// SPDX-License-Identifier: AGPL-3.0-only

// The app's routes, from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page; with a company, the
// frame, in a code-split file, at Startsida and the menu's other addresses,
// and the picker's page. The company is not in the address: the session
// holds it, as in the established system. The routes are keyed by the
// person and the company, so a switch, or another tab's, leaves nothing of
// the old company on the page (plan 2.1). The route stays where the person
// or the company changed, but one that names a record lands on Startsida
// (D54), however the change came: the tab's own switch, another tab's news,
// or a read on the tab's return. The person's choice of the sidebar, open
// or collapsed to its icons, outlives the frame of a company, in memory
// only (app-shell.md: a switch reloads data, not the app). An address that
// the session's routes lack goes to the session's start, through go.tsx,
// which takes a path of the app only.
// While the session is read, while the texts of a person who has just
// signed in come, and while a page's file comes, the page shows nothing for
// 300 ms and then a skeleton (loading.tsx; rules.md, section 5), or "Kräver
// anslutning" while the browser is offline and the texts or the page's file
// have not come. So it does after a move inside the app too, which leaves
// the old page at once: the company picker's page and the frame each have a
// Suspense of their own, by its key, since React would keep one that both
// had on the old page until the file came, and the click would seem to do
// nothing. When the session cannot be read, the server-failed look shows, and
// its "Försök igen" is busy while the session is read again: one read at a
// time (plan 2.9). When the browser's going offline kept it from being read,
// the offline bar shows instead, and the session is read again once the
// browser is online (rules.md, section 5).

import { Suspense, useEffect, useState } from "react";
import { Route, Routes, useLocation } from "react-router";
import { errorIdOf, type Failure } from "../api/call.ts";
import { LoginPage } from "../login/login-page.tsx";
import type { FrameProps } from "../frame/frame.tsx";
import { lazyPage } from "./chunk-reload.tsx";
import { ServerFailed } from "./failure.tsx";
import { GoTo } from "./go.tsx";
import { PageLoading } from "./loading.tsx";
import { OfflineBar } from "./offline-bar.tsx";
import { useOnline } from "./online.ts";
import { OutsidePage } from "./outside.tsx";
import { keyOf, useSession } from "./session.tsx";
import { useTexts, useTextsReady } from "./texts.tsx";

/**
 * The company picker's page and the frame, each in a file of its own, so
 * the first file holds the login page and stays within its budget
 * (scripts/guards/web-dist-cli.ts): the picker's lists, its menus and the
 * switcher load after the sign-in. A test replaces them, as it does
 * `englishFile`.
 */
export const pageFiles = {
  companies: () => import("../companies/companies-page.tsx"),
  frame: () => import("../frame/frame.tsx"),
};
const CompaniesPage = lazyPage(() => pageFiles.companies());
const Frame = lazyPage(() => pageFiles.frame());

/** A page whose file, or whose person's texts, have not come: while the browser is offline they come once the browser is online again (chunk-reload.tsx). The words are in the language that the page showed last. */
function FileLoading() {
  const { t } = useTexts();
  const { online } = useOnline();
  return <PageLoading waitsFor={online ? undefined : t("outside.needs-connection")} />;
}

/** The session could not be read, since the browser went offline: the offline bar, until the browser is online and the session is read again. */
function SessionWaits({ failure }: { readonly failure: Failure }) {
  const { read } = useSession();
  const { t } = useTexts();
  const { online, recheck } = useOnline();
  // Each such failure is read again once: at once when the browser came back meanwhile, or else when it does.
  useEffect(() => {
    if (navigator.onLine) {
      void read();
    } else {
      recheck();
    }
  }, [online, failure, read, recheck]);
  return online ? (
    <PageLoading />
  ) : (
    <OutsidePage>
      <OfflineBar text={t("outside.offline")} />
    </OutsidePage>
  );
}

/**
 * The person and the company of the routes, and the address where they last
 * changed, until the app moves from it: from there the frame lands on
 * Startsida when the address names a record.
 */
interface Moved {
  readonly key: string | undefined;
  readonly at: string | undefined;
}

/** Whether the person keeps the sidebar open or collapsed to its icons, and whose choice that is. */
interface SidebarChoice {
  readonly user: string;
  readonly expanded: boolean;
}

/** The routes; a test may give the frame its own menu, pages and place (FrameProps). */
export function AppRoutes({ frame = {} }: { readonly frame?: FrameProps }) {
  const { state, read } = useSession();
  const { t } = useTexts();
  const textsReady = useTextsReady();
  const { pathname } = useLocation();
  const [moved, setMoved] = useState<Moved>({ key: undefined, at: undefined });
  // The frame goes with its company, but the person's choice of the sidebar stays: a switch reloads data, not the app.
  const [sidebar, setSidebar] = useState<SidebarChoice | undefined>(undefined);
  const [retrying, setRetrying] = useState(false);
  // A busy button takes no click, so the session is read once at a time.
  const retry = () => {
    setRetrying(true);
    void read().finally(() => {
      setRetrying(false);
    });
  };
  if (state.status === "loading") {
    return <PageLoading />;
  }
  // While the catalogue of a person who has just signed in loads, no text of a page shows (texts.tsx).
  if (!textsReady) {
    return <FileLoading />;
  }
  switch (state.status) {
    case "failed":
      return state.failure.kind === "offline" ? (
        <SessionWaits failure={state.failure} />
      ) : (
        <OutsidePage>
          <ServerFailed text={t("app.session-failed")} errorId={errorIdOf(state.failure)} busy={retrying} onRetry={retry} />
        </OutsidePage>
      );
    case "signed-out":
      return (
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<GoTo to="/login" replace />} />
        </Routes>
      );
    case "signed-in": {
      const { session } = state;
      const { company } = session;
      const key = keyOf(session);
      const { id: user } = session.user;
      const expanded = sidebar?.user === user ? sidebar.expanded : true;
      // React renders again at once with the new state, before the routes render.
      if (moved.key !== key) {
        setMoved({ key, at: moved.key === undefined ? undefined : pathname });
      } else if (moved.at !== undefined && moved.at !== pathname) {
        setMoved({ key, at: undefined });
      }
      return (
        <Routes key={key}>
          <Route
            path="/companies"
            element={
              <Suspense key="companies" fallback={<FileLoading />}>
                <CompaniesPage session={session} />
              </Suspense>
            }
          />
          {company === undefined ? (
            <Route path="*" element={<GoTo to="/companies" replace />} />
          ) : (
            <Route
              path="*"
              element={
                <Suspense key="frame" fallback={<FileLoading />}>
                  <Frame
                    session={{ ...session, company }}
                    moved={moved.at === pathname}
                    sidebar={{
                      open: expanded,
                      onOpenChange: (open) => {
                        setSidebar({ user, expanded: open });
                      },
                    }}
                    menu={frame.menu}
                    pages={frame.pages}
                    place={frame.place}
                  />
                </Suspense>
              }
            />
          )}
        </Routes>
      );
    }
  }
}
