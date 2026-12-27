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

const sha256 = (file: Buffer) => createHash("sha256").update(file).digest("hex");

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

  const named = drawing("<title>BankID</title>");
  const blue = drawing("", "#183e4f");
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

  it.each(["apps/web/src/login/bankid-logo.tsx", "packages/ui/src/components/BankIdLogo.tsx", "apps/web/src/bankid/logo.tsx", "apps/web/src/login/google_logo.ts", "apps/web/src/login/logo-apple.css"])("refuses a drawing in any colour in %s, whose name says that it holds a brand's logo", (path) => {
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
    ["a constant with a picture that is no drawing", () => `const BANKID_LOGO = "data:image/png;base64,${bytes("made up").toString("base64")}";\n`],
  ])("refuses a picture in any colour beside the name of a brand's logo, that of %s", (_case, inFile) => {
    expect(logoFileProblem("apps/web/src/login/button.tsx", bytes(inFile(drawing("", "currentColor"))))).toBe("it holds a picture, and names a brand's logo");
    // The guard's own test, which writes these names beside its made-up drawings.
    expect(logoFileProblem("scripts/guards/brand-logo-files.test.ts", bytes(inFile(drawing("", "currentColor"))))).toBeUndefined();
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
  });

  it("takes a drawing that names no brand, and code and documents that name one beside a drawing", () => {
    expect(logoFileProblem("docs/mark.svg", bytes(drawing()))).toBeUndefined();
    expect(logoFileProblem("scripts/a.test.ts", bytes(`// BankID's button.\nconst END = "</svg>";`))).toBeUndefined();
    expect(logoFileProblem("apps/web/src/shared/qr-code.tsx", bytes(`// BankID's code.\nexport const x = ${drawing()};`))).toBeUndefined();
    expect(logoFileProblem("docs/design/screens/login.md", bytes(`The BankID logo is #183E4F: \`${drawing()}\``))).toBeUndefined();
  });

  it("refuses a file of BankID's own by its SHA-256, whatever its name", () => {
    // A made-up file stands for one of BankID's, whose values the list holds once they are given.
    const file = bytes(drawing("<!-- made up -->"));
    const listed = new Set([sha256(file)]);
    expect(logoFileProblem("docs/mark.bin", file, listed)).toBe("it is a file of BankID's approved logo files");
    expect(logoFileProblem("docs/mark.bin", file)).toBeUndefined();
    expect(logoFileProblem("docs/mark.bin", bytes(drawing("<!-- another -->")), listed)).toBeUndefined();
    // Also one that another file holds, such as a picture in a test.
    expect(logoFileProblem("apps/web/test/picture.ts", bytes(`const PICTURE = "data:image/png;base64,${file.toString("base64")}";`), listed)).toBe("it is a file of BankID's approved logo files");
  });

  it("holds each value of the list as a SHA-256 in lower-case hex, as the guard reckons one", () => {
    const form = /^[0-9a-f]{64}$/u;
    expect(sha256(bytes("made up"))).toMatch(form);
    expect([...BANKID_LOGO_FILES].filter((value) => !form.test(value))).toEqual([]);
  });
});
