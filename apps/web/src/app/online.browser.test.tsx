// SPDX-License-Identifier: AGPL-3.0-only

// Whether the browser is online, as a part of the page reads it
// (docs/design/rules.md, section 5): a part that mounts while the browser
// goes offline or online shows what holds once it listens, so it misses no
// change that came after its first render.

import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { goOffline, goOnline } from "../../test/online.ts";
import { useOnline } from "./online.ts";

/** Shows whether the browser is online. */
function Shown() {
  const { online } = useOnline();
  return <p data-online={online} />;
}

/** Runs `change` once the parts beside it have rendered, and before any of them listens for the browser's events. */
function Meanwhile({ change }: { readonly change: () => void }) {
  useLayoutEffect(() => {
    change();
  }, [change]);
  return null;
}

/** What the part shows now. */
const shown = () => document.querySelector("[data-online]")?.getAttribute("data-online");

afterEach(() => {
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("online"));
});

describe("whether the browser is online", () => {
  it("follows the browser's events", async () => {
    await render(<Shown />);
    await expect.poll(shown).toBe("true");
    goOffline();
    await expect.poll(shown).toBe("false");
    goOnline();
    await expect.poll(shown).toBe("true");
  });

  it.each([
    ["offline", goOnline, goOffline, "false"],
    ["online", goOffline, goOnline, "true"],
  ] as const)("holds the change to %s that comes between a part's first render and its listening", async (_change, before, change, after) => {
    before();
    await render(
      <>
        <Shown />
        <Meanwhile change={change} />
      </>,
    );
    await expect.poll(shown).toBe(after);
  });
});
