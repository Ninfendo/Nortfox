// SPDX-License-Identifier: AGPL-3.0-only

// The brand logo files of an install (plan 2.14, D51, logo policy A). The
// repository holds no brand's logo. The person who runs an install adds the
// files that each brand lets them use, in the folder that
// NORTFOX_BRAND_LOGOS_DIR names: bankid.svg, google.svg, microsoft.svg and
// apple.svg, each optional. Caddy serves them under /brand-logos/. The
// server reads the folder at start and checks each file; a file that fails
// stops the start, with its path and the reason, as a wrong providers file
// does. getLoginMethods gives the brands whose file passed, so the login
// page asks for no file that is not there, and a brand without one gets
// NortFox's own button with the brand's title.
//
// A file must be an SVG document of at most 64 KB, in UTF-8, with no
// script, no event attribute, no DOCTYPE or entity, no processing
// instruction but the XML declaration, and no reference outside the file:
// an attribute that holds an address (href, src, data and the like, with or
// without a prefix) and a url() may point only to an #id in the file, no CSS
// function may load a file, and there is no @import. The check reads the
// text, with no XML parser, so it also refuses the spellings that an SVG or
// CSS reader decodes into one of those: an element name with a prefix, such
// as <s:script>; a backslash anywhere, which CSS reads as an escape, as in
// u\72l( or @\69mport; a character reference outside a data-* attribute,
// which the XML reader decodes in every other attribute and in a <style>
// element's text; and a comment or a CDATA section inside a <style>
// element, either of which can split a word such as @import. A browser runs
// no script of an SVG that an <img> shows, and the logo path's own CSP
// refuses everything when the file is opened on its own (deploy/caddy/
// Caddyfile): the check keeps a file that would be harmful anywhere else
// out of the install too.

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { BRAND_LOGOS, type BrandLogo } from "@nortfox/contract";
import type { Environment } from "../../db/connect.ts";

/** The most bytes a logo file may have. */
export const LOGO_MAX_BYTES = 64 * 1024;

/** A name of the XML grammar, without a prefix. */
const NAME = String.raw`[A-Za-z_][\w.-]*`;

/** The attributes that hold an address. Each may point only to an #id in the file. */
const ADDRESS_ATTRIBUTES = ["href", "src", "data", "srcset", "action", "formaction", "poster", "background", "ping", "cite", "code", "codebase", "archive", "longdesc", "usemap", "manifest", "base"];

/** An attribute that holds an address, with or without a prefix, and its value in either quote. */
const ADDRESS_ATTRIBUTE = new RegExp(String.raw`(?<![\w.:-])(?:${NAME}:)?(?:${ADDRESS_ATTRIBUTES.join("|")})\s*=\s*(?:"([^"]*)"|'([^']*)')`, "gi");

/** A url() and its argument, quoted or not. */
const URL_FUNCTION = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))/gi;

/** A reference to an element of the file itself. */
const OWN_ID = new RegExp(String.raw`^#${NAME}$`);

/** The CSS functions that load a file without url(). */
const LOADING_FUNCTION = /(?:image-set|image|cross-fade|element|src)\s*\(/i;

/** A data-* attribute with its value, in either quote. Its references stay text: no reader decodes them into a word that loads. */
const DATA_ATTRIBUTE = new RegExp(String.raw`(?<![\w.:-])data-[\w.-]+\s*=\s*(?:"[^"]*"|'[^']*')`, "g");

/** The text before the root that the file may have: the XML declaration, white space and comments. TextDecoder has dropped a byte order mark. */
const PROLOGUE = /^(?:<\?xml\s[^?]*\?>)?(?:\s|<!--[\s\S]*?-->)*/;

/** The rules the check runs, in order: the first that a file breaks is its reason. */
const RULES: readonly { readonly breaks: (text: string) => boolean; readonly reason: string }[] = [
  { breaks: (text) => /<!(?!--|\[CDATA\[)/.test(text), reason: "it holds a DOCTYPE or an entity" },
  { breaks: (text) => text.replace(/^<\?xml\s[^?]*\?>/, "").includes("<?"), reason: "it holds a processing instruction" },
  { breaks: (text) => !/^<svg[\s/>]/.test(text.replace(PROLOGUE, "")), reason: "it is no SVG document: its root is not <svg>" },
  { breaks: (text) => /<script\b/i.test(text), reason: "it holds a script" },
  { breaks: (text) => new RegExp(String.raw`</?${NAME}:`).test(text), reason: "it holds an element with a prefixed name" },
  { breaks: (text) => new RegExp(String.raw`(?<![\w.:-])(?:${NAME}:)?on[a-z][\w.-]*\s*=`, "i").test(text), reason: "it holds an event attribute" },
  { breaks: (text) => text.includes("\\"), reason: "it holds a backslash, which CSS reads as an escape" },
  { breaks: (text) => text.replace(DATA_ATTRIBUTE, "").includes("&#"), reason: "it holds a character reference outside a data-* attribute" },
  {
    breaks: (text) => [...text.matchAll(/<style\b[^>]*>([\s\S]*?)(?:<\/style|$)/gi)].some(([, css = ""]) => css.includes("<!--") || css.includes("<![CDATA[")),
    reason: "it holds a comment or a CDATA section inside a <style> element",
  },
  { breaks: (text) => /@import/i.test(text), reason: "it holds an @import" },
  {
    breaks: (text) =>
      [...text.matchAll(ADDRESS_ATTRIBUTE), ...text.matchAll(URL_FUNCTION)].some((match) => !OWN_ID.test(String(match[1] ?? match[2] ?? match[3]).trim())) ||
      LOADING_FUNCTION.test(text),
    reason: "it refers to something outside the file",
  },
];

/** Why a logo file cannot be served, or undefined when it passes the check. */
export function logoProblem(file: string | Uint8Array): string | undefined {
  const bytes = typeof file === "string" ? new TextEncoder().encode(file) : file;
  if (bytes.length > LOGO_MAX_BYTES) {
    return "it is larger than 64 KB";
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "it is not text in UTF-8";
  }
  return RULES.find((rule) => rule.breaks(text))?.reason;
}

/** What brandLogosOf reads of the file system. */
export interface LogoFolder {
  /** Whether the path is a folder. */
  isFolder(path: string): boolean;
  /** The file's bytes, or undefined when there is no file of that name. Throws when it cannot be read. */
  read(path: string): Uint8Array | undefined;
}

const DISK: LogoFolder = {
  isFolder: (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true,
  read: (path) => {
    try {
      return readFileSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
  },
};

/**
 * The brands whose logo file the install serves, from the folder that
 * NORTFOX_BRAND_LOGOS_DIR names, in the order BankID, Google, Microsoft,
 * Apple: none while it is unset. It reads only the four names. Throws, so
 * the server does not start, when the folder is not there, and at a file
 * that cannot be read or fails the check.
 */
export function brandLogosOf(env: Environment, folder: LogoFolder = DISK): BrandLogo[] {
  const dir = env["NORTFOX_BRAND_LOGOS_DIR"];
  if (dir === undefined || dir === "") {
    return [];
  }
  if (!folder.isFolder(dir)) {
    throw new Error(`NORTFOX_BRAND_LOGOS_DIR names ${dir}, which is no folder. Set it to the folder of the install's brand logo files, or leave it unset.`);
  }
  return BRAND_LOGOS.filter((brand) => {
    const path = join(dir, `${brand}.svg`);
    let bytes: Uint8Array | undefined;
    try {
      bytes = folder.read(path);
    } catch {
      throw new Error(`The brand logo file ${path} cannot be read.`);
    }
    if (bytes === undefined) {
      return false;
    }
    const problem = logoProblem(bytes);
    if (problem !== undefined) {
      throw new Error(
        `The brand logo file ${path} cannot be served: ${problem}. A logo file is an SVG document of at most 64 KB, with no script, no event attribute, no DOCTYPE or entity, and no reference outside the file (deploy/README.md).`,
      );
    }
    return true;
  });
}
