// SPDX-License-Identifier: AGPL-3.0-only

// The web app's root: packages/ui's provider, the default look at start
// (D8: the login page is in the default look), the client, the guard of
// code-split files, the session, the tab's choices of a company, above
// the routes that the router keys by the person and the company
// (choose.tsx), and the routes. main.tsx puts it in the
// browser's router; a test, in a memory router with a made-up client.

import type { Operations } from "@nortfox/client";
import { DEFAULT_APPEARANCE } from "@nortfox/engine";
import { UiProvider } from "@nortfox/ui";
import { useEffect } from "react";
import { ClientContext, client as pageClient } from "./api/client.ts";
import { ChunkGuard } from "./app/chunk-reload.tsx";
import { showAppearance } from "./app/look.ts";
import { AppRoutes } from "./app/router.tsx";
import type { FrameProps } from "./frame/frame.tsx";
import { SessionProvider } from "./app/session.tsx";
import { ChoicesProvider } from "./companies/choose.tsx";

export function Root({ client = pageClient, frame = {} }: { readonly client?: Operations; readonly frame?: FrameProps }) {
  useEffect(() => showAppearance(DEFAULT_APPEARANCE).stop, []);
  return (
    <UiProvider>
      <ClientContext value={client}>
        <ChunkGuard>
          <SessionProvider>
            <ChoicesProvider>
              <AppRoutes frame={frame} />
            </ChoicesProvider>
          </SessionProvider>
        </ChunkGuard>
      </ClientContext>
    </UiProvider>
  );
}
