// SPDX-License-Identifier: AGPL-3.0-only

// The app's routes, from the session (plan 2.1): signed out, the login page;
// signed in with no company, the company picker's page; with a company,
// Startsida. The company is not in the address: the session holds it, as in
// the established system. An address that the session's routes lack goes to
// the session's start, through go.tsx, which takes a path of the app only.
// While the session is read, nothing shows. When it cannot be read, the
// server-failed look shows, and its "Försök igen" is busy while the session
// is read again: one read at a time (plan 2.9).

import { useState } from "react";
import { Route, Routes } from "react-router";
import { errorIdOf } from "../api/call.ts";
import { CompaniesPage } from "../companies/companies-page.tsx";
import { LoginPage } from "../login/login-page.tsx";
import { StartPage } from "../start/start-page.tsx";
import { texts } from "../texts.ts";
import { ServerFailed } from "./failure.tsx";
import { GoTo } from "./go.tsx";
import { OutsidePage } from "./outside.tsx";
import { useSession } from "./session.tsx";

export function AppRoutes() {
  const { state, read } = useSession();
  const [retrying, setRetrying] = useState(false);
  // A busy button takes no click, so the session is read once at a time.
  const retry = () => {
    setRetrying(true);
    void read().finally(() => {
      setRetrying(false);
    });
  };
  switch (state.status) {
    case "loading":
      return null;
    case "failed":
      return (
        <OutsidePage>
          <ServerFailed text={texts.t("app.session-failed")} errorId={errorIdOf(state.failure)} busy={retrying} onRetry={retry} />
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
      const start = session.company === undefined ? "/companies" : "/";
      return (
        <Routes>
          <Route path="/companies" element={<CompaniesPage session={session} />} />
          {session.company !== undefined && <Route path="/" element={<StartPage />} />}
          <Route path="*" element={<GoTo to={start} replace />} />
        </Routes>
      );
    }
  }
}
