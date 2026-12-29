// SPDX-License-Identifier: AGPL-3.0-only

import { StrictMode, useCallback, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { heldByReact } from "../../../test/in-memory.ts";
import { closeAll, useSecretBox, useSecretView, type SecretBox } from "./secret-views.ts";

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

/** A made-up form that stays on the page when it closes, as "Byt lösenord" does: its close empties the field. */
function Form() {
  const [typed, setTyped] = useState({ text: "" });
  useSecretView(
    useCallback(() => {
      setTyped({ text: "" });
    }, []),
  );
  return (
    <input
      value={typed.text}
      onChange={(event) => {
        setTyped({ text: event.target.value });
      }}
    />
  );
}

const EMPTY = { key: "" };

/** A made-up view of a secret that an answer brought. */
function BoxView({ box }: { readonly box: SecretBox<{ readonly key: string }> }) {
  useSecretBox(box, EMPTY);
  return <p>{box.secret.key}</p>;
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

  it("pagehide takes what was typed in a form that stays from both of React's copies of it, since nothing draws the page again while the browser keeps it", async () => {
    await render(<Form />);
    await userEvent.fill(page.getByRole("textbox"), FIRST);
    expect(heldByReact(FIRST)).not.toEqual([]);
    leave();
    expect(heldByReact(FIRST)).toEqual([]);
    await expect.element(page.getByRole("textbox")).toHaveValue("");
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

  it("a box is emptied as its view goes from the page without closing, and not while the view stays, also in React's development mode, which takes each view's effects away once and gives them back", async () => {
    const box: SecretBox<{ readonly key: string }> = { secret: { key: FIRST } };
    const shown = await render(<StrictMode><BoxView box={box} /></StrictMode>);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(box.secret.key).toBe(FIRST);
    await shown.rerender(<StrictMode><BoxView box={box} /></StrictMode>);
    expect(html()).toContain(FIRST);
    await shown.unmount();
    expect(box.secret).toBe(EMPTY);
  });
});
