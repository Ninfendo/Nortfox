// SPDX-License-Identifier: AGPL-3.0-only

// Shows a part of a screen in the texts of a made-up person whose language
// is the one given, as the app shows them: through the session and its
// TextsProvider (src/app/texts.tsx), once that language's catalogue has come.
// The English one, which the app loads when it needs it, loads with this file
// here: on a busy computer it takes longer than a test waits for a text.

import type { Language } from "@nortfox/i18n";
import "@nortfox/i18n/en";
import type { ReactNode } from "react";
import { render } from "vitest-browser-react";
import { ClientContext } from "../src/api/client.ts";
import { SessionProvider, useSession } from "../src/app/session.tsx";
import { TextsProvider, useTextsReady } from "../src/app/texts.tsx";
import { SESSION, fakeClient } from "./fake-client.ts";

/** The children, once the session is a person's whose language is `language`, and its texts have come. */
function WhenReady({ children }: { readonly children: ReactNode }) {
  const { state } = useSession();
  const ready = useTextsReady();
  return state.status === "signed-in" && ready ? children : null;
}

/** Renders `children` in the texts of a made-up person whose language is `language`. */
export async function renderInLanguage(language: Language, children: ReactNode) {
  const session = { ...SESSION, user: { ...SESSION.user, language } };
  return render(
    <ClientContext value={fakeClient({ getSession: () => Promise.resolve(session) })}>
      <SessionProvider>
        <TextsProvider>
          <WhenReady>{children}</WhenReady>
        </TextsProvider>
      </SessionProvider>
    </ClientContext>,
  );
}
