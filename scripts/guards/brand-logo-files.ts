// SPDX-License-Identifier: AGPL-3.0-only

// No brand's logo file is in the repository, in any form, a test's among
// them (docs/design/screens/login.md, section 2; issue #153, section 9): each
// install adds the files that each brand lets it use. BankID lets only a
// party with a BankID agreement show its logo. The guard refuses a file
//
// - whose name, or whose folder's, holds one of the four brands of the sign-in
//   buttons, and which is a picture: by its ending, an image's, a drawing's, a
//   document's or an archive's, or by its bytes;
// - that is an SVG document, whatever its name, and names one of them;
// - that holds an <svg> element that names one of them, such as a component,
//   a text in a test or a style sheet's data: URL;
// - that is a picture by its bytes, or holds an <svg> element or a picture in
//   base64, whatever its colours, when its path or its text has the name of a
//   brand's logo: the brand beside one of the words for a picture in
//   PICTURE_WORDS, such as bankid-logo, BankIdIcon or BANKID_MARK, or a file
//   that has the brand's name alone, such as bankid.tsx;
// - that holds BankID's own blue, but for the brand's rules and this guard;
// - whose SHA-256 is on the list of BankID's approved logo files, which is
//   empty (BANKID_LOGO_FILES).
//
// It reads each file that another one holds in base64 by the same rules: in a
// data: URL, or as a run of 40 characters or more, also one that is broken
// into lines, or into strings that + puts together, of at least that length.
// Another encoding, such as hex, it does not read.
//
// Code, texts and settings may name a brand, and so may their files' names
// and folders. So a logo that is drawn in code in a neutral colour, under a
// name of none of these kinds, passes: whoever reads the change sees it.

import { createHash } from "node:crypto";

/**
 * The SHA-256 of each file in BankID's approved logo zip
 * (https://cdn.bankid.com/images/bankid_masterbrand_v2.zip), and of the zip
 * itself, in lower-case hex. It is empty, by the owner's choice of 2026-12-27:
 * the other forms hold alone, so a picture of BankID's that has been renamed
 * passes when nothing in its path or beside it names the brand. No agent
 * fetches a file from BankID, and no file of the zip is ever kept.
 */
export const BANKID_LOGO_FILES: ReadonlySet<string> = new Set<string>();

/** The endings of the files that may hold a picture: images, drawings, documents and archives. */
const HOLDS_A_PICTURE = /\.(?:svgz?|png|jpe?g|jfif|gif|webp|avif|ico|icns|bmp|tiff?|heic|pdf|ai|eps|ps|psd|sketch|fig|xd|zip|7z|rar|tar|tgz|gz|bz2|xz|zst)$/iu;

/**
 * How a picture starts, by the bytes that name its kind, and a document or an
 * archive that may hold one: PNG, JPEG, GIF, WebP, PDF, EPS, ZIP and gzip. An
 * SVG document has no such bytes (isSvgDocument).
 */
const SIGNATURES = ["\u0089PNG", "\u00FF\u00D8\u00FF", "GIF8", "RIFF", "%PDF", "%!PS", "PK\u0003\u0004", "\u001F\u008B\b"];

/**
 * The four brands. A longer word, such as pineapple, names none, nor do the
 * name that iOS gives an install's own icon, apple-touch-icon, the system's
 * fonts in a list of fonts, -apple-system and Apple Color Emoji, the addresses
 * of googleapis, and what Visio writes of itself in a drawing: its name and
 * the addresses of Microsoft's schemas.
 */
const BRAND = /bank[-_ ]?id|(?<!\p{L})(?:google(?!apis)|(?<!schemas[.-])microsoft(?! visio)|apple(?:[-_ ]?logo|(?!\p{L}|-touch-icon|-system| color emoji)))/iu;

/** The four brands, as a file, a component, a constant or a class has their names. */
const IN_NAMES = "bank[-_]?id|google|microsoft|(?<!pine)apple";

/** The words for a logo or for a picture that such a name puts beside the brand. */
const PICTURE_WORDS = "logo|(?:word)?mark|icon|symbol|emblem|glyph|picture|image|img|svg|png";

/** The name of a brand's logo, as a file, a component, a constant or a class has it. Prose, such as "the BankID logo", is none. */
const BRAND_LOGO = new RegExp(`(?:${IN_NAMES})[-_/]?(?:${PICTURE_WORDS})|(?:${PICTURE_WORDS})[-_]?(?:${IN_NAMES})`, "iu");

/** The name of a file that is a brand's name alone, whatever its ending: beside a picture, that of the brand's logo. */
const BRAND_ALONE = new RegExp(`^(?:${IN_NAMES})(?:\\.\\w+)?$`, "iu");

/** What may stand before the root of an SVG document: a byte order mark and white space, the declaration, a comment, or a DOCTYPE. */
const BEFORE_ROOT = /\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype[^[>]*(?:\[[\s\S]*?\]\s*)?>/iuy;

/** The root of an SVG document. */
const ROOT = /<svg[\s/>]/iuy;

/** Where a long run of base64 may be broken: at white space, at a line break that a string writes as \n, and between two strings that + puts together. */
const BREAK = String.raw`(?:["'\x60]\s*\+\s*["'\x60]|\\[nr]|\s)+`;

/**
 * A run of base64, and one of base64url, that is long enough for a file: 40
 * characters or more, since a shorter one is a word or a number, and the same
 * in each part of a broken one but the last. It is looked for at its first
 * sign alone, so a text of many short runs takes no longer.
 */
const BASE64_RUNS = ["A-Za-z0-9+/", "A-Za-z0-9_-"].map((signs) => new RegExp(`(?<![${signs}])[${signs}]{40,}(?:${BREAK}[${signs}]{40,})*(?:${BREAK}[${signs}]+)?`, "gu"));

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

/** Whether a file, whose text is `text`, is a picture, or a document or an archive that may hold one, by how it starts. */
function isPicture(file: Buffer, text: string): boolean {
  const start = file.toString("latin1", 0, 4);
  return SIGNATURES.some((signature) => start.startsWith(signature)) || isSvgDocument(text);
}

const isListed = (file: Buffer, listed: ReadonlySet<string>) => listed.has(createHash("sha256").update(file).digest("hex"));

/** The files that a text holds in base64: each one of a data: URL, and each long run that is a picture or one of the listed files, since most are a hash, a key or a token. */
function embeddedIn(text: string, listed: ReadonlySet<string>): Buffer[] {
  const inUrls = new Set([...text.matchAll(/;base64,([a-z0-9+/]+)/giu)].map(([, base64 = ""]) => base64));
  // Each run whole, and each of its parts: the last may be a word that follows the file.
  const runs = BASE64_RUNS.flatMap((run) => [...text.matchAll(run)]).flatMap(([found]) => {
    const parts = found.split(new RegExp(BREAK, "u"));
    return [parts.join(""), ...parts];
  });
  return [...new Set([...inUrls, ...runs])].flatMap((base64) => {
    const file = Buffer.from(base64, "base64");
    return inUrls.has(base64) || isPicture(file, file.toString("utf8")) || isListed(file, listed) ? [file] : [];
  });
}

/** Why the file at `path` may be a brand's logo, or none. A test gives its own list. */
export function logoFileProblem(path: string, file: Buffer, listed: ReadonlySet<string> = BANKID_LOGO_FILES): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const text = withoutEscapes(file.toString("utf8"));
  const hasPicture = isPicture(file, text);
  if (HOLDS_A_PICTURE.test(name) || hasPicture) {
    if (BRAND.test(name)) {
      return "its name says that it is a brand's logo";
    }
    if (BRAND.test(path)) {
      return "its folder's name says that it is a brand's logo";
    }
  }
  const isDrawing = isSvgDocument(text);
  const drawings = drawingsIn(text);
  const embedded = embeddedIn(text, listed);
  if (isDrawing && BRAND.test(text)) {
    return "it is a drawing that names a brand";
  }
  if (drawings.some((drawing) => BRAND.test(drawing))) {
    return "it holds a drawing that names a brand";
  }
  if (path !== OWN_TEST && (hasPicture || drawings.length + embedded.length > 0) && (BRAND_ALONE.test(name) || BRAND_LOGO.test(path) || BRAND_LOGO.test(text))) {
    return "it holds a picture, and names a brand's logo";
  }
  if (!NAMES_THE_BLUE.has(path) && BANKID_BLUE.test(text)) {
    return isDrawing ? "it is a drawing in BankID's own blue" : "it holds BankID's own blue";
  }
  if (isListed(file, listed)) {
    return "it is a file of BankID's approved logo files";
  }
  return embedded.map((inIt) => logoFileProblem("", inIt, listed)).find((problem) => problem !== undefined);
}
