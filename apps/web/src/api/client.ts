// SPDX-License-Identifier: AGPL-3.0-only

// The one client of the web app (plan 2.1): the generated client, on the
// page's own origin, so a call carries the session cookie by itself. It is
// the only module that makes one (eslint.config.js). The screens take it
// from ClientContext, which a test fills with a made-up client.

import { createClient, type Operations } from "@nortfox/client";
import { createContext, useContext } from "react";

/** The page's client: its calls go to the page's own origin. */
export const client: Operations = createClient({ baseUrl: "" });

export const ClientContext = createContext<Operations>(client);

/** The client of the screens. */
export function useClient(): Operations {
  return useContext(ClientContext);
}
