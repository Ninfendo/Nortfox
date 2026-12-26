// SPDX-License-Identifier: AGPL-3.0-only

// A probe in the session's tree for the tests of the cache (D19): it puts a
// value in the cache that the session gives, and keeps each cache it saw,
// so a test can check that the end of a session dropped the old one.

import type { Operations } from "@nortfox/client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { render } from "vitest-browser-react";
import { ClientContext } from "../src/api/client.ts";
import { AppearanceChangesProvider } from "../src/app/appearance-changes.tsx";
import { SessionProvider, useSession } from "../src/app/session.tsx";
import { TextsProvider } from "../src/app/texts.tsx";
import { PersonActionsProvider } from "../src/app/person-actions.tsx";
import { PersonLookProvider } from "../src/app/person-look.tsx";
import { ChoicesProvider } from "../src/companies/choose.tsx";

/** Each cache the probe saw, the first first. */
export const seenCaches: QueryClient[] = [];

function Probe() {
  const cache = useQueryClient();
  const { state } = useSession();
  if (!seenCaches.includes(cache)) {
    seenCaches.push(cache);
  }
  if (state.status === "signed-in") {
    cache.setQueryData(["made-up", state.session.user.id], { company: state.session.company?.name });
  }
  return <output data-status={state.status} />;
}

/** The session's tree with the probe and the children, with a made-up client. */
export async function renderSession(client: Operations, children?: ReactNode) {
  seenCaches.length = 0;
  return render(
    <PersonLookProvider>
      <ClientContext value={client}>
        <SessionProvider>
          <AppearanceChangesProvider>
            <TextsProvider>
              <Probe />
              <ChoicesProvider>
                <PersonActionsProvider>{children}</PersonActionsProvider>
              </ChoicesProvider>
            </TextsProvider>
          </AppearanceChangesProvider>
        </SessionProvider>
      </ClientContext>
    </PersonLookProvider>,
  );
}

/** The session's status, as the probe shows it. */
export function shownStatus(): string | null | undefined {
  return document.querySelector("output[data-status]")?.getAttribute("data-status");
}
