// SPDX-License-Identifier: AGPL-3.0-only

// No brand's logo file is in the repository, in any form, a test's among
// them (docs/design/screens/login.md, section 2; issue #153, section 9): each
// install adds the files that each brand lets it use. BankID lets only a
// party with a BankID agreement show its logo. The guard refuses a file
//
// - whose name, or whose folder's, holds one of the four brands of the sign-in
//   buttons and whose ending is an image's, a drawing's, a document's or an
//   archive's;
// - that is an SVG document, whatever its name, and names one of them;
// - that holds an <svg> element that names one of them, such as a component,
//   a text in a test or a style sheet's data: URL;
// - that holds an <svg> element or a file in base64, whatever its colours,
//   when its path or its text has the name of a brand's logo, such as
//   bankid-logo, BankIdLogo or BANKID_LOGO;
// - that holds BankID's own blue, but for the brand's rules and this guard;
// - whose SHA-256 is that of one of BankID's approved logo files, or that
//   holds such a file in base64.
//
// Code, texts and settings may name a brand, and so may their files' names
// and folders.

import { createHash } from "node:crypto";

/**
 * The SHA-256 of each file in BankID's approved logo zip
 * (https://cdn.bankid.com/images/bankid_masterbrand_v2.zip), and of the zip
 * itself, in lower-case hex. It is empty: no agent fetches a file from
 * BankID, so the owner gives the values, and until then the other forms hold
 * alone. No file of the zip is ever kept.
 */
export const BANKID_LOGO_FILES: ReadonlySet<string> = new Set<string>();

/** The endings of the files that may hold a picture: images, drawings, documents and archives. */
const HOLDS_A_PICTURE = /\.(?:svgz?|png|jpe?g|jfif|gif|webp|avif|ico|icns|bmp|tiff?|heic|pdf|ai|eps|ps|psd|sketch|fig|xd|zip|7z|rar|tar|tgz|gz|bz2|xz|zst)$/iu;

/**
 * The four brands. A longer word, such as pineapple, names none, nor do the
 * name that iOS gives an install's own icon, apple-touch-icon, the system's
 * font in a list of fonts, -apple-system, and the addresses of googleapis.
 */
const BRAND = /bank[-_ ]?id|(?<!\p{L})(?:google(?!apis)|microsoft|apple(?:[-_ ]?logo|(?!\p{L}|-touch-icon|-system)))/iu;

/** The name of a brand's logo, as a file, a component, a constant or a class has it. Prose, such as "the BankID logo", is none. */
const BRAND_LOGO = /(?:bank[-_]?id|google|microsoft|(?<!pine)apple)[-_/]?logo|logo[-_]?(?:bank[-_]?id|google|microsoft|apple)/iu;

/** What may stand before the root of an SVG document: a byte order mark and white space, the declaration, a comment, or a DOCTYPE. */
const BEFORE_ROOT = /\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype[^[>]*(?:\[[\s\S]*?\]\s*)?>/iuy;

/** The root of an SVG document. */
const ROOT = /<svg[\s/>]/iuy;

/** BankID's own blue, as an SVG or a style writes it. */
const BANKID_BLUE = /#183e4f|rgb\(\s*24[\s,]+62[\s,]+79\s*\)/iu;

/** The test of this guard, which writes the names of the logos beside its made-up drawings. */
const OWN_TEST = "scripts/guards/brand-logo-files.test.ts";

/** The files that may write that blue: the document with the brands' rules, this guard and its test. */
const NAMES_THE_BLUE: ReadonlySet<string> = new Set(["docs/design/screens/login.md", "scripts/guards/brand-logo-files.ts", OWN_TEST]);

/** A text without the escapes that an address writes its signs with, such as %3C for < and %23 for #. */
const withoutEscapes = (text: string) => text.replace(/%[23][0-9a-f]/giu, (escape) => String.fromCharCode(Number.parseInt(escape.slice(1), 16)));

/**
 * Whether a text is an SVG document. It takes what stands before the root one
 * part at a time and never goes back: one expression for all of it would try
 * each way to split them, for minutes on a text that starts with a line of
 * white space.
 */
function isSvgDocument(text: string): boolean {
  let at = 0;
  for (;;) {
    BEFORE_ROOT.lastIndex = at;
    if (!BEFORE_ROOT.test(text)) {
      break;
    }
    at = BEFORE_ROOT.lastIndex;
  }
  ROOT.lastIndex = at;
  return ROOT.test(text);
}

/** The <svg> elements of a text, each from its start tag to its own end tag, also one in another. */
function drawingsIn(text: string): string[] {
  const starts: number[] = [];
  const found: string[] = [];
  for (const { 0: tag, index } of text.matchAll(/<\/?svg(?=[\s/>])/giu)) {
    if (!tag.startsWith("</")) {
      starts.push(index);
      continue;
    }
    const start = starts.pop();
    if (start !== undefined) {
      found.push(text.slice(start, index));
    }
  }
  return found;
}

/** The files that a text holds in base64, as a data: URL does. */
const embeddedIn = (text: string) => [...text.matchAll(/;base64,([a-z0-9+/=]+)/giu)].map(([, base64 = ""]) => Buffer.from(base64, "base64"));

/** Why the file at `path` may be a brand's logo, or none. A test gives its own list. */
export function logoFileProblem(path: string, file: Buffer, listed: ReadonlySet<string> = BANKID_LOGO_FILES): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (HOLDS_A_PICTURE.test(name)) {
    if (BRAND.test(name)) {
      return "its name says that it is a brand's logo";
    }
    if (BRAND.test(path)) {
      return "its folder's name says that it is a brand's logo";
    }
  }
  const text = withoutEscapes(file.toString("utf8"));
  const isDrawing = isSvgDocument(text);
  const drawings = drawingsIn(text);
  const embedded = embeddedIn(text);
  if (isDrawing && BRAND.test(text)) {
    return "it is a drawing that names a brand";
  }
  if (drawings.some((drawing) => BRAND.test(drawing))) {
    return "it holds a drawing that names a brand";
  }
  if (path !== OWN_TEST && drawings.length + embedded.length > 0 && (BRAND_LOGO.test(path) || BRAND_LOGO.test(text))) {
    return "it holds a picture, and names a brand's logo";
  }
  if (!NAMES_THE_BLUE.has(path) && BANKID_BLUE.test(text)) {
    return isDrawing ? "it is a drawing in BankID's own blue" : "it holds BankID's own blue";
  }
  if (listed.has(createHash("sha256").update(file).digest("hex"))) {
    return "it is a file of BankID's approved logo files";
  }
  return embedded.map((inIt) => logoFileProblem("", inIt, listed)).find((problem) => problem !== undefined);
}
