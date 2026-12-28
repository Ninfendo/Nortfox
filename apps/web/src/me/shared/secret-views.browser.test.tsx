// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { closeAll, useSecretView } from "./secret-views.ts";

const FIRST = "MADE-UP-SECRET-ONE";
const SECOND = "MADE-UP-SECRET-TWO";

/** A made-up view that shows a secret while it is open, as the authenticator's key does. */
function View({ secret, onClose }: { readonly secret: string; readonly onClose?: () => void }) {
  const [shown, setShown] = useState<string | undefined>(secret);
  useSecretView(
    shown === undefined
      ? undefined
      : () => {
          setShown(undefined);
          onClose?.();
        },
  );
  return <p data-testid="view">{shown}</p>;
}

/** What the page's document holds. */
const html = () => document.documentElement.outerHTML;

/** The browser leaves the page, and keeps it for Back and Forward. */
const leave = () => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));


describe("the open views that hold a secret", () => {
  it("an open view registers and an unmounted one goes", async () => {
    const closed = vi.fn();
    const gone = vi.fn();
    const shown = await render(<View secret={FIRST} onClose={gone} />);
    await shown.unmount();
    // Nothing is left of it to close.
    leave();
    closeAll();
    expect(gone).not.toHaveBeenCalled();
    await render(<View secret={FIRST} onClose={closed} />);
    leave();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(gone).not.toHaveBeenCalled();
  });

  it("a view that closes by itself goes too, and the others stay", async () => {
    const closed = vi.fn();
    const both = (first: string | undefined) => (
      <>
        {first !== undefined && <View secret={first} onClose={closed} />}
        <View secret={SECOND} onClose={closed} />
      </>
    );
    const shown = await render(both(FIRST));
    await shown.rerender(both(undefined));
    expect(html()).toContain(SECOND);
    closeAll();
    expect(html()).not.toContain(SECOND);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("pagehide closes every view, and the DOM holds no secret after the event", async () => {
    await render(
      <>
        <View secret={FIRST} />
        <View secret={SECOND} />
      </>,
    );
    expect(html()).toContain(FIRST);
    expect(html()).toContain(SECOND);
    leave();
    // At once, in the event itself: the browser keeps the page as it then stands.
    expect(html()).not.toContain(FIRST);
    expect(html()).not.toContain(SECOND);
  });

  it("closeAll closes every view", async () => {
    const closed = vi.fn();
    await render(
      <>
        <View secret={FIRST} onClose={closed} />
        <View secret={SECOND} onClose={closed} />
      </>,
    );
    closeAll();
    expect(html()).not.toContain(FIRST);
    expect(html()).not.toContain(SECOND);
    expect(closed).toHaveBeenCalledTimes(2);
    // Each is closed once: what has closed is no longer there to close.
    closeAll();
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
