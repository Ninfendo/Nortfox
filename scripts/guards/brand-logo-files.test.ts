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
  ])("refuses %s by its name", (path) => {
    expect(logoFileProblem(path, bytes("made up"))).toBe("its name says that it is a brand's logo");
  });

  it.each([
    "deploy/bankid-settings.md",
    ".github/workflows/bankid-test.yml",
    "apps/web/src/bankid/bankid-view.tsx",
    "apps/web/src/login/brand-buttons.browser.test.tsx",
    "packages/i18n/src/catalogue/bankidSv.ts",
    "db/migrations/0013_bankid_oidc.sql",
    "scripts/guards/brand-logo-files.test.ts",
    "apps/web/src/bankid/phone.svg",
    "docs/pineapple.svg",
    "docs/apples.png",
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
    ["another brand's name", drawing("<title>Google</title>")],
  ])("refuses a drawing of any name that names a brand, by %s", (_case, text) => {
    for (const path of ["docs/mark.svg", "docs/mark.txt", "docs/mark"]) {
      expect(logoFileProblem(path, bytes(text)), path).toBe("it is a drawing that names a brand");
    }
  });

  it.each(["#183E4F", "#183e4f", "rgb(24, 62, 79)", "rgb(24 62 79)"])("refuses a drawing in BankID's own blue, %s", (colour) => {
    expect(logoFileProblem("docs/mark.svg", bytes(drawing("", colour)))).toBe("it is a drawing in BankID's own blue");
  });

  it("takes a drawing that names no brand, and code and documents that name one beside a drawing", () => {
    expect(logoFileProblem("docs/mark.svg", bytes(drawing()))).toBeUndefined();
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
  });

  it("holds each value of the list as a SHA-256 in lower-case hex, as the guard reckons one", () => {
    const form = /^[0-9a-f]{64}$/u;
    expect(sha256(bytes("made up"))).toMatch(form);
    expect([...BANKID_LOGO_FILES].filter((value) => !form.test(value))).toEqual([]);
  });
});
