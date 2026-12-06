// SPDX-License-Identifier: AGPL-3.0-only

// The brand logo files that an install adds (plan 2.14, D51, logo policy A):
// the repository holds none, so every SVG text here is made up. Each file
// must be an SVG document of at most 64 KB in UTF-8, whose XML declaration
// names no other encoding, with only the elements of a still picture, no
// control character that XML does not allow, no script, no event
// attribute, no DOCTYPE or entity, and no reference outside the file. The check reads the text, with no XML parser, so it also refuses the spellings
// that an SVG or CSS reader decodes into one of those. The shapes that the
// brands' own files use pass: an XML declaration and a comment before the
// root, a <style> with class rules, xmlns:xlink, a foreignObject with an
// xhtml xmlns, data-* attributes that hold character references, and
// url(#id). A file that fails stops the start, with its path and the reason.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LOGO_MAX_BYTES, brandLogosOf, logoProblem } from "./brand-logos.ts";

const SVG = 'xmlns="http://www.w3.org/2000/svg"';

/** Why a file with a comment, a CDATA section or an element inside a <style> element fails. */
const STYLE_MARKUP = "it holds a comment, a CDATA section or an element inside a <style> element";

/** A made-up logo: a square in a made-up colour. */
const PLAIN = `<svg ${SVG} viewBox="0 0 20 20"><rect width="20" height="20" fill="#3a6b5c"/></svg>`;

/** Made-up SVG text with the shapes of the brands' own files. */
const BRAND_SHAPES = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<!-- A made-up logo for the check's test. -->",
  `<svg ${SVG} xmlns:xlink="http://www.w3.org/1999/xlink" width="21" height="21" viewBox="0 0 21 21">`,
  "<defs>",
  '<linearGradient id="fade"><stop offset="0" stop-color="#2d5f8a"/><stop offset="1" stop-color="#8fb6d4"/></linearGradient>',
  '<clipPath id="cut"><rect width="21" height="21"/></clipPath>',
  "<style>.part { fill: #4a7d3b; } .edge { stroke: url(#fade); stroke-width: 1px; }</style>",
  "</defs>",
  '<g clip-path="url(#cut)" data-name="layer &#34;one&#34;" data-note=\'shape &#x22;two&#x22;\'>',
  '<rect class="part" x="1" y="1" width="9" height="9"/>',
  '<use xlink:href="#corner" href="#corner"/>',
  '<path id="corner" class="edge" d="M11 1h9v9h-9z" style="fill: url(\'#fade\')"/>',
  "</g>",
  '<foreignObject width="21" height="21"><div xmlns="http://www.w3.org/1999/xhtml" class="part"></div></foreignObject>',
  "</svg>",
].join("\n");

describe("logoProblem", () => {
  it("passes a made-up SVG, and made-up text with the shapes of the brands' own files", () => {
    expect(logoProblem(PLAIN)).toBeUndefined();
    expect(logoProblem(BRAND_SHAPES)).toBeUndefined();
    expect(logoProblem(`\n  ${PLAIN}\n`)).toBeUndefined();
    expect(logoProblem(`<svg ${SVG}/>`)).toBeUndefined();
  });

  it("passes the elements of a still picture, and a comment that names another", () => {
    const still = [
      `<svg ${SVG} viewBox="0 0 40 40">`,
      "<!-- No <set> or <iframe> runs in a comment. -->",
      "<title>Made up</title><desc>A made-up logo.</desc><metadata/>",
      '<defs><symbol id="dot"><circle r="2"/></symbol><marker id="tip"><polygon points="0,0 2,1 0,2"/></marker>',
      '<pattern id="grid" width="4" height="4"><line x2="4"/><polyline points="0,0 1,1"/></pattern>',
      '<radialGradient id="glow"><stop offset="0"/></radialGradient><mask id="hole"><ellipse rx="3" ry="2"/></mask>',
      '<filter id="soft"><feGaussianBlur stdDeviation="1"/><feOffset dx="1"/><feFlood flood-color="#3a6b5c"/><feComposite in2="SourceGraphic"/>',
      '<feMerge><feMergeNode in="SourceGraphic"/></feMerge><feColorMatrix type="saturate"/><feBlend mode="multiply"/><feDropShadow dx="1"/></filter></defs>',
      '<g filter="url(#soft)" mask="url(#hole)"><use href="#dot"/><path d="M0 0h4" marker-end="url(#tip)"/><rect fill="url(#grid)"/></g>',
      '<text x="1" y="9">NF<tspan dx="1">X</tspan></text><svg x="20"><rect width="9" height="9" fill="url(#glow)"/></svg>',
      "<text><![CDATA[A CDATA section holds <set> and <!-- as text.]]></text>",
      '<foreignObject width="9" height="9"><div xmlns="http://www.w3.org/1999/xhtml"><span></span></div></foreignObject>',
      "</svg>",
    ].join("\n");
    expect(logoProblem(still)).toBeUndefined();
  });

  const refused: readonly (readonly [string, string, string])[] = [
    ["a script", `<svg ${SVG}><script>alert(1)</script></svg>`, "it holds a script"],
    ["a script in capitals", `<svg ${SVG}><SCRIPT>alert(1)</SCRIPT></svg>`, "it holds a script"],
    ["a prefixed element name", '<svg xmlns="http://www.w3.org/2000/svg"><s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script></svg>', "it holds an element with a prefixed name"],
    ["an event attribute", `<svg ${SVG} onload="alert(1)"><rect/></svg>`, "it holds an event attribute"],
    ["an event attribute in capitals", `<svg ${SVG}><rect ONCLICK="alert(1)"/></svg>`, "it holds an event attribute"],
    ["an href outside the file", `<svg ${SVG}><a href="https://example.org/x"><rect/></a></svg>`, "it refers to something outside the file"],
    ["an xlink:href outside the file", `<svg ${SVG}><use xlink:href="other.svg#x"/></svg>`, "it refers to something outside the file"],
    ["a src outside the file", `<svg ${SVG}><foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="https://example.org/x.png"/></foreignObject></svg>`, "it refers to something outside the file"],
    ["a data attribute outside the file", `<svg ${SVG}><foreignObject><object xmlns="http://www.w3.org/1999/xhtml" data="https://example.org/x"/></foreignObject></svg>`, "it refers to something outside the file"],
    ["an empty href", `<svg ${SVG}><use href=""/></svg>`, "it refers to something outside the file"],
    ["a url() outside the file", `<svg ${SVG}><rect fill="url(https://example.org/x)"/></svg>`, "it refers to something outside the file"],
    ["a quoted url() outside the file", `<svg ${SVG}><style>.a { fill: URL( "//example.org/x" ); }</style></svg>`, "it refers to something outside the file"],
    ["a CSS function that loads a file", `<svg ${SVG}><style>.a { cursor: image-set("https://example.org/x.png" 1x); }</style></svg>`, "it refers to something outside the file"],
    ["an @import", `<svg ${SVG}><style>@import "https://example.org/x.css";</style></svg>`, "it holds an @import"],
    ["a DOCTYPE", `<!DOCTYPE svg><svg ${SVG}/>`, "it holds a DOCTYPE or an entity"],
    ["an entity", `<!DOCTYPE svg [<!ENTITY x "y">]><svg ${SVG}>&x;</svg>`, "it holds a DOCTYPE or an entity"],
    ["a processing instruction after the declaration", `<?xml version="1.0"?><?xml-stylesheet href="https://example.org/x.css"?><svg ${SVG}/>`, "it holds a processing instruction"],
    ["no <svg> root", "<html><body></body></html>", "it is no SVG document: its root is not <svg>"],
    ["text before the root", `logo ${PLAIN}`, "it is no SVG document: its root is not <svg>"],
    ["a root whose name only starts with svg", `<svgx ${SVG}/>`, "it is no SVG document: its root is not <svg>"],
    ["an escape in a <style> element", `<svg ${SVG}><style>.a { fill: u\\72l(https://example.org/x); }</style></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["an escape in a style attribute", `<svg ${SVG}><rect style="fill: u\\72l(https://example.org/x)"/></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["an escape in a fill attribute", `<svg ${SVG}><rect fill="u\\72l(https://example.org/x)"/></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["an escaped @import", `<svg ${SVG}><style>@\\69mport "https://example.org/x.css";</style></svg>`, "it holds a backslash, which CSS reads as an escape"],
    ["a character reference in a style attribute", `<svg ${SVG}><rect style="fill: u&#114;l(https://example.org/x)"/></svg>`, "it holds a character reference outside a data-* attribute"],
    ["a character reference in a <style> element", `<svg ${SVG}><style>.a { fill: u&#x72;l(https://example.org/x); }</style></svg>`, "it holds a character reference outside a data-* attribute"],
    ["a comment that splits @import", `<svg ${SVG}><style>@imp<!---->ort "https://example.org/x.css";</style></svg>`, STYLE_MARKUP],
    ["a CDATA section that splits @import", `<svg ${SVG}><style>@imp<![CDATA[ort]]> "https://example.org/x.css";</style></svg>`, STYLE_MARKUP],
    // A browser builds a style sheet from the <style> element's text alone, so an element in it joins the text on each side.
    ["an element that splits @import", `<svg ${SVG}><style>@imp<g/>ort "https://example.org/x.css";</style></svg>`, STYLE_MARKUP],
    ["an element that splits url(", `<svg ${SVG}><style>.a { fill: u<g/>rl(https://example.org/x); }</style></svg>`, STYLE_MARKUP],
    // Text that looks like a data-* attribute, but is no attribute of a start tag, keeps the references in it.
    [
      "a character reference after a data-* look-alike in a <style> element",
      `<svg ${SVG}><style>.z::after { content: 'data-x="'; } .a { fill: u&#114;l(https://example.org/x); } .y::after { content: '"'; }</style></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "an @import with a character reference after a data-* look-alike in an attribute",
      `<svg ${SVG} aria-label='data-x="'><style>@imp&#111;rt 'https://example.org/x.css';</style><rect role='"'/></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "a character reference in a style attribute after a data-* look-alike",
      `<svg ${SVG}><rect aria-label="data-x='" style="fill: u&#114;l(https://example.org/x)" role="'"/></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    // A start tag in a comment or a CDATA section is text, and a quoted value holds no '<', so no look-alike's value runs through real markup.
    [
      "a url( with a character reference in a <style> element between comments that hold a data-* look-alike",
      `<svg ${SVG} viewBox="0 0 9 9"><!-- <g data-x="--><style>.a{fill:u&#114;l(https://example.org/x)}</style><rect class='a' width='9' height='9'/><!--"> --></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "an @import with a character reference in a <style> element between comments that hold a data-* look-alike",
      `<svg ${SVG}><!-- <g data-x="--><style>@imp&#111;rt 'https://example.org/x.css';</style><!--"> --></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "a url( with a character reference in a style attribute between comments that hold a data-* look-alike",
      `<svg ${SVG}><!-- <g data-x="--><rect style='fill: u&#114;l(https://example.org/y)'/><!--"> --></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "a url( with a character reference in a fill attribute between comments that hold a data-* look-alike",
      `<svg ${SVG}><!-- <g data-x="--><rect fill='u&#114;l(https://example.org/z)'/><!--"> --></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "an image-set( with a character reference in a style attribute between comments that hold a data-* look-alike",
      `<svg ${SVG}><!-- <g data-x="--><rect style='fill: imag&#101;-set(https://example.org/q 1x)'/><!--"> --></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "a url( with a character reference in a <style> element between CDATA sections that hold a data-* look-alike",
      `<svg ${SVG}><text><![CDATA[<g data-x="]]></text><style>.a{fill:u&#114;l(https://example.org/x)}</style><rect class='a'/><text><![CDATA[">]]></text></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    [
      "a url( with a character reference in a fill attribute between CDATA sections that hold a data-* look-alike",
      `<svg ${SVG}><text><![CDATA[<g data-x="]]></text><rect fill='u&#114;l(https://example.org/z)'/><text><![CDATA[">]]></text></svg>`,
      "it holds a character reference outside a data-* attribute",
    ],
    // An animation writes an address into an attribute, and an HTML element in a foreignObject loads or leaves.
    ["an animation that sets an href", `<svg ${SVG}><use href="#a"><set attributeName="href" to="https://example.org/x.svg#a"/></use><rect id="a"/></svg>`, "it holds <set>, an element that a logo may not hold"],
    ["an animation of an href's values", `<svg ${SVG}><g><animate attributeName="href" values="https://example.org/"/><rect/></g></svg>`, "it holds <animate>, an element that a logo may not hold"],
    ["a motion along a path", `<svg ${SVG}><rect><animateMotion path="M0 0h9"/></rect></svg>`, "it holds <animateMotion>, an element that a logo may not hold"],
    ["a turning shape", `<svg ${SVG}><rect><animateTransform attributeName="transform" type="rotate" to="90"/></rect></svg>`, "it holds <animateTransform>, an element that a logo may not hold"],
    ["a shape that goes away", `<svg ${SVG}><rect><discard begin="1s"/></rect></svg>`, "it holds <discard>, an element that a logo may not hold"],
    ["a link", `<svg ${SVG}><a href="#a"><rect id="a"/></a></svg>`, "it holds <a>, an element that a logo may not hold"],
    ["an image", `<svg ${SVG}><image href="#a"/></svg>`, "it holds <image>, an element that a logo may not hold"],
    [
      "a frame of HTML whose srcdoc holds a script",
      `<svg ${SVG}><foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe></foreignObject></svg>`,
      "it holds <iframe>, an element that a logo may not hold",
    ],
    [
      "a refresh to another page",
      `<svg ${SVG}><foreignObject><meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=https://example.org/"/></foreignObject></svg>`,
      "it holds <meta>, an element that a logo may not hold",
    ],
    ["an element in capitals that is not on the list", `<svg ${SVG}><SET attributeName="href" to="https://example.org/"/></svg>`, "it holds <SET>, an element that a logo may not hold"],
    // A CDATA section is text: a comment's start or end in one opens or closes no comment.
    [
      "an animation between two CDATA sections that look like a comment",
      `<svg ${SVG}><text><![CDATA[<!--]]></text><filter id="f"><feImage href="#r"><set attributeName="href" to="https://example.org/set.png"/></feImage></filter><rect id="r" filter="url(#f)"/><text><![CDATA[-->]]></text></svg>`,
      "it holds <set>, an element that a logo may not hold",
    ],
    [
      "a frame between two CDATA sections that look like a comment",
      `<svg ${SVG}><text><![CDATA[<!--]]></text><foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe></foreignObject><text><![CDATA[-->]]></text></svg>`,
      "it holds <iframe>, an element that a logo may not hold",
    ],
    // A prefix is any name of XML, not only one in ASCII letters.
    [
      "an feImage's href with a prefix in another alphabet",
      `<svg ${SVG} xmlns:é="http://www.w3.org/1999/xlink"><filter id="f"><feImage é:href="https://example.org/x.png"/></filter><rect filter="url(#f)"/></svg>`,
      "it refers to something outside the file",
    ],
    [
      "a use's href with a prefix that ends in another alphabet",
      `<svg ${SVG} xmlns:aé="http://www.w3.org/1999/xlink"><use aé:href="https://example.org/y.svg#a"/></svg>`,
      "it refers to something outside the file",
    ],
    ["an event attribute with a prefix in another alphabet", `<svg ${SVG} xmlns:é="http://example.org/e"><rect é:onclick="alert(1)"/></svg>`, "it holds an event attribute"],
  ];

  it.each(refused)("refuses %s, with the reason", (_what, text, reason) => {
    expect(logoProblem(text)).toBe(reason);
  });

  // Caddy sends a logo with charset=utf-8, which wins over the XML
  // declaration (deploy/caddy/Caddyfile). A browser that gets the file in
  // another way, with no charset, decodes it with the encoding that the
  // declaration names. In ISO-2022-JP the escape ESC ( B
  // reads as nothing and ESC $ B turns the next bytes into two-byte letters,
  // so the check, which reads UTF-8, would see other words than the browser.
  const ESC = "\u001b";
  const JIS = '<?xml version="1.0" encoding="ISO-2022-JP"?>';
  const OTHER_ENCODING = "its XML declaration names an encoding other than UTF-8";
  const CONTROL = "it holds a control character that XML does not allow";

  it.each([
    ["an escape inside onload", `${JIS}<svg ${SVG} onl${ESC}(Boad="alert(1)"><rect/></svg>`, OTHER_ENCODING],
    ["an escape inside href", `${JIS}<svg ${SVG}><use hr${ESC}(Bef="https://example.org/x.svg#a"/></svg>`, OTHER_ENCODING],
    ["an escape inside @import", `${JIS}<svg ${SVG}><style>@imp${ESC}(Bort "https://example.org/x.css";</style></svg>`, OTHER_ENCODING],
    ["an escape inside url(", `${JIS}<svg ${SVG}><rect fill="u${ESC}(Brl(https://example.org/x)"/></svg>`, OTHER_ENCODING],
    [
      "a comment that only the check sees, around a <set>",
      `${JIS}<svg ${SVG}>${ESC}$B<!--${ESC}(B<use href="#a"><set attributeName="href" to="https://example.org/x.svg#a"/></use>${ESC}$B!-->${ESC}(B<rect id="a"/></svg>`,
      OTHER_ENCODING,
    ],
    ["another encoding in single quotes", `<?xml version='1.0' encoding='windows-1252'?>${PLAIN}`, OTHER_ENCODING],
    ["an encoding inside another word, which a browser still finds", `<?xml version="1.0" xencoding="ISO-2022-JP"?>${PLAIN}`, OTHER_ENCODING],
    ["a second encoding after UTF-8", `<?xml version="1.0" encoding="UTF-8" encoding="ISO-2022-JP"?>${PLAIN}`, OTHER_ENCODING],
    ["an encoding with no quotes", `<?xml version="1.0" encoding=ISO-2022-JP?>${PLAIN}`, OTHER_ENCODING],
    ["an escape with no declaration", `<svg ${SVG}><rect fill="u${ESC}(Brl(https://example.org/x)"/></svg>`, CONTROL],
    ["a NUL", `<svg ${SVG}><desc>\u0000</desc></svg>`, CONTROL],
    ["a form feed", `<svg ${SVG}>\f<rect/></svg>`, CONTROL],
  ])("refuses a file with %s, with the reason", (_what, text, reason) => {
    expect(logoProblem(text)).toBe(reason);
  });

  // U+FEFF and U+1680 are characters of an XML name, so XML reads each as
  // the start of a prefix, but JavaScript's \s takes them for white space.
  // The check reads white space as XML does: space, tab, line feed and
  // carriage return.
  it.each(
    (
      [
        ["U+FEFF", "\uFEFF"],
        ["U+1680", "\u1680"],
      ] as const
    ).flatMap(([code, start]) => [
      [`a <script> whose prefix starts with ${code}`, `<svg ${SVG}><${start}s:script xmlns:${start}s="http://www.w3.org/2000/svg">document.title = "x";</${start}s:script></svg>`],
      [
        `a <set> whose prefix starts with ${code}`,
        `<svg ${SVG}><filter id="f"><feImage href="#r"><${start}s:set xmlns:${start}s="http://www.w3.org/2000/svg" attributeName="href" to="https://example.org/x.png"/></feImage></filter><rect id="r" filter="url(#f)"/></svg>`,
      ],
      [`a <style> whose prefix starts with ${code}`, `<svg ${SVG}><${start}s:style xmlns:${start}s="http://www.w3.org/2000/svg">@imp<!---->ort "https://example.org/x.css";</${start}s:style></svg>`],
      [
        `an <iframe> whose prefix starts with ${code}`,
        `<svg ${SVG}><foreignObject><${start}h:iframe xmlns:${start}h="http://www.w3.org/1999/xhtml" srcdoc="x"/></foreignObject></svg>`,
      ],
    ]),
  )("refuses %s, with the reason", (_what, text) => {
    expect(logoProblem(text)).toBe("it holds an element with a prefixed name");
  });

  // The URL parser drops a space at either end of an address, and a tab or
  // a line end anywhere, and CSS reads only space, tab, line end and form
  // feed as white space in url(. Neither drops a no-break space, U+FEFF or
  // U+1680, as String's trim and \s do, so #r after one of them names a
  // path beside the file.
  it.each([
    ["a no-break space before #id in an href", `<svg ${SVG}><filter id="f"><feImage href="\u00A0#r"/></filter><rect id="r" filter="url(#f)"/></svg>`],
    ["U+FEFF before #id in a quoted url()", `<svg ${SVG}><style>.a { fill: url("\uFEFF#r"); }</style><rect id="r" class="a"/></svg>`],
    ["U+1680 before #id in a url() with no quotes", `<svg ${SVG}><rect id="r" fill="url(\u1680#r)"/></svg>`],
  ])("refuses %s, which names a path beside the file", (_what, text) => {
    expect(logoProblem(text)).toBe("it refers to something outside the file");
  });

  it("takes #id after a space, a tab or a line end, which the URL parser and CSS drop", () => {
    expect(logoProblem(`<svg ${SVG}><filter id="f"><feImage href=" #r\t "/></filter><rect id="r" filter="url(\n#f )" fill="url(' #r ')"/></svg>`)).toBeUndefined();
  });

  it("refuses a comment or a CDATA section that does not end, which no XML reader takes", () => {
    const reason = "it holds a comment or a CDATA section that does not end";
    expect(logoProblem(`<svg ${SVG}><rect/><!-- a comment</svg>`)).toBe(reason);
    expect(logoProblem(`<svg ${SVG}><rect/><!--></svg>`)).toBe(reason);
    expect(logoProblem(`<svg ${SVG}><desc><![CDATA[ a section</desc></svg>`)).toBe(reason);
    expect(logoProblem(`<svg ${SVG}><!-- one --><rect/><!--two--><desc><![CDATA[<!--]]></desc></svg>`)).toBeUndefined();
  });

  // The server checks each file at start, before it listens, so the check
  // takes time in step with a file's size: 64 KB of one character or one
  // shape, which a pattern could read again from each place, is checked
  // within a second. Each was slower than that before.
  it.each([
    ["%", `<svg ${SVG}><text>`, "%", "</text></svg>"],
    ["#", `<svg ${SVG}><text>`, "#", "</text></svg>"],
    [",", `<svg ${SVG}><path d="`, ",", '"/></svg>'],
    ["&", `<svg ${SVG}><text>`, "&", "</text></svg>"],
    ["comments that do not end", `<svg ${SVG}><desc>`, "<!--", "</desc></svg>"],
    ["url( with no end", `<svg ${SVG}><desc>`, "url(", "</desc></svg>"],
    ["<style with no >", `<svg ${SVG} `, "<style", ""],
  ])("checks 64 KB of %s within a second", (_what, head, run, tail) => {
    const text = `${head}${run.repeat(Math.floor((LOGO_MAX_BYTES - head.length - tail.length) / run.length))}${tail}`;
    expect(text.length).toBeGreaterThan(LOGO_MAX_BYTES - 16);
    const start = performance.now();
    logoProblem(text);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("takes UTF-8 in the declaration in any case and either quote, and tabs and line ends of each kind", () => {
    expect(logoProblem(`<?xml version='1.0' encoding='utf-8' standalone='no'?>\r\n${PLAIN}`)).toBeUndefined();
    expect(logoProblem(`<?xml version="1.0" encoding = "Utf-8"?>\n\t${PLAIN}`)).toBeUndefined();
    expect(logoProblem(`<?xml version="1.0"?>\r${PLAIN}`)).toBeUndefined();
  });

  it("refuses a file of more than 64 KB, and takes one of exactly 64 KB", () => {
    const filler = (bytes: number) => `<svg ${SVG}><desc>${"x".repeat(bytes - `<svg ${SVG}><desc></desc></svg>`.length)}</desc></svg>`;
    expect(LOGO_MAX_BYTES).toBe(65_536);
    expect(logoProblem(filler(LOGO_MAX_BYTES))).toBeUndefined();
    expect(logoProblem(filler(LOGO_MAX_BYTES + 1))).toBe("it is larger than 64 KB");
  });

  it("refuses bytes that are not UTF-8, and takes a byte order mark", () => {
    expect(logoProblem(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0xff, 0x3e]))).toBe("it is not text in UTF-8");
    expect(logoProblem(new TextEncoder().encode(PLAIN))).toBeUndefined();
    expect(logoProblem(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(BRAND_SHAPES)]))).toBeUndefined();
  });
});

describe("brandLogosOf", () => {
  let folder = "";

  afterEach(() => {
    if (folder !== "") {
      rmSync(folder, { recursive: true, force: true });
      folder = "";
    }
  });

  /** A logo folder with these files. */
  function logos(files: Readonly<Record<string, string>>): string {
    folder = mkdtempSync(join(tmpdir(), "nortfox-logos-"));
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(folder, name), text);
    }
    return folder;
  }

  it("gives no brand when the install names no logo folder", () => {
    expect(brandLogosOf({})).toEqual([]);
    expect(brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: "" })).toEqual([]);
  });

  it("gives the brands whose file the folder holds and passes, in the order BankID, Google, Microsoft, Apple, and reads no other file", () => {
    const dir = logos({ "apple.svg": PLAIN, "google.svg": BRAND_SHAPES, "bankid.svg": PLAIN, "other.svg": "<script/>", "README.txt": "x" });
    expect(brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toEqual(["bankid", "google", "apple"]);
    expect(brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: logos({}) })).toEqual([]);
  });

  it("stops the start at a file that fails, with its path and the reason", () => {
    const dir = logos({ "google.svg": PLAIN, "microsoft.svg": `<svg ${SVG} onload="x()"/>` });
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toThrow(
      `The brand logo file ${join(dir, "microsoft.svg")} cannot be served: it holds an event attribute. A logo file is an SVG document of at most 64 KB in UTF-8, with only the elements of a still picture, no script, no event attribute, no DOCTYPE or entity, and no reference outside the file (deploy/README.md).`,
    );
  });

  it("stops the start at a file whose XML declaration names another encoding", () => {
    const dir = logos({ "apple.svg": `<?xml version="1.0" encoding="ISO-2022-JP"?><svg ${SVG} onl\u001b(Boad="x()"/>` });
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toThrow(
      `The brand logo file ${join(dir, "apple.svg")} cannot be served: its XML declaration names an encoding other than UTF-8.`,
    );
  });

  it("stops the start when the folder is not there, or a logo's name is no file", () => {
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: join(tmpdir(), "nortfox-no-such-folder-3b") })).toThrow(
      `NORTFOX_BRAND_LOGOS_DIR names ${join(tmpdir(), "nortfox-no-such-folder-3b")}, which is no folder. Set it to the folder of the install's brand logo files, or leave it unset.`,
    );
    const dir = logos({});
    mkdirSync(join(dir, "apple.svg"));
    expect(() => brandLogosOf({ NORTFOX_BRAND_LOGOS_DIR: dir })).toThrow(`The brand logo file ${join(dir, "apple.svg")} cannot be read.`);
  });
});
