// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gitText, nulList } from "../names/git.ts";
import { BANKID_LOGO_FILES, logoFileProblem } from "./brand-logo-files.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const tracked = nulList(gitText(ROOT, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));

/** The bytes of a made-up file. */
const bytes = (text: string) => Buffer.from(text, "utf8");

/** A made-up drawing: a square, in `colour`, with `extra` in it. */
const drawing = (extra = "", colour = "#3a6b5c") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2">${extra}<rect width="2" height="2" fill="${colour}"/></svg>`;

/** Made-up bytes that follow a file's signature. */
const MADE_UP = Buffer.from(Array.from({ length: 60 }, (_, index) => (index * 37) % 251));

/** The signature of a PNG, and then made-up bytes. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), MADE_UP]);

const sha256 = (file: Buffer) => createHash("sha256").update(file).digest("hex");

/** Two drawings that the guard refuses wherever they stand. */
const named = drawing("<title>BankID</title>");
const blue = drawing("", "#183e4f");

describe("the repository", () => {
  it("holds no brand's logo file: each install adds its own (docs/design/screens/login.md, section 2)", () => {
    expect(tracked.length).toBeGreaterThan(100);
    const problems = tracked.flatMap((path) => {
      // A file that the working tree has lost, or a folder of another repository, has no bytes to read.
      const file = statSync(`${ROOT}/${path}`, { throwIfNoEntry: false })?.isFile() === true ? readFileSync(`${ROOT}/${path}`) : Buffer.alloc(0);
      const problem = logoFileProblem(path, file);
      return problem === undefined ? [] : [`${path}: ${problem}`];
    });
    expect(problems).toEqual([]);
  });
});

describe("the guard of the logo files", () => {
  it.each([
    "bankid.svg",
    "deploy/brand-logos/bankid.svg",
    "BankID_logo.svg",
    "bankid_LOGO.SVG",
    "BANKID_LOGO_WHITE.svg",
    "apps/web/test/bankid.png",
    "bankid@2x.webp",
    "docs/bank-id.jpeg",
    "docs/bank_id logo.pdf",
    "logos/BankID_logo_black.eps",
    "logos/BankID.ai",
    "bankid_masterbrand_v2.zip",
    "BankID_MasterBrand/BankID_logo_neg.svg",
    "bankid.svgz",
    "bankid.tar.gz",
    "google.svg",
    "google-g.png",
    "microsoft.svg",
    "apple.svg",
    "apple-logo.png",
    "AppleLogo.svg",
    "GoogleLogo.svg",
    "googleg.svg",
    "MicrosoftLogo.png",
  ])("refuses %s by its name", (path) => {
    expect(logoFileProblem(path, bytes("made up"))).toBe("its name says that it is a brand's logo");
  });

  it.each([
    "apps/web/test/brand-logos/bankid/logo.png",
    "docs/BankID/neg.svg",
    "docs/google/g.webp",
    "logos/apple/black.svg",
    // The folder of the login page's BankID view, which holds code alone.
    "apps/web/src/bankid/logo.png",
    "apps/web/src/bankid/logo.svg",
    "apps/web/src/bankid/pictures/white.webp",
  ])("refuses %s by its folder's name", (path) => {
    expect(logoFileProblem(path, bytes("made up"))).toBe("its folder's name says that it is a brand's logo");
  });

  it.each([
    ["a drawing", bytes(drawing())],
    ["a drawing with a declaration", bytes(`<?xml version="1.0"?>\n${drawing()}`)],
    ["a PNG", PNG],
  ])("refuses %s in a path that names a brand, whatever its ending", (_what, file) => {
    for (const path of ["docs/bankid.svg.txt", "apps/server/test/fixtures/bankid", "docs/google-g.bin"]) {
      expect(logoFileProblem(path, file), path).toBe("its name says that it is a brand's logo");
    }
    expect(logoFileProblem("apps/server/test/fixtures/bankid/white", file)).toBe("its folder's name says that it is a brand's logo");
    expect(logoFileProblem("docs/mark.txt", file)).toBeUndefined();
  });

  it.each([
    "deploy/bankid-settings.md",
    ".github/workflows/bankid-test.yml",
    "apps/web/src/bankid/bankid-view.tsx",
    "apps/web/src/login/brand-buttons.browser.test.tsx",
    "packages/i18n/src/catalogue/bankidSv.ts",
    "db/migrations/0013_bankid_oidc.sql",
    "scripts/guards/brand-logo-files.test.ts",
    "docs/pineapple.svg",
    "docs/apples.png",
    "docs/apples/basket.png",
    "apps/web/public/apple-touch-icon.png",
    "apps/web/public/favicon.svg",
  ])("takes %s, which is no picture of a brand by its name", (path) => {
    expect(logoFileProblem(path, bytes("made up"))).toBeUndefined();
  });

  it.each([
    ["its text", drawing("<title>BankID</title>")],
    ["an id", drawing('<g id="bankid_logo"/>')],
    ["a comment before the root", `<?xml version="1.0" encoding="utf-8"?>\n<!-- The logo of BankID -->\n${drawing()}`],
    ["a DOCTYPE's name", `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n${drawing("<desc>Bank ID</desc>")}`],
    ["a byte order mark before it", `\uFEFF${drawing("<title>bankid</title>")}`],
    ["white space and a comment before the root", `\n\n${" ".repeat(40)}<!-- BankID -->\n${drawing()}`],
    ["a comment after a DOCTYPE with entities", `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [\n<!ENTITY ns_svg "http://www.w3.org/2000/svg">\n<!ENTITY end "]">\n]>\n<!-- BankID -->\n${drawing()}`],
    ["another brand's name", drawing("<title>Google</title>")],
  ])("refuses a drawing of any name that names a brand, by %s", (_case, text) => {
    for (const path of ["docs/mark.svg", "docs/mark.txt", "docs/mark"]) {
      expect(logoFileProblem(path, bytes(text)), path).toBe("it is a drawing that names a brand");
    }
  });

  it.each(["#183E4F", "#183e4f", "rgb(24, 62, 79)", "rgb(24 62 79)"])("refuses a drawing in BankID's own blue, %s", (colour) => {
    expect(logoFileProblem("docs/mark.svg", bytes(drawing("", colour)))).toBe("it is a drawing in BankID's own blue");
  });

  it.each([
    ["a component of the web app", (svg: string) => `// The button's picture.\nexport const Logo = () => (\n  ${svg}\n);\n`],
    ["a text in a test", (svg: string) => `const LOGO = '${svg}';\n`],
    ["a page's own markup, after another drawing", (svg: string) => `<!doctype html><body><svg/>${drawing()}<p>Made up</p>${svg}</body>`],
    ["a drawing around another one", (svg: string) => `const LOGO = '${svg.replace("</svg>", `${drawing()}</svg>`)}';\n`],
    ["a drawing in another one", (svg: string) => `const LOGO = '${drawing(svg)}';\n`],
    ["a data: URL of a style sheet", (svg: string) => `.logo { background: url("data:image/svg+xml,${encodeURIComponent(svg)}"); }\n`],
    ["a data: URL in base64", (svg: string) => `.logo { background: url(data:image/svg+xml;base64,${bytes(svg).toString("base64")}); }\n`],
  ])("refuses a file that holds %s, when it names a brand or is in BankID's own blue", (_case, inFile) => {
    for (const path of ["apps/web/src/login/bankid-button.tsx", "apps/server/test/logo.ts", "apps/web/src/logo.css"]) {
      expect(logoFileProblem(path, bytes(inFile(named))), path).toMatch(/^it (?:is|holds) a drawing that names a brand$/u);
      expect(logoFileProblem(path, bytes(inFile(blue))), path).toMatch(/^it (?:is a drawing in|holds) BankID's own blue$/u);
      expect(logoFileProblem(path, bytes(inFile(drawing()))), path).toBeUndefined();
    }
  });

  it.each([
    "apps/web/src/login/bankid-logo.tsx",
    "packages/ui/src/components/BankIdLogo.tsx",
    "apps/web/src/bankid/logo.tsx",
    "apps/web/src/login/google_logo.ts",
    "apps/web/src/login/logo-apple.css",
    // The other words for a logo.
    "packages/ui/src/brands/BankIdIcon.tsx",
    "packages/ui/src/brands/bankid-mark.tsx",
    "packages/ui/src/brands/bankid_wordmark.tsx",
    "packages/ui/src/brands/google-symbol.ts",
    "packages/ui/src/brands/AppleGlyph.tsx",
    "packages/ui/src/brands/microsoft-emblem.tsx",
    "apps/web/src/login/bankid-picture.tsx",
    "apps/web/src/login/imageGoogle.ts",
    "apps/web/src/login/bankid-img.ts",
    "apps/web/test/bankid-svg.ts",
    "apps/web/test/bankid-png.ts",
    "apps/web/src/bankid/icon.tsx",
    // The brand's name alone.
    "packages/ui/src/brands/bankid.tsx",
    "packages/ui/src/brands/BankID.tsx",
    "packages/ui/src/brands/bank-id.css",
    "packages/ui/src/brands/google.tsx",
    "packages/ui/src/brands/microsoft.ts",
    "packages/ui/src/brands/apple.ts",
  ])("refuses a drawing in any colour in %s, whose name says that it holds a brand's logo", (path) => {
    for (const colour of ["#fff", "black", "currentColor"]) {
      expect(logoFileProblem(path, bytes(`export const Picture = () => (\n  ${drawing("", colour)}\n);\n`)), colour).toBe("it holds a picture, and names a brand's logo");
    }
    expect(logoFileProblem(path, bytes("export const HEIGHT = 24;\n"))).toBeUndefined();
  });

  it.each([
    ["a component", (picture: string) => `export const BankIdLogo = () => ${picture};\n`],
    ["a constant", (picture: string) => `export const BANKID_LOGO = '${picture}';\n`],
    ["a constant whose name has the brand last", (picture: string) => `const logoGoogle = '${picture}';\n`],
    ["a class of a style sheet", (picture: string) => `.microsoft-logo { background: url("data:image/svg+xml,${encodeURIComponent(picture)}"); }\n`],
    ["a class with a picture in base64", (picture: string) => `.apple-logo { background: url(data:image/svg+xml;base64,${bytes(picture).toString("base64")}); }\n`],
    ["an icon's component", (picture: string) => `export const BankIdIcon = () => ${picture};\n`],
    ["a mark's component", (picture: string) => `export function BankIdMark() {\n  return ${picture};\n}\n`],
    ["an icon's class", (picture: string) => `.icon-google { background: url("data:image/svg+xml,${encodeURIComponent(picture)}"); }\n`],
    ["a constant for a drawing", (picture: string) => `const svgApple = '${picture}';\n`],
    ["a constant with a picture that is no drawing", () => `const BANKID_LOGO = "data:image/png;base64,${bytes("made up").toString("base64")}";\n`],
  ])("refuses a picture in any colour beside the name of a brand's logo, that of %s", (_case, inFile) => {
    expect(logoFileProblem("apps/web/src/login/button.tsx", bytes(inFile(drawing("", "currentColor"))))).toBe("it holds a picture, and names a brand's logo");
    // The guard's own test, which writes these names beside its made-up drawings.
    expect(logoFileProblem("scripts/guards/brand-logo-files.test.ts", bytes(inFile(drawing("", "currentColor"))))).toBeUndefined();
  });

  describe("reads a picture in base64 that is in no data: URL", () => {
    /** The ways that code and texts hold a file in base64. */
    const HELD: readonly (readonly [string, (base64: string) => string])[] = [
      ["a buffer of a test", (base64) => `export const PICTURE = Buffer.from("${base64}", "base64");\n`],
      ["a buffer in base64url", (base64) => `export const PICTURE = Buffer.from("${base64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}", "base64url");\n`],
      ["a value of a settings file", (base64) => `picture: ${base64}\nheight: 24\n`],
      ["a text on lines of 76", (base64) => `cat > made-up <<'EOF'\n\n--\n${linesOf(base64).join("\n")}\n--\n`],
      ["strings that + puts together", (base64) => `const PICTURE =\n  ${linesOf(base64).map((line) => `"${line}"`).join(" +\n  ")};\n`],
      ["strings with escaped line breaks", (base64) => `{ "picture": "${linesOf(base64).join("\\n")}" }\n`],
    ];
    const linesOf = (base64: string) => base64.match(/.{1,76}/gu) ?? [];
    const path = "apps/server/test/pictures.ts";

    it.each(HELD)("that %s holds: one that names a brand, one in BankID's own blue, and one of the listed files", (_what, inFile) => {
      const held = (file: Buffer) => bytes(inFile(file.toString("base64")));
      expect(logoFileProblem(path, held(bytes(named)))).toBe("it is a drawing that names a brand");
      expect(logoFileProblem(path, held(bytes(blue)))).toBe("it is a drawing in BankID's own blue");
      // A made-up file of no kind that the guard knows: long enough for four lines, with no padding that ends it, and with the signs that base64 and base64url write in two ways.
      const file = Buffer.from(Array.from({ length: 180 }, (_, index) => (index * 41) % 256));
      expect(file.toString("base64")).toMatch(/^[^=]*\+[^=]*\/[^=]*$/u);
      expect(logoFileProblem(path, held(file), new Set([sha256(file)]))).toBe("it is a file of BankID's approved logo files");
      expect(logoFileProblem(path, held(file))).toBeUndefined();
      expect(logoFileProblem(path, held(bytes(drawing())))).toBeUndefined();
    });

    it.each([
      ["a drawing", bytes(drawing("", "#fff"))],
      ["a PNG", PNG],
      ["a JPEG", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), MADE_UP])],
      ["a GIF", Buffer.concat([bytes("GIF89a"), MADE_UP])],
      ["a WebP", Buffer.concat([bytes("RIFF"), Buffer.from([0x40, 0, 0, 0]), bytes("WEBP"), MADE_UP])],
      ["a PDF", Buffer.concat([bytes("%PDF-1.7\n"), MADE_UP])],
      ["an EPS", Buffer.concat([bytes("%!PS-Adobe-3.0 EPSF-3.0\n"), MADE_UP])],
      ["a ZIP", Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), MADE_UP])],
      ["a drawing in gzip", Buffer.concat([Buffer.from([0x1f, 0x8b, 8]), MADE_UP])],
    ])("beside the name of a brand's logo: %s", (_what, file) => {
      const base64 = file.toString("base64");
      expect(logoFileProblem(path, bytes(`export const BANKID_LOGO = Buffer.from("${base64}", "base64");\n`))).toBe("it holds a picture, and names a brand's logo");
      expect(logoFileProblem("apps/server/test/bankid-logo.ts", bytes(`export const PICTURE = "${base64}";\n`))).toBe("it holds a picture, and names a brand's logo");
      expect(logoFileProblem(path, bytes(`export const PICTURE = "${base64}";\n`))).toBeUndefined();
    });

    it("and takes another long value beside the name of a brand's logo: a hash, a token and a word", () => {
      for (const value of [createHash("sha512").update("made up").digest("base64"), sha256(MADE_UP), "a".repeat(200), bytes("A made-up text that is long enough to be a file.").toString("base64")]) {
        expect(logoFileProblem(path, bytes(`const BANKID_LOGO = "${value}";\n`)), value).toBeUndefined();
      }
    });
  });

  it("refuses an archive of any name whose own list of files names a brand's logo", () => {
    const zip = (entry: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), MADE_UP, bytes(entry)]);
    expect(logoFileProblem("docs/pictures.bin", zip("BankID_logo.svg"))).toBe("it holds a picture, and names a brand's logo");
    expect(logoFileProblem("docs/pictures.bin", zip("mark.svg"))).toBeUndefined();
  });

  it.each(["apps/web/test/bankid.b64", "apps/web/test/bankid.txt", "apps/web/test/bankid", "apps/web/test/bankid-png.ts", "apps/web/test/google.json"])("refuses a picture that %s holds in base64", (path) => {
    for (const picture of [PNG, bytes(drawing("", "#fff"))]) {
      const base64 = picture.toString("base64");
      for (const text of [base64, `export const PICTURE = "data:image/png;base64,${base64}";\n`]) {
        expect(logoFileProblem(path, bytes(text))).toBe("it holds a picture, and names a brand's logo");
        expect(logoFileProblem("apps/web/test/mark.txt", bytes(text))).toBeUndefined();
      }
    }
    // The same names with no picture, such as a made-up server of a test.
    expect(logoFileProblem(path, bytes("made up"))).toBeUndefined();
  });

  it("takes a drawing in a file whose name has a brand beside a word that is none for a logo", () => {
    for (const path of ["apps/web/src/bankid/bankid-view.tsx", "apps/web/src/login/bankid-button.tsx", "apps/web/src/login/with-google.tsx", "apps/web/src/login/brand-buttons.browser.test.tsx", "packages/ui/src/brands/pineapple.tsx", "packages/ui/src/brands/apples.tsx"]) {
      expect(logoFileProblem(path, bytes(`export const Arrow = () => ${drawing("", "currentColor")};\n`)), path).toBeUndefined();
    }
  });

  it("takes the name of a brand's logo with no picture beside it, and a picture beside a logo of no brand", () => {
    expect(logoFileProblem("apps/web/src/login/sign-in-buttons.tsx", bytes('const bankIdLogo = "/brand-logos/bankid.svg";'))).toBeUndefined();
    expect(logoFileProblem("packages/ui/src/components/logo.tsx", bytes(`export const PineappleLogo = () => ${drawing()};`))).toBeUndefined();
  });

  it.each([
    ["signs of white space", " "],
    ["empty lines", "\n"],
    ["comments", "<!-- made up -->"],
    ["declarations", "<?made up?>"],
    ["DOCTYPEs", "<!DOCTYPE svg [ ]>"],
    ["comments that never end", "<!--"],
  ])("reads a text that starts with many %s at once", (_what, part) => {
    // An expression that tries every way to split them takes twice as long for each one more: seconds for 27, so the test ends there and does not hang.
    for (const times of [20, 24, 27, 1_000]) {
      const file = bytes(`${part.repeat(times)}Made-up text of a licence.`);
      const since = performance.now();
      expect(logoFileProblem("docs/licence.txt", file)).toBeUndefined();
      expect(performance.now() - since, `${String(times)} of them`).toBeLessThan(1_000);
    }
  });

  it("refuses BankID's own blue in any file, but where the brand's rules and this guard name it", () => {
    for (const text of ["fill-[#183E4F]", ".logo { color: rgb(24 62 79); }", "url('data:image/svg+xml,%3Cpath fill=%22%23183e4f%22/%3E')"]) {
      expect(logoFileProblem("apps/web/src/index.css", bytes(text)), text).toBe("it holds BankID's own blue");
      for (const path of ["docs/design/screens/login.md", "scripts/guards/brand-logo-files.ts", "scripts/guards/brand-logo-files.test.ts"]) {
        expect(logoFileProblem(path, bytes(text)), path).toBeUndefined();
      }
    }
    expect(logoFileProblem("docs/design/screens/login.md", bytes(named))).toBe("it is a drawing that names a brand");
  });

  it("takes a drawing whose fonts or addresses hold a brand's name for something else", () => {
    expect(logoFileProblem("docs/diagram.svg", bytes(drawing('<text font-family="-apple-system, Segoe UI, sans-serif">Made up</text>')))).toBeUndefined();
    expect(logoFileProblem("docs/diagram.svg", bytes(drawing("<!-- fonts.googleapis.com -->")))).toBeUndefined();
    // The whole stack of system fonts, as style sheets often have it.
    expect(logoFileProblem("docs/diagram.svg", bytes(drawing("<text font-family=\"-apple-system, 'Segoe UI', sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji'\">Made up</text>")))).toBeUndefined();
    // What a drawing program writes of itself in each of its files.
    const exported = drawing().replace(" viewBox", ' xmlns:v="http://schemas.microsoft.com/visio/2003/SVGExtensions/" viewBox');
    expect(logoFileProblem("docs/diagram.svg", bytes(`<!-- Generated by Microsoft Visio, SVG Export diagram.svg Page-1 -->\n${exported}`))).toBeUndefined();
    // The brand's name beside these is a name still.
    for (const name of ["Apple", "Microsoft", "Apple logo", "Google"]) {
      expect(logoFileProblem("docs/diagram.svg", bytes(exported.replace("<rect", `<title>${name}</title><rect font-family="'Apple Color Emoji'"`))), name).toBe("it is a drawing that names a brand");
    }
  });

  it("takes a drawing that names no brand, and code and documents that name one beside a drawing", () => {
    expect(logoFileProblem("docs/mark.svg", bytes(drawing()))).toBeUndefined();
    expect(logoFileProblem("scripts/a.test.ts", bytes(`// BankID's button.\nconst END = "</svg>";`))).toBeUndefined();
    expect(logoFileProblem("apps/web/src/shared/qr-code.tsx", bytes(`// BankID's code.\nexport const x = ${drawing()};`))).toBeUndefined();
    expect(logoFileProblem("docs/design/screens/login.md", bytes(`The BankID logo is #183E4F: \`${drawing()}\``))).toBeUndefined();
  });

  it("refuses a file of BankID's own by its SHA-256, whatever its name", () => {
    // A made-up file stands for one of BankID's: the guard's own list is empty, by the owner's choice.
    const file = bytes(drawing("<!-- made up -->"));
    const listed = new Set([sha256(file)]);
    expect(logoFileProblem("docs/mark.bin", file, listed)).toBe("it is a file of BankID's approved logo files");
    expect(logoFileProblem("docs/mark.bin", file)).toBeUndefined();
    expect(logoFileProblem("docs/mark.bin", bytes(drawing("<!-- another -->")), listed)).toBeUndefined();
    // Also one that another file holds, such as a picture in a test.
    expect(logoFileProblem("apps/web/test/picture.ts", bytes(`const PICTURE = "data:image/png;base64,${file.toString("base64")}";`), listed)).toBe("it is a file of BankID's approved logo files");
  });

  it("reads a long text of one run, and one of many short lines, at once", () => {
    for (const text of ["a".repeat(2_000_000), `${"a".repeat(39)}\n`.repeat(50_000), `"${" ".repeat(200_000)}`, `"${"a".repeat(39)}" + `.repeat(50_000)]) {
      const since = performance.now();
      expect(logoFileProblem("docs/licence.txt", bytes(text))).toBeUndefined();
      expect(performance.now() - since, text.slice(0, 50)).toBeLessThan(2_000);
    }
  });

  it("holds each value of the list as a SHA-256 in lower-case hex, as the guard reckons one", () => {
    const form = /^[0-9a-f]{64}$/u;
    expect(sha256(bytes("made up"))).toMatch(form);
    expect([...BANKID_LOGO_FILES].filter((value) => !form.test(value))).toEqual([]);
  });
});
