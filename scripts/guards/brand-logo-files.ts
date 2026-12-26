// SPDX-License-Identifier: AGPL-3.0-only

// No brand's logo file is in the repository, in any form, a test's among
// them (docs/design/screens/login.md, section 2; issue #153, section 9): each
// install adds the files that each brand lets it use. BankID lets only a
// party with a BankID agreement show its logo. The guard refuses a file
//
// - whose name holds one of the four brands of the sign-in buttons and whose
//   ending is an image's, a drawing's, a document's or an archive's;
// - that is an SVG document, whatever its name, and names one of them or is
//   drawn in BankID's own blue;
// - whose SHA-256 is that of one of BankID's approved logo files.
//
// Code, texts and settings may name a brand, and so may their files' names.

import { createHash } from "node:crypto";

/**
 * The SHA-256 of each file in BankID's approved logo zip
 * (https://cdn.bankid.com/images/bankid_masterbrand_v2.zip), and of the zip
 * itself, in lower-case hex. It is empty: no agent fetches a file from
 * BankID, so the owner gives the values, and until then the other two forms
 * hold alone. No file of the zip is ever kept.
 */
export const BANKID_LOGO_FILES: ReadonlySet<string> = new Set<string>();

/** The endings of the files that may hold a picture: images, drawings, documents and archives. */
const HOLDS_A_PICTURE = /\.(?:svgz?|png|jpe?g|jfif|gif|webp|avif|ico|icns|bmp|tiff?|heic|pdf|ai|eps|ps|psd|sketch|fig|xd|zip|7z|rar|tar|tgz|gz|bz2|xz|zst)$/iu;

/** The four brands. A longer word, such as pineapple, names none, nor does the name that iOS gives an install's own icon, apple-touch-icon. */
const BRAND = /bank[-_ ]?id|(?<!\p{L})(?:google|microsoft|apple(?!\p{L}|-touch-icon))/iu;

/** An SVG document: its root is <svg>, after the declaration, comments and DOCTYPE that may stand before it. */
const DRAWING = /^\uFEFF?(?:\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype[^[>]*(?:\[[\s\S]*?\][^>]*)?>)*<svg[\s/>]/iu;

/** BankID's own blue, as an SVG writes it. */
const BANKID_BLUE = /#183e4f|rgb\(\s*24[\s,]+62[\s,]+79\s*\)/iu;

/** Why the file at `path` may be a brand's logo, or none. A test gives its own list. */
export function logoFileProblem(path: string, file: Buffer, listed: ReadonlySet<string> = BANKID_LOGO_FILES): string | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (HOLDS_A_PICTURE.test(name) && BRAND.test(name)) {
    return "its name says that it is a brand's logo";
  }
  const text = file.toString("utf8");
  if (DRAWING.test(text)) {
    if (BRAND.test(text)) {
      return "it is a drawing that names a brand";
    }
    if (BANKID_BLUE.test(text)) {
      return "it is a drawing in BankID's own blue";
    }
  }
  return listed.has(createHash("sha256").update(file).digest("hex")) ? "it is a file of BankID's approved logo files" : undefined;
}
