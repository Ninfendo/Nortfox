// SPDX-License-Identifier: AGPL-3.0-only

// The theme runtime (plan 2.2): it puts a resolved look on the page while
// the app runs, with no reload (docs/decisions/0006-web-app-pwa-and-theming.md).
// It sets each token on :root through CSSOM, which the CSP allows under
// style-src 'self', sets the style's class and the dark class, swaps the one
// style file, and loads the CSS of the fonts that the look uses. It is the
// one module that makes a <link>, and each address it gives one comes from a
// ?url import, never from the look.

import { FONTS, fontStack, type FontId } from "../fonts/fonts.ts";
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

/** The fonts of a look, resolved (docs/design/theming.md). */
export interface LookFonts {
  /** The body text's font. */
  readonly body: FontId;
  /** The headings' font: the body's when the person keeps "Samma som brödtext". */
  readonly heading: FontId;
  /** The amounts' font: Inter when the body font has no tabular digits. */
  readonly numbers: FontId;
}

/**
 * A look, resolved: the values that packages/engine's resolver gives, with
 * the locks applied (docs/design/theming.md). packages/ui declares the shape
 * itself, so it imports nothing from the engine for it; the web app passes
 * the resolved values in. The fonts' tokens, --font-sans, --font-heading and
 * --font-num, come from `fonts`.
 */
export interface Look {
  readonly style: StyleName;
  readonly mode: "light" | "dark";
  readonly tokens: readonly Token[];
  readonly fonts: LookFonts;
}

/** A token's name: a custom property in lower case. */
const TOKEN_NAME = /^--[a-z][a-z0-9-]*$/;

/**
 * What a token's value may never hold: a way to load something, or to end
 * the declaration and start another. The resolver gives only colours,
 * lengths and font names, so this refuses only a bug, never a theme.
 */
const UNSAFE_VALUE = /url\(|image\(|image-set\(|src\(|@|;|\{|\}|\\|\/\*|!important/i;

/** The tokens that the last look set, so the next look can take away those it does not set. */
let tokensSet: ReadonlySet<string> = new Set();

/** The number of the last look that applyLook was given. Only that look changes the style's class and takes links away. */
let latest = 0;

/** The attribute of the one <link> that holds the style's file. */
const STYLE_LINK = "data-nortfox-style";

/** The attribute of a font's <link>, whose value is the font's id. */
const FONT_LINK = "data-nortfox-font";

/** The fonts that a look uses. */
const fontsOf = (look: Look): FontId[] => [look.fonts.body, look.fonts.heading, look.fonts.numbers];

function checkLook(look: Look): void {
  if (!Object.hasOwn(STYLE_FILES, look.style)) {
    throw new Error(`The look names a style that packages/ui does not have: ${JSON.stringify(look.style)}.`);
  }
  for (const font of fontsOf(look)) {
    if (!Object.hasOwn(FONTS, font)) {
      throw new Error(`The look names a font that packages/ui does not have: ${JSON.stringify(font)}.`);
    }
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

/** The links in the page's head that carry `attribute`. */
const linksWith = (attribute: string): HTMLLinkElement[] => [...document.head.querySelectorAll<HTMLLinkElement>(`link[${attribute}]`)];

/** A new stylesheet <link> in the page's head, marked with `attribute`. */
function addLink(attribute: string, value: string, href: string): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.setAttribute(attribute, value);
  link.href = href;
  document.head.append(link);
  return link;
}

/**
 * The event that dropLink fires on a link that it takes away. A link that
 * goes before it loads fires neither load nor error, so this ends the wait.
 */
const DROPPED = "nortfox-dropped";

/**
 * Resolves when the link's stylesheet has loaded, at once if it has, and
 * when a later look takes the link away before it loads. If it does not
 * load, the link goes and the promise is rejected.
 */
function loaded(link: HTMLLinkElement, href: string): Promise<void> {
  if (link.sheet !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const done = () => {
      resolve();
    };
    link.addEventListener("load", done, { once: true });
    link.addEventListener(DROPPED, done, { once: true });
    link.addEventListener(
      "error",
      () => {
        link.remove();
        reject(new Error(`The file did not load: ${href}.`));
      },
      { once: true },
    );
  });
}

/** Takes a link away, and ends every wait for it. */
function dropLink(link: HTMLLinkElement): void {
  link.remove();
  link.dispatchEvent(new Event(DROPPED));
}

/** Keeps only the style link whose address is `href`, if there is one. */
function keepStyleLink(href: string | undefined): void {
  for (const link of linksWith(STYLE_LINK).filter((found) => found.getAttribute("href") !== href)) {
    dropLink(link);
  }
}

/** The address of the file of the style whose class :root has, if it has one. */
const shownStyle = (root: HTMLElement): string | undefined => Object.entries(STYLE_FILES).find(([name]) => root.classList.contains(`style-${name}`))?.[1];

/**
 * Loads the style's file, unless it is there already, and then shows it.
 * Each style's rules hold only under its class, style-<name>, so the class
 * changes once the new file has loaded, and the old file goes then. So a
 * component keeps the old style while the new file loads. If the new file
 * does not load, the old class and file stay. When a later look comes before
 * the file has loaded, this look changes nothing more: the later one shows.
 */
async function loadStyle(look: number, style: StyleName): Promise<void> {
  const root = document.documentElement;
  const href = STYLE_FILES[style];
  const link = linksWith(STYLE_LINK).find((found) => found.getAttribute("href") === href) ?? addLink(STYLE_LINK, "", href);
  try {
    await loaded(link, href);
  } catch (error) {
    if (look === latest) {
      keepStyleLink(shownStyle(root));
    }
    throw error;
  }
  if (look !== latest) {
    return;
  }
  for (const name of [...root.classList].filter((found) => found.startsWith("style-"))) {
    root.classList.remove(name);
  }
  root.classList.add(`style-${style}`);
  keepStyleLink(href);
}

/** Loads the CSS of each font of the look, once, and then takes away that of a font it no longer uses. */
async function loadFonts(look: number, fonts: ReadonlySet<FontId>): Promise<void> {
  const links = linksWith(FONT_LINK);
  await Promise.all(
    [...fonts].map((font) => {
      const href = FONTS[font].css;
      return loaded(links.find((found) => found.getAttribute(FONT_LINK) === font) ?? addLink(FONT_LINK, font, href), href);
    }),
  );
  if (look !== latest) {
    return;
  }
  const used = new Set<string | null>(fonts);
  for (const link of linksWith(FONT_LINK).filter((found) => !used.has(found.getAttribute(FONT_LINK)))) {
    dropLink(link);
  }
}

/**
 * Puts a look on :root: the tokens, the fonts' tokens, the dark class and the
 * page's color-scheme at once, then the style's class (style-<name>) once
 * its file has loaded, and the fonts' CSS. The style's file and the fonts'
 * CSS are the page's, so there is one root. A look that holds a style or a
 * font that packages/ui does not have, a token with another name form, or
 * CSS that a token never holds, is refused before anything changes. Resolves
 * once the files have loaded, or once a later look has taken this one's
 * place; rejects when a file does not load.
 */
export function applyLook(look: Look): Promise<void> {
  checkLook(look);
  latest += 1;
  const root = document.documentElement;
  const tokens: readonly Token[] = [
    ...look.tokens,
    { name: "--font-sans", value: fontStack(look.fonts.body) },
    { name: "--font-heading", value: fontStack(look.fonts.heading) },
    { name: "--font-num", value: fontStack(look.fonts.numbers) },
  ];
  const names = new Set(tokens.map((token) => token.name));
  for (const name of tokensSet) {
    if (!names.has(name)) {
      root.style.removeProperty(name);
    }
  }
  for (const { name, value } of tokens) {
    root.style.setProperty(name, value);
  }
  tokensSet = names;
  root.classList.toggle("dark", look.mode === "dark");
  // The browser draws its own parts, such as the scroll bars, in the look's mode, whatever its own is (theme.css).
  root.style.colorScheme = look.mode;
  return Promise.all([loadStyle(latest, look.style), loadFonts(latest, new Set(fontsOf(look)))]).then(() => undefined);
}
