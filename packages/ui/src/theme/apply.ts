// SPDX-License-Identifier: AGPL-3.0-only

// The theme runtime (plan 2.2): it puts a resolved look on the page while
// the app runs, with no reload (docs/decisions/0006-web-app-pwa-and-theming.md).
// It sets each token on :root through CSSOM, which the CSP allows under
// style-src 'self', sets the style's class and the dark class, and swaps the
// one style file. It is the one module that makes a <link>, and each address
// it gives one comes from a ?url import, never from the look.

import luma from "./styles/luma.css?url";
import lyra from "./styles/lyra.css?url";
import maia from "./styles/maia.css?url";
import mira from "./styles/mira.css?url";
import nova from "./styles/nova.css?url";
import rhea from "./styles/rhea.css?url";
import sera from "./styles/sera.css?url";
import vega from "./styles/vega.css?url";

/** Each style's file, compiled by Tailwind with the build: Vite gives it a hashed name. */
export const STYLE_FILES = { vega, nova, maia, lyra, mira, luma, sera, rhea } as const;

export type StyleName = keyof typeof STYLE_FILES;

/** One token of the theme: its custom property, such as --primary, and its CSS value. */
export interface Token {
  readonly name: string;
  readonly value: string;
}

/**
 * A look, resolved: the values that packages/engine's resolver gives, with
 * the locks applied (docs/design/theming.md). packages/ui declares the shape
 * itself, so it imports nothing from the engine for it; the web app passes
 * the resolved values in.
 */
export interface Look {
  readonly style: StyleName;
  readonly mode: "light" | "dark";
  readonly tokens: readonly Token[];
}

/** A token's name: a custom property in lower case. */
const TOKEN_NAME = /^--[a-z][a-z0-9-]*$/;

/**
 * What a token's value may never hold: a way to load something, or to end
 * the declaration and start another. The resolver gives only colours,
 * lengths and font names, so this refuses only a bug, never a theme.
 */
const UNSAFE_VALUE = /url\(|image\(|image-set\(|src\(|@|;|\{|\}|\\|\/\*|!important/i;

/** The tokens each root got from the last look, so the next look can take away those it does not set. */
const tokensSet = new WeakMap<HTMLElement, ReadonlySet<string>>();

/** The attribute of the one <link> that holds the style's file. */
const STYLE_LINK = "data-nortfox-style";

function checkLook(look: Look): void {
  if (!Object.hasOwn(STYLE_FILES, look.style)) {
    throw new Error(`The look names a style that packages/ui does not have: ${JSON.stringify(look.style)}.`);
  }
  for (const { name, value } of look.tokens) {
    if (!TOKEN_NAME.test(name)) {
      throw new Error(`A token's name must be a custom property in lower case: ${JSON.stringify(name)}.`);
    }
    if (UNSAFE_VALUE.test(value)) {
      throw new Error(`The value of ${name} holds CSS that a token never holds.`);
    }
  }
}

/**
 * Loads the style's file, unless it is loaded already, and resolves once it
 * is: the new <link> goes in beside the old one, which goes when the new one
 * has loaded, so the page never shows without a style. If the new file does
 * not load, the old style stays and the promise is rejected.
 */
function loadStyle(head: HTMLHeadElement, href: string): Promise<void> {
  const links = [...head.querySelectorAll<HTMLLinkElement>(`link[${STYLE_LINK}]`)];
  const removeAllBut = (kept: HTMLLinkElement): void => {
    for (const other of links.filter((link) => link !== kept)) {
      other.remove();
    }
  };
  const current = links.find((link) => link.getAttribute("href") === href);
  if (current?.sheet) {
    removeAllBut(current);
    return Promise.resolve();
  }
  let link = current;
  if (link === undefined) {
    link = head.ownerDocument.createElement("link");
    link.rel = "stylesheet";
    link.setAttribute(STYLE_LINK, "");
    link.href = href;
    head.append(link);
  }
  const loading = link;
  return new Promise((resolve, reject) => {
    loading.addEventListener(
      "load",
      () => {
        removeAllBut(loading);
        resolve();
      },
      { once: true },
    );
    loading.addEventListener(
      "error",
      () => {
        loading.remove();
        reject(new Error(`The style's file did not load: ${href}.`));
      },
      { once: true },
    );
  });
}

/**
 * Puts a look on the page at once: the tokens on `root`, the style's class
 * (style-<name>) and the dark class, and the style's file. A look that holds
 * a style packages/ui does not have, a token with another name form, or CSS
 * that a token never holds, is refused before anything changes. Resolves
 * once the style's file has loaded.
 */
export function applyLook(look: Look, root: HTMLElement = document.documentElement): Promise<void> {
  checkLook(look);
  const names = new Set(look.tokens.map((token) => token.name));
  for (const name of tokensSet.get(root) ?? []) {
    if (!names.has(name)) {
      root.style.removeProperty(name);
    }
  }
  for (const { name, value } of look.tokens) {
    root.style.setProperty(name, value);
  }
  tokensSet.set(root, names);
  for (const name of [...root.classList].filter((found) => found.startsWith("style-"))) {
    root.classList.remove(name);
  }
  root.classList.add(`style-${look.style}`);
  root.classList.toggle("dark", look.mode === "dark");
  return loadStyle(root.ownerDocument.head, STYLE_FILES[look.style]);
}
