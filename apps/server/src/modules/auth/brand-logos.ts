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
// A file must be an SVG document of at most 64 KB, in UTF-8, whose XML
// declaration, if it has one, names no other encoding, since a browser that
// gets the file without Caddy's charset decodes it with the one it names.
// It holds no control character
// that XML does not allow, no script, no event attribute, no DOCTYPE or
// entity, no processing instruction but the XML declaration, and no
// reference outside the file:
// an attribute that holds an address (href, src, data and the like, with or
// without a prefix, in any alphabet) and a url() may point only to an #id in
// the file, no CSS function may load a file, and there is no @import. It
// holds only the elements of a still picture (STILL_ELEMENTS): no
// animation, which can write an address into an attribute, and no link,
// image, frame or refresh. The list reads comments and CDATA sections in the
// order of the text, so neither hides an element by holding the other's
// start or end.
// The check reads the text, with no XML parser, so it also refuses the
// spellings that an SVG or CSS reader decodes into one of those: an element
// name with a prefix, such as <s:script>; a backslash anywhere, which CSS
// reads as an escape, as in u\72l( or @\69mport; a character reference
// outside a data-* attribute of a start tag, which the XML reader decodes
// in every other attribute and in a <style> element's text (a start tag in
// a comment or a CDATA section is text, so its data-* attribute is no
// attribute); and a comment,
// a CDATA section or an element inside a <style> element, any of which can
// split a word such as @import, since a browser reads only the element's
// text into the style sheet. A browser runs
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

/** An attribute's prefix, if it has one: any characters of a name, in any alphabet, before a colon, as XML takes them. */
const PREFIX = String.raw`(?:[^\s=<>"'/]*:)?`;

/** The attributes that hold an address. Each may point only to an #id in the file. */
const ADDRESS_ATTRIBUTES = ["href", "src", "data", "srcset", "action", "formaction", "poster", "background", "ping", "cite", "code", "codebase", "archive", "longdesc", "usemap", "manifest", "base"];

/** An attribute that holds an address, with or without a prefix, and its value in either quote. */
const ADDRESS_ATTRIBUTE = new RegExp(String.raw`(?<![\w.:-])${PREFIX}(?:${ADDRESS_ATTRIBUTES.join("|")})\s*=\s*(?:"([^"]*)"|'([^']*)')`, "gi");

/** A url() and its argument, quoted or not. */
const URL_FUNCTION = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))/gi;

/** A reference to an element of the file itself. */
const OWN_ID = new RegExp(String.raw`^#${NAME}$`);

/** The CSS functions that load a file without url(). */
const LOADING_FUNCTION = /(?:image-set|image|cross-fade|element|src)\s*\(/i;

/** An attribute's value in either quote. XML lets no value hold a '<', so a value never runs on into the next tag. */
const VALUE = String.raw`(?:"[^"<]*"|'[^'<]*')`;

/**
 * A comment, a CDATA section, or a start tag whose attributes the check can
 * read: a name, and each attribute with its value in either quote. One pass
 * reads them in the order of the text, as MARKUP does, so a start tag in a
 * comment or a CDATA section, which is text, is no tag.
 */
const COMMENT_OR_START_TAG = new RegExp(String.raw`<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[A-Za-z_][\w.:-]*(?:\s+[^\s=/>]+\s*=\s*${VALUE})*\s*\/?>`, "g");

/** An attribute of a start tag, with its name and its value. */
const ATTRIBUTE = new RegExp(String.raw`\s+([^\s=/>]+)\s*=\s*${VALUE}`, "g");

/**
 * The text without the data-* attributes of its start tags. The references
 * in a data-* attribute stay text: no reader decodes them into a word that
 * loads. Text that only looks like one, in a comment, a CDATA section, a
 * <style> element or another attribute's value, stays, and so does a tag
 * that the check cannot read.
 */
const withoutDataAttributes = (text: string): string =>
  text.replace(COMMENT_OR_START_TAG, (found) =>
    found.startsWith("<!") ? found : found.replace(ATTRIBUTE, (attribute, name: string) => (name.startsWith("data-") ? "" : attribute)),
  );

/**
 * The elements of a still picture, and the two of HTML that a
 * foreignObject needs to draw: SVG's shapes, text, gradients, patterns,
 * masks, filters and a <style>. Not an animation, which can write an
 * address into an attribute, nor a link, an image, a frame, a refresh or
 * anything else that loads or leaves. XML reads a name as it is written, so
 * the list does too.
 */
const STILL_ELEMENTS = new Set([
  ...["svg", "g", "defs", "symbol", "use", "title", "desc", "metadata", "style"],
  ...["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "textPath"],
  ...["linearGradient", "radialGradient", "stop", "pattern", "clipPath", "mask", "marker", "filter"],
  ...["feBlend", "feColorMatrix", "feComponentTransfer", "feComposite", "feConvolveMatrix", "feDiffuseLighting", "feDisplacementMap"],
  ...["feDistantLight", "feDropShadow", "feFlood", "feFuncA", "feFuncB", "feFuncG", "feFuncR", "feGaussianBlur", "feImage", "feMerge"],
  ...["feMergeNode", "feMorphology", "feOffset", "fePointLight", "feSpecularLighting", "feSpotLight", "feTile", "feTurbulence"],
  ...["foreignObject", "div", "span"],
]);

/**
 * A comment, a CDATA section or the name of an element. One pass reads
 * them in the order of the text, as XML does, so a comment's start or end in
 * a CDATA section, which is text, opens or closes no comment.
 */
const MARKUP = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<([^\s/>!?]+)/g;

/** The first element of the text, outside its comments and CDATA sections, that is not on STILL_ELEMENTS. */
const elementNotStill = (text: string): string | undefined =>
  [...text.matchAll(MARKUP)].flatMap(([, name]) => (name === undefined ? [] : [name])).find((name) => !STILL_ELEMENTS.has(name));

/** The text before the root that the file may have: the XML declaration, white space and comments. TextDecoder has dropped a byte order mark. */
const PROLOGUE = /^(?:<\?xml\s[^?]*\?>)?(?:\s|<!--[\s\S]*?-->)*/;

/** The XML declaration at the start of the text, or "". */
const declarationOf = (text: string): string => /^<\?xml\s[^?]*\?>/.exec(text)?.[0] ?? "";

/**
 * Whether the XML declaration names an encoding other than UTF-8. Caddy
 * sends a logo with charset=utf-8, which wins over the declaration
 * (deploy/caddy/Caddyfile). A browser that gets the file in another way,
 * with no charset, decodes it with the encoding that the declaration names,
 * and in ISO-2022-JP an escape that the check reads as a character reads as
 * nothing, or turns the next bytes into other letters. A browser finds the
 * word encoding anywhere in the declaration, so each one must give UTF-8,
 * quoted, in any case.
 */
const namesAnotherEncoding = (text: string): boolean =>
  /encoding/i.test(declarationOf(text).replace(/encoding\s*=\s*(["'])utf-8\1/gi, ""));

/** The control characters of C0 that XML 1.0 allows: tab, line feed and carriage return. */
const ALLOWED_CONTROLS = new Set([0x09, 0x0a, 0x0d]);

/** Whether the text holds a control character that XML 1.0 does not allow: one of C0 but tab, line feed and carriage return. */
function holdsAControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 && !ALLOWED_CONTROLS.has(code)) {
      return true;
    }
  }
  return false;
}

/** The rules the check runs, in order: the first that a file breaks is its reason. */
const RULES: readonly { readonly breaks: (text: string) => boolean; readonly reason: string | ((text: string) => string) }[] = [
  { breaks: namesAnotherEncoding, reason: "its XML declaration names an encoding other than UTF-8" },
  { breaks: holdsAControl, reason: "it holds a control character that XML does not allow" },
  { breaks: (text) => /<!(?!--|\[CDATA\[)/.test(text), reason: "it holds a DOCTYPE or an entity" },
  { breaks: (text) => text.replace(/^<\?xml\s[^?]*\?>/, "").includes("<?"), reason: "it holds a processing instruction" },
  { breaks: (text) => !/^<svg[\s/>]/.test(text.replace(PROLOGUE, "")), reason: "it is no SVG document: its root is not <svg>" },
  { breaks: (text) => /<script\b/i.test(text), reason: "it holds a script" },
  { breaks: (text) => new RegExp(String.raw`</?${NAME}:`).test(text), reason: "it holds an element with a prefixed name" },
  { breaks: (text) => new RegExp(String.raw`(?<![\w.:-])${PREFIX}on[a-z][\w.-]*\s*=`, "i").test(text), reason: "it holds an event attribute" },
  { breaks: (text) => text.includes("\\"), reason: "it holds a backslash, which CSS reads as an escape" },
  { breaks: (text) => withoutDataAttributes(text).includes("&#"), reason: "it holds a character reference outside a data-* attribute" },
  {
    // A browser builds a style sheet from a <style> element's text alone, so a comment, a CDATA section or an element joins the text on each side.
    breaks: (text) => [...text.matchAll(/<style\b[^>]*>([\s\S]*?)(?:<\/style|$)/gi)].some(([, css = ""]) => css.includes("<")),
    reason: "it holds a comment, a CDATA section or an element inside a <style> element",
  },
  { breaks: (text) => /@import/i.test(text), reason: "it holds an @import" },
  {
    breaks: (text) =>
      [...text.matchAll(ADDRESS_ATTRIBUTE), ...text.matchAll(URL_FUNCTION)].some((match) => !OWN_ID.test(String(match[1] ?? match[2] ?? match[3]).trim())) ||
      LOADING_FUNCTION.test(text),
    reason: "it refers to something outside the file",
  },
  {
    breaks: (text) => elementNotStill(text) !== undefined,
    reason: (text) => `it holds <${String(elementNotStill(text))}>, an element that a logo may not hold`,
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
  const broken = RULES.find((rule) => rule.breaks(text));
  return typeof broken?.reason === "function" ? broken.reason(text) : broken?.reason;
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
        `The brand logo file ${path} cannot be served: ${problem}. A logo file is an SVG document of at most 64 KB in UTF-8, with only the elements of a still picture, no script, no event attribute, no DOCTYPE or entity, and no reference outside the file (deploy/README.md).`,
      );
    }
    return true;
  });
}
