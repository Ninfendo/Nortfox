// SPDX-License-Identifier: AGPL-3.0-only

// Renders the whole web app at an address, with a made-up client, in a
// memory router in place of the browser's: the app's routes are the same.
// The test reads where the app went with location(): the address of what
// the screen shows, so a move that React holds while a page's file loads
// counts once it shows. renderAppInHistory renders it in the browser's own
// router instead, on the real window.history, for a test that reads
// history.state (nowhere.ts): a memory router writes none, so a token
// passed as router state would pass unseen there (plan 2.17). It puts the
// test page's own address and state back when the test ends. Slices 2f and
// 2g use it too. Each stands for a page that the browser has loaded, which
// knows no press of a page that the same test showed before
// (src/shared/second-click.ts).

import type { Operations } from "@nortfox/client";
import { useLayoutEffect } from "react";
import { BrowserRouter, MemoryRouter, useLocation } from "react-router";
import { onTestFinished } from "vitest";
import type { FrameProps } from "../src/frame/frame.tsx";
import { render } from "vitest-browser-react";
import { Root } from "../src/root.tsx";
import { forgetSecondClick } from "../src/shared/second-click.ts";

let here = "";

function Where() {
  const { pathname, search } = useLocation();
  // A render of a move in a transition may not show yet: the address counts once React has put it on the screen.
  useLayoutEffect(() => {
    here = `${pathname}${search}`;
  }, [pathname, search]);
  return null;
}

/** Shows the app at `path` with the client, and the frame's menu, pages and place a test gives; location() gives the app's address now. */
export async function renderApp(client: Operations, path = "/", frame: FrameProps = {}) {
  here = path;
  forgetSecondClick();
  const shown = await render(
    <MemoryRouter initialEntries={[path]}>
      <Root client={client} frame={frame} />
      <Where />
    </MemoryRouter>,
  );
  return { shown, location: () => here };
}

/**
 * Shows the app at `address` with the client, in the browser's own router on
 * the real window.history, so history.state holds what the app puts there;
 * location() gives the app's address now. The test page's own address and
 * state come back when the test ends.
 */
export async function renderAppInHistory(client: Operations, address: string, frame: FrameProps = {}) {
  const before = { address: `${location.pathname}${location.search}${location.hash}`, state: history.state as unknown };
  onTestFinished(() => {
    history.replaceState(before.state, "", before.address);
  });
  history.replaceState(null, "", address);
  here = address;
  forgetSecondClick();
  const shown = await render(
    <BrowserRouter>
      <Root client={client} frame={frame} />
      <Where />
    </BrowserRouter>,
  );
  return { shown, location: () => here };
}
