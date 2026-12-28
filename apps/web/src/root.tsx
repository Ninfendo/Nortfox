// SPDX-License-Identifier: AGPL-3.0-only

// The web app's root: packages/ui's provider, the look on the page, which is
// the person's in the frame and the default one everywhere else, in the
// browser's own mode (person-look.tsx; D8, D55), the client, the session,
// the person's changes of the appearance and their saves
// (appearance-changes.tsx), the screens' texts in the session's language (texts.tsx), the guard of
// code-split files, the tab's choices of a company and the person's logout
// and change of the language, above the routes that the router keys by the
// person and the company (choose.tsx, person-actions.tsx), and the routes.
// Around the routes stands the reader of the nonce that the BankID app comes
// back with, which takes it out of the address before they see it
// (bankid/nonce-return.tsx).
// The guard is inside the texts, so its look is in the person's language,
// and it hears a failed file while a catalogue loads. The warning before the
// idle sign-out stands beside it, so it holds on every page (idle.tsx). main.tsx puts the root
// in the browser's router; a test, in a memory router with a made-up client.

import type { Operations } from "@nortfox/client";
import { UiProvider } from "@nortfox/ui";
import { ClientContext, client as pageClient } from "./api/client.ts";
import { AppearanceChangesProvider } from "./app/appearance-changes.tsx";
import { ChunkGuard } from "./app/chunk-reload.tsx";
import { IdleWarning } from "./app/idle.tsx";
import { AppRoutes } from "./app/router.tsx";
import type { FrameProps } from "./frame/frame.tsx";
import { PersonActionsProvider } from "./app/person-actions.tsx";
import { PersonLookProvider } from "./app/person-look.tsx";
import { SessionProvider } from "./app/session.tsx";
import { TextsProvider } from "./app/texts.tsx";
import { NonceReturn } from "./bankid/nonce-return.tsx";
import { ChoicesProvider } from "./companies/choose.tsx";

export function Root({ client = pageClient, frame = {} }: { readonly client?: Operations; readonly frame?: FrameProps }) {
  return (
    <UiProvider>
      <PersonLookProvider>
        <ClientContext value={client}>
          <SessionProvider>
            <AppearanceChangesProvider>
              <TextsProvider>
                <IdleWarning />
                <ChunkGuard>
                  <ChoicesProvider>
                    <PersonActionsProvider>
                      <NonceReturn>
                        <AppRoutes frame={frame} />
                      </NonceReturn>
                    </PersonActionsProvider>
                  </ChoicesProvider>
                </ChunkGuard>
              </TextsProvider>
            </AppearanceChangesProvider>
          </SessionProvider>
        </ClientContext>
      </PersonLookProvider>
    </UiProvider>
  );
}
