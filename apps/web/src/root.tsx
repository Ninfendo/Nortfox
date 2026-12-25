// SPDX-License-Identifier: AGPL-3.0-only

// The web app's root: packages/ui's provider, the default look at start
// with the mode system, so the login page and the company picker follow the
// browser's dark setting (D8, D55), the client, the session, the person's
// changes of the appearance and their saves (appearance-changes.tsx), the
// screens' texts in the session's language (texts.tsx), the guard of
// code-split files, the tab's choices of a company and the person's logout
// and change of the language, above the routes that the router keys by the
// person and the company (choose.tsx, person-actions.tsx), and the routes.
// The guard is inside the texts, so its look is in the person's language,
// and it hears a failed file while a catalogue loads. The warning before the
// idle sign-out stands beside it, so it holds on every page (idle.tsx). main.tsx puts the root
// in the browser's router; a test, in a memory router with a made-up client.

import type { Operations } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { UiProvider } from "@nortfox/ui";
import { useEffect } from "react";
import { ClientContext, client as pageClient } from "./api/client.ts";
import { AppearanceChangesProvider } from "./app/appearance-changes.tsx";
import { ChunkGuard } from "./app/chunk-reload.tsx";
import { IdleWarning } from "./app/idle.tsx";
import { showAppearance } from "./app/look.ts";
import { AppRoutes } from "./app/router.tsx";
import type { FrameProps } from "./frame/frame.tsx";
import { PersonActionsProvider } from "./app/person-actions.tsx";
import { SessionProvider } from "./app/session.tsx";
import { TextsProvider } from "./app/texts.tsx";
import { ChoicesProvider } from "./companies/choose.tsx";

export function Root({ client = pageClient, frame = {} }: { readonly client?: Operations; readonly frame?: FrameProps }) {
  useEffect(() => showAppearance({ ...DEFAULT_APPEARANCE, mode: "system" }).stop, []);
  return (
    <UiProvider>
      <ClientContext value={client}>
        <SessionProvider>
          <AppearanceChangesProvider>
            <TextsProvider>
              <IdleWarning />
              <ChunkGuard>
                <ChoicesProvider>
                  <PersonActionsProvider>
                    <AppRoutes frame={frame} />
                  </PersonActionsProvider>
                </ChoicesProvider>
              </ChunkGuard>
            </TextsProvider>
          </AppearanceChangesProvider>
        </SessionProvider>
      </ClientContext>
    </UiProvider>
  );
}
