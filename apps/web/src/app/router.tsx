// SPDX-License-Identifier: AGPL-3.0-only

// The app's routes, from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page; with a company,
// Startsida. The company is not in the address: the session holds it, as in
// the established system. An address that the session's routes lack goes to
// the session's start. While the session is read, nothing shows.

import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router";
import { errorIdOf } from "../api/call.ts";
import { CompaniesPage } from "../companies/companies-page.tsx";
import { LoginPage } from "../login/login-page.tsx";
import { StartPage } from "../start/start-page.tsx";
import { texts } from "../texts.ts";
import { chunksLoaded } from "./chunk-reload.tsx";
import { ServerFailed } from "./failure.tsx";
import { OutsidePage } from "./outside.tsx";
import { useSession } from "./session.tsx";

export function AppRoutes() {
  const { state, read } = useSession();
  const settled = state.status !== "loading";
  useEffect(() => {
    // The page has loaded and shows a page: the next failed chunk may reload again (D46).
    if (settled) {
      chunksLoaded();
    }
  }, [settled]);
  switch (state.status) {
    case "loading":
      return null;
    case "failed":
      return (
        <OutsidePage>
          <ServerFailed text={texts.t("app.session-failed")} errorId={errorIdOf(state.failure)} onRetry={() => void read()} />
        </OutsidePage>
      );
    case "signed-out":
      return (
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      );
    case "signed-in": {
      const { session } = state;
      const start = session.company === undefined ? "/companies" : "/";
      return (
        <Routes>
          <Route path="/companies" element={<CompaniesPage session={session} />} />
          {session.company !== undefined && <Route path="/" element={<StartPage />} />}
          <Route path="*" element={<Navigate to={start} replace />} />
        </Routes>
      );
    }
  }
}
