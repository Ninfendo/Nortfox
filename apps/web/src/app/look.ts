// SPDX-License-Identifier: AGPL-3.0-only

// The web app's adapter from the engine's resolved appearance to the look
// that packages/ui's applyLook puts on the page (plan 2.2). It gives the
// mode in use, with "system" read from the browser's colour scheme and
// followed when that changes; that mode's tokens, each name with -- before
// it; and the resolved fonts. packages/ui imports nothing from the engine,
// so the web app passes the values in.

import { resolveAppearance, type AppearanceValues, type ResolvedAppearance } from "@nortfox/engine";
import { applyLook, type Look } from "@nortfox/ui";

/** The media query of the browser's dark colour scheme. */
export const DARK_SCHEME = "(prefers-color-scheme: dark)";

/** What showAppearance reads of the colour scheme: whether it is dark, and its changes. */
export interface SchemeQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/** The look of a resolved appearance, in its mode, or for "system" in the scheme's: dark when `dark` is true. */
export function lookOf(resolved: ResolvedAppearance, dark: boolean): Look {
  const chosen = resolved.values.mode;
  const mode = chosen === "system" ? (dark ? "dark" : "light") : chosen;
  return {
    style: resolved.values.style,
    mode,
    tokens: Object.entries(resolved[mode].tokens).map(([name, value]) => ({ name: `--${name}`, value })),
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
 * scheme until `stop` is called. Each later change puts the look again.
 */
export function showAppearance(values: AppearanceValues, scheme: SchemeQuery = matchMedia(DARK_SCHEME)): ShownAppearance {
  const resolved = resolveAppearance(values);
  const show = () => applyLook(lookOf(resolved, scheme.matches));
  const ready = show();
  if (values.mode !== "system") {
    return { ready, stop: () => undefined };
  }
  const changed = () => {
    void show();
  };
  scheme.addEventListener("change", changed);
  return {
    ready,
    stop: () => {
      scheme.removeEventListener("change", changed);
    },
  };
}
