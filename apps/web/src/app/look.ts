// SPDX-License-Identifier: AGPL-3.0-only

// The web app's adapter from the engine's resolved appearance to the look
// that packages/ui's applyLook puts on the page (plan 2.2). It gives the
// mode in use, with "system" read from the browser's colour scheme and
// followed when that changes; that mode's tokens, each name with -- before
// it; and the resolved fonts. A menu of glass paints the sidebar as the
// blend that the engine's contrast check computes: 70 % of its colour over
// the page's background, as an opaque colour, so nothing behind it moves
// its contrast. packages/ui imports nothing from the engine, so the web app
// passes the values in.

import { resolveAppearance, TRANSLUCENT_MENU_ALPHA, type AppearanceValues, type ResolvedAppearance, type ResolvedMode } from "@nortfox/engine";
import { applyLook, type Look } from "@nortfox/ui";

/** The media query of the browser's dark colour scheme. */
export const DARK_SCHEME = "(prefers-color-scheme: dark)";

/** What showAppearance reads of the colour scheme: whether it is dark, and its changes. */
export interface SchemeQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/** A mode's tokens as the page paints them: the sidebar of a menu of glass as its blend with the background. */
function tokensOf({ menu, tokens }: ResolvedMode): readonly (readonly [string, string])[] {
  const glass = menu.endsWith("-translucent");
  return Object.entries(tokens).map(([name, value]) =>
    glass && name === "sidebar" ? [name, `color-mix(in srgb, ${value} ${String(Math.round(TRANSLUCENT_MENU_ALPHA * 100))}%, ${String(tokens["background"])})`] : [name, value],
  );
}

/** The look of a resolved appearance, in its mode, or for "system" in the scheme's: dark when `dark` is true. */
export function lookOf(resolved: ResolvedAppearance, dark: boolean): Look {
  const chosen = resolved.values.mode;
  const mode = chosen === "system" ? (dark ? "dark" : "light") : chosen;
  return {
    style: resolved.values.style,
    mode,
    tokens: tokensOf(resolved[mode]).map(([name, value]) => ({ name: `--${name}`, value })),
    fonts: resolved.fonts,
  };
}

/** A look on the page: `ready` once its files have loaded, and `stop`, which stops following the colour scheme. */
export interface ShownAppearance {
  readonly ready: Promise<void>;
  readonly stop: () => void;
}

/**
 * Puts an appearance on the page. With mode "system" it follows the colour
 * scheme until `stop` is called. Each later change puts the look again, and
 * gives `again` the promise of its files.
 */
export function showAppearance(values: AppearanceValues, scheme: SchemeQuery = matchMedia(DARK_SCHEME), again: (ready: Promise<void>) => void = () => undefined): ShownAppearance {
  const resolved = resolveAppearance(values);
  const show = () => applyLook(lookOf(resolved, scheme.matches));
  const ready = show();
  if (values.mode !== "system") {
    return { ready, stop: () => undefined };
  }
  const changed = () => {
    again(show());
  };
  scheme.addEventListener("change", changed);
  return {
    ready,
    stop: () => {
      scheme.removeEventListener("change", changed);
    },
  };
}

/**
 * Keeps an appearance on the page until the function it gives back is
 * called. When a style's or a font's file does not load, the page keeps the
 * style that it had (packages/ui's applyLook), and the look is shown again,
 * so its files are asked for again, once the browser is online. `told` hears
 * whether the files loaded, each time they are asked for. A file that fails
 * while the browser is offline tells nothing: it waits for the connection.
 */
export function keepAppearance(values: AppearanceValues, told: (loaded: boolean) => void = () => undefined): () => void {
  let shown: ShownAppearance | undefined;
  let failed = false;
  /** The files that this look asked for last; undefined once it is kept no more. */
  let last: Promise<void> | undefined;
  const hear = async (ready: Promise<void>) => {
    last = ready;
    const loaded = await ready.then(
      () => true,
      () => false,
    );
    if (last !== ready) {
      return;
    }
    failed = !loaded;
    if (loaded || navigator.onLine) {
      told(loaded);
    }
  };
  const again = (ready: Promise<void>) => {
    void hear(ready);
  };
  const show = () => {
    shown?.stop();
    shown = showAppearance(values, undefined, again);
    again(shown.ready);
  };
  const online = () => {
    if (failed) {
      show();
    }
  };
  show();
  window.addEventListener("online", online);
  return () => {
    window.removeEventListener("online", online);
    last = undefined;
    shown?.stop();
  };
}
