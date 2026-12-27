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
// only (app-shell.md: a switch reloads data, not the app). So does the side
// panel "Utseende", which stays open over a switch; it closes when the
// person changes, when the app leaves the frame, and on "Mitt utseende",
// which has the same controls. An address that
// the session's routes lack goes to the session's start, through go.tsx,
// which takes a path of the app only.
// Hantera NortFox ID, the pages of /me, stands before the signed-in
// catch-all, with a company and with none, in a file of its own
// (me/routes.tsx; slice 2g). It is outside the frame, and nothing of its
// address is kept for a person who is signed out.
// The pages that slice 2c's links open stand before each state's catch-all,
// signed out and signed in, so each keeps its address and its query, which
// hold the request's id or the link's token (plan 2.17, part 6): the
// consent page, /oauth/authorize, the invitation page,
// /invitations/<token>, the reset page, /password-reset/<token>, the reset
// request, /login/forgot, and the recovery screen, /login/recovery. Each is
// a code-split file of its own. Slice 2f adds its own routes before the
// catch-alls too. The last four are about one
// person, whoever is signed in, and hold what a change of the session must
// not drop: a form half filled in, the second step of a recovery, or an
// acceptance that runs or has failed. So they stay as they are when the
// session changes: their address keys the routes, signed out and signed in.
// The consent page asks for one person's answer, so it mounts anew with the
// person. It stays as it is when the session's company changes, such as by a
// choice in another tab: the person picks the answer's company on the page.
// It reads a request that came with no company again by itself then. The
// pages of /me are one person's too: a row half filled in, an open dialog
// and a secret shown once stay, over the new company's cache, also when the
// session cannot be read at first after that choice.
// A page outside the app may send the person on, with a notice for the next page (landing.ts): the router keeps it in
// memory, takes the person there as soon as the session's routes hold that
// page, and drops it once the person leaves the page that gave it or the
// page that shows it. A landing given before a read of the session waits
// until the session has changed (landing.ts). When that read finds that the
// session has ended, the login page shows the picker's notice in its place,
// so the page that gave it never waits on. The router keeps in memory
// too the address whose OIDC refusal the consent page has shown, so it
// shows once in a page load, and a new NortFox ID's secret while the
// invitation page's address shows it, with whether that page's own sign-in
// made a session, which "Logga in" then logs out: both go once the person
// leaves that address. The secret goes also when the person left the page
// for another site or by a new address, and the browser then shows the page
// again as it was, from its back-forward cache: the page reads its used
// link then, as after a reload. The picker's notice that a person has joined a
// company goes when another person's session comes. A session that cannot
// be read shows the server-failed look, after another tab's news, or in
// the page's own read after its change, a reset with a session live or an
// acceptance. A page of the four that stay does so then too: hidden under
// the look, with the session that was read last, until the session has been
// read (kept-page.tsx; issue #231). So does a page of /me, but another
// person's session then gets one of its own. The look stands at one place,
// whatever address the person goes to under it, so its button keeps the
// focus. The texts of a person who has just signed in may have to come: one
// of the four stays meanwhile, in the language that it had, and then follows
// the session's.
// React Router writes a pathname whose escapes do not decode to the
// console, whole, in production too, and an address may hold a token. So
// the routes read such a pathname with its percent signs escaped
// (ReadableRoutes): it decodes to what the address holds, and the server
// refuses the token.
// While the session is read, while the texts of a person who has just
// signed in come, and while a page's file comes, the page shows nothing for
// 300 ms and then a skeleton (loading.tsx; rules.md, section 5), or "Kräver
// anslutning" while the browser is offline and the texts or the page's file
// have not come. So it does after a move inside the app too, which leaves
// the old page at once: each page in a file of its own has a Suspense of
// its own, by its key, since React would keep one that two pages had on the
// old page until the file came, and the click would seem to do nothing.
// When the session cannot be read, the server-failed look shows, and its
// "Försök igen" is busy while the session is read again: one read at a time
// (plan 2.9). When the browser's going offline kept it from being read, the
// offline bar shows instead, and the session is read again once the browser
// is online (rules.md, section 5).

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Route, createRoutesFromElements, matchPath, useLocation, useRoutes } from "react-router";
import { errorIdOf, type Failure } from "../api/call.ts";
import { APPEARANCE_PATH } from "../appearance/path.ts";
import { LoginPage } from "../login/login-page.tsx";
import type { FrameProps } from "../frame/frame.tsx";
import type { NewSecret } from "../invitations/invitation-page.tsx";
import { lazyPage } from "./chunk-reload.tsx";
import { ServerFailed } from "./failure.tsx";
import { GoTo } from "./go.tsx";
import { KeptPage } from "./kept-page.tsx";
import type { Landing } from "./landing.ts";
import { PageLoading } from "./loading.tsx";
import { OfflineBar } from "./offline-bar.tsx";
import { useOnline } from "./online.ts";
import { OutsidePage } from "./outside.tsx";
import { keyOf, useSession, type SessionState } from "./session.tsx";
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
/** Hantera NortFox ID, the pages of /me, with their words. */
const MeRoutes = lazyPage(() => import("../me/routes.tsx"));

/** The pages that slice 2c's links open, each in a file of its own too. */
const ConsentPage = lazyPage(() => import("../oauth/consent-page.tsx"));
const InvitationPage = lazyPage(() => import("../invitations/invitation-page.tsx"));
const ResetPage = lazyPage(() => import("../password-reset/reset-page.tsx"));
const ForgotPage = lazyPage(() => import("../login/forgot-page.tsx"));
const RecoveryPage = lazyPage(() => import("../login/recovery-page.tsx"));

/** A page whose file, or whose person's texts, have not come: while the browser is offline they come once the browser is online again (chunk-reload.tsx). The words are in the language that the page showed last. */
function FileLoading() {
  const { t } = useTexts();
  const { online } = useOnline();
  return <PageLoading waitsFor={online ? undefined : t("outside.needs-connection")} />;
}

/** The session could not be read, since the browser went offline: the offline bar, until the browser is online and the session is read again. The routes tell whether it is, so they render with each change, and the hidden page moves the focus to the bar that comes back (kept-page.tsx). */
function SessionWaits({ failure, online, recheck }: { readonly failure: Failure } & ReturnType<typeof useOnline>) {
  const { read } = useSession();
  const { t } = useTexts();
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
      <OfflineBar text={t("app.session-offline")} />
    </OutsidePage>
  );
}

/** A page in a file of its own: its place loads until the file has come. Its key keeps the old page from staying on the screen meanwhile. */
function InFile({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  return (
    <Suspense key={name} fallback={<FileLoading />}>
      {children}
    </Suspense>
  );
}

/** The pages that a change of the session leaves as they are. */
const STAYS = ["/invitations/:token", "/password-reset/:token", "/login/forgot", "/login/recovery"] as const;

/** The session as the app read it: its person and company, or that nobody is signed in. */
type Known = Extract<SessionState, { readonly status: "signed-out" | "signed-in" }>;

/** The pages of Hantera NortFox ID. */
const ME = "/me/*";

/** The consent page and the pages of /me, which are the person's, whatever company the session has: a change of the person alone mounts them anew. */
const OF_THE_PERSON = ["/oauth/authorize", ME] as const;

/** The addresses that close the side panel "Utseende": every page outside the frame, and the page with the panel's controls. */
const NO_PANEL = ["/companies", ...OF_THE_PERSON, ...STAYS, APPEARANCE_PATH] as const;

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

/** A landing that a page gave: where it was given, whether the person has come to its page, and the session it waits to see change, if any. */
interface Given extends Landing {
  readonly at: string;
  readonly landed: boolean;
  readonly from: SessionState | undefined;
}

/** Whether every escape of the pathname decodes: %FF, which is no UTF-8, and a lone % do not. */
function decodes(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

/**
 * What React Router's Routes do, with no token in the console: they would
 * write a pathname that does not decode there, whole. Such a pathname goes
 * to them with each % escaped, so it decodes to the pathname as the address
 * holds it. Any other address they read themselves.
 */
function ReadableRoutes({ children }: { readonly children: ReactNode }) {
  const address = useLocation();
  const { pathname } = address;
  return useRoutes(createRoutesFromElements(children), decodes(pathname) ? undefined : { ...address, pathname: pathname.replace(/%/gu, "%25") });
}

/** The routes; a test may give the frame its own menu, pages and place (FrameProps). */
export function AppRoutes({ frame = {} }: { readonly frame?: FrameProps }) {
  const { state, read } = useSession();
  const { t } = useTexts();
  const textsReady = useTextsReady();
  const { online, recheck } = useOnline();
  const { pathname, search } = useLocation();
  const [moved, setMoved] = useState<Moved>({ key: undefined, at: undefined });
  // The frame goes with its company, but the person's choice of the sidebar stays: a switch reloads data, not the app.
  const [sidebar, setSidebar] = useState<SidebarChoice | undefined>(undefined);
  // Whose side panel "Utseende" is open: it outlives the frame of a company too, but not the frame itself.
  const [panelOf, setPanelOf] = useState<string | undefined>(undefined);
  const [retrying, setRetrying] = useState(false);
  // The consent page's address whose OIDC refusal its form has shown, in memory only.
  const [refusedAt, setRefusedAt] = useState<string | undefined>(undefined);
  const refusalShown = useCallback(() => {
    setRefusedAt(search);
  }, [search]);
  // The next page that a page outside the app gave, with its notice, in memory only.
  const [given, setGiven] = useState<Given | undefined>(undefined);
  // A new NortFox ID's secret and the address of the invitation page that shows it, in memory only.
  const [secret, setSecret] = useState<{ readonly at: string; readonly made: NewSecret } | undefined>(undefined);
  const keepSecret = useCallback(
    (made: NewSecret) => {
      setSecret({ at: pathname, made });
    },
    [pathname],
  );
  // The person left the page and somebody goes back to it: the browser may give it back as it was, and the secret has been shown once.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setSecret(undefined);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  // The session as last shown, which a landing given after a sign-in waits to see change.
  const shownState = useRef(state);
  useEffect(() => {
    shownState.current = state;
  }, [state]);
  const land = useCallback(
    (landing: Landing) => {
      setGiven({ ...landing, at: pathname, landed: false, from: landing.afterRead === true ? shownState.current : undefined });
    },
    [pathname],
  );
  // The login page is the signed-out routes', the picker the signed-in ones'.
  const holds = (path: Landing["path"]) => (state.status === "signed-out" ? path === "/login" : state.status === "signed-in" && path === "/companies");
  // React renders again at once with the new state, before the routes render.
  if (secret !== undefined && pathname !== secret.at) {
    setSecret(undefined);
  }
  const inFrame = state.status === "signed-in" && state.session.company !== undefined && NO_PANEL.every((path) => matchPath(path, pathname) === null);
  if (panelOf !== undefined && !(inFrame && state.session.user.id === panelOf)) {
    setPanelOf(undefined);
  }
  const secretHere = secret?.at === pathname ? secret.made : undefined;
  if (given !== undefined) {
    if (given.landed ? pathname !== given.path : pathname !== given.at && pathname !== given.path) {
      setGiven(undefined);
    } else if (given.notice !== undefined && given.person !== undefined && given.from !== state && state.status === "signed-in" && state.session.user.id !== given.person) {
      // Another person has signed in since: the notice says "Du", and is not for that one, whose picker still shows.
      setGiven({ ...given, notice: undefined });
    } else if (!given.landed && pathname === given.path && holds(given.path)) {
      setGiven({ ...given, landed: true });
    } else if (!given.landed && given.path === "/companies" && given.from !== state && state.status === "signed-out") {
      // The session ended before the picker could show: the login page takes the notice, and its sign-in leads to the app.
      setGiven({ ...given, path: "/login" });
    }
  }
  // A landing that waits for a read of the session moves once the session has changed, so no other person's page shows meanwhile.
  const pending = given !== undefined && !given.landed && given.from !== state && pathname !== given.path && holds(given.path) ? given.path : undefined;
  const noticeOn = (path: Landing["path"]) => (given?.path === path && pathname === path ? given.notice : undefined);
  // The same key signed out and signed in, so React keeps the page.
  const stays = STAYS.some((path) => matchPath(path, pathname) !== null) ? pathname : undefined;
  // Such a page that shows stays also while the texts of a person who has just signed in come: it keeps the language that it
  // has until then. So it does, hidden, while the session cannot be read, with the session that was read last. And so do the
  // pages of /me, by their person: another one's never show in the language of the person before.
  const [shownThere, setShownThere] = useState<string | undefined>(undefined);
  const [last, setLast] = useState<Known | undefined>(undefined);
  if (state.status === "loading") {
    return <PageLoading />;
  }
  const known = state.status === "failed" ? undefined : state;
  const whose = known ?? last;
  const there = stays ?? (whose?.status === "signed-in" && matchPath(ME, pathname) !== null ? `${ME} ${whose.session.user.id}` : undefined);
  const showsThere = there !== undefined && (shownThere === there || (known !== undefined && textsReady)) ? there : undefined;
  // React renders again at once with the new state, before the routes render.
  if (shownThere !== showsThere) {
    setShownThere(showsThere);
  }
  if (known !== undefined && last !== known) {
    setLast(known);
  }
  const shown = known ?? (showsThere === undefined ? undefined : last);
  // A busy button takes no click, so the session is read once at a time.
  const retry = () => {
    setRetrying(true);
    void read().finally(() => {
      setRetrying(false);
    });
  };
  // While the catalogue of a person who has just signed in loads, no text of a page shows (texts.tsx), but of one that stays and shows already.
  if (!textsReady && showsThere === undefined) {
    return <FileLoading />;
  }
  const over =
    state.status !== "failed" ? undefined : state.failure.kind === "offline" ? (
      <SessionWaits failure={state.failure} online={online} recheck={recheck} />
    ) : (
      <OutsidePage>
        <ServerFailed text={t("app.session-failed")} errorId={errorIdOf(state.failure)} busy={retrying} onRetry={retry} />
      </OutsidePage>
    );
  // The pages of STAYS, the same signed out and signed in.
  const signedIn = shown?.status === "signed-in" ? shown.session : undefined;
  const staying = (
    <>
      <Route
        path="/invitations/:token"
        element={
          <InFile name="invitation">
            <InvitationPage session={signedIn} onLand={land} secret={secretHere} onSecret={keepSecret} />
          </InFile>
        }
      />
      <Route
        path="/password-reset/:token"
        element={
          <InFile name="reset">
            <ResetPage session={signedIn} onLand={land} />
          </InFile>
        }
      />
      <Route
        path="/login/forgot"
        element={
          <InFile name="forgot">
            <ForgotPage />
          </InFile>
        }
      />
      <Route
        path="/login/recovery"
        element={
          <InFile name="recovery">
            <RecoveryPage onLand={land} />
          </InFile>
        }
      />
    </>
  );
  let routes: ReactNode;
  switch (shown?.status) {
    case undefined:
      break;
    case "signed-out":
      if (pending !== undefined) {
        return <GoTo to={pending} replace />;
      }
      routes = (
        <ReadableRoutes key={stays}>
          <Route path="/login" element={<LoginPage notice={noticeOn("/login")} />} />
          <Route
            path="/oauth/authorize"
            element={
              <InFile name="consent">
                <ConsentPage refusalShown={refusedAt === search} onRefusalShown={refusalShown} />
              </InFile>
            }
          />
          {staying}
          <Route path="*" element={<GoTo to="/login" replace />} />
        </ReadableRoutes>
      );
      break;
    case "signed-in": {
      const { session } = shown;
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
      if (pending !== undefined) {
        return <GoTo to={pending} replace />;
      }
      routes = (
        <ReadableRoutes key={stays ?? (OF_THE_PERSON.some((path) => matchPath(path, pathname) !== null) ? user : key)}>
          <Route
            path="/companies"
            element={
              <InFile name="companies">
                <CompaniesPage session={session} notice={noticeOn("/companies")} />
              </InFile>
            }
          />
          <Route
            path="/oauth/authorize"
            element={
              <InFile name="consent">
                <ConsentPage session={session} />
              </InFile>
            }
          />
          {staying}
          <Route
            path={ME}
            element={
              <InFile name="me">
                <MeRoutes session={session} />
              </InFile>
            }
          />
          {company === undefined ? (
            <Route path="*" element={<GoTo to="/companies" replace />} />
          ) : (
            <Route
              path="*"
              element={
                <InFile name="frame">
                  <Frame
                    session={{ ...session, company }}
                    moved={moved.at === pathname}
                    sidebar={{
                      open: expanded,
                      onOpenChange: (open) => {
                        setSidebar({ user, expanded: open });
                      },
                    }}
                    panel={{
                      open: panelOf === user,
                      onOpenChange: (open) => {
                        setPanelOf(open ? user : undefined);
                      },
                    }}
                    menu={frame.menu}
                    pages={frame.pages}
                    place={frame.place}
                  />
                </InFile>
              }
            />
          )}
        </ReadableRoutes>
      );
    }
  }
  return (
    <>
      {over}
      {there === undefined || routes === undefined ? (
        routes
      ) : (
        <KeptPage over={over}>{routes}</KeptPage>
      )}
    </>
  );
}
