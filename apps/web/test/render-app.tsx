// SPDX-License-Identifier: AGPL-3.0-only

// Renders the whole web app at an address, with a made-up client, in a
// memory router in place of the browser's: the app's routes are the same.
// The test reads where the app went with location().

import type { Operations } from "@nortfox/client";
import { MemoryRouter, useLocation } from "react-router";
import type { FrameProps } from "../src/frame/frame.tsx";
import { render } from "vitest-browser-react";
import { Root } from "../src/root.tsx";

let here = "";

function Where() {
  const location = useLocation();
  here = `${location.pathname}${location.search}`;
  return null;
}

/** Shows the app at `path` with the client, and the frame's menu, pages and place a test gives; location() gives the app's address now. */
export async function renderApp(client: Operations, path = "/", frame: FrameProps = {}) {
  here = path;
  const shown = await render(
    <MemoryRouter initialEntries={[path]}>
      <Root client={client} frame={frame} />
      <Where />
    </MemoryRouter>,
  );
  return { shown, location: () => here };
}
