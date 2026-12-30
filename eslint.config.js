// SPDX-License-Identifier: AGPL-3.0-only

import js from "@eslint/js";
import { builtinModules } from "node:module";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

// The rules that guard the architecture are four core rules:
// no-restricted-imports, no-restricted-syntax, no-restricted-globals and
// no-restricted-properties. In a flat config, a later block that sets one of
// them replaces its options; it does not add to them. So every block below
// that sets them sets all four, with every restriction that holds for its
// files (see guards()), and the blocks go from broad to narrow. The screens
// have one more, a local rule, since a selector cannot follow a value to any
// depth (screenTextRule).

/** The names of the global object. A global reached through one is still that global. */
const globalObjects = ["globalThis", "window", "self", "global"];

/**
 * A selector for a global name used as a value: `const m = Math`, `f(globalThis)`
 * or `Math[key]`. A name passed on like that hides from no-restricted-properties
 * what is read from it later. So the name may stand only before a dot, as in
 * `Math.max`. The same word as a key, after a dot or in `declare global` is not
 * the global, so it is let through.
 */
function usedAsAValue(names) {
  const notTheGlobal = [
    "MemberExpression[computed=false] > .object",
    "MemberExpression[computed=false] > .property",
    ":matches(Property, MethodDefinition, PropertyDefinition, TSPropertySignature, TSMethodSignature)[computed=false][shorthand!=true] > .key",
    "TSModuleDeclaration > .id",
  ];
  return `Identifier[name=/^(${names.join("|")})$/]:not(${notTheGlobal.join(", ")})`;
}

/**
 * A module name pattern is written once, as the source of a regular
 * expression. An esquery selector cannot hold a slash, so there each slash
 * becomes \x2F.
 */
function selectorRegex(pattern) {
  return `/${pattern.replaceAll("/", String.raw`\x2F`)}/i`;
}

/** Selectors for the ways to load a module that no-restricted-imports does not see. */
function dynamicImportsOf(pattern, message) {
  const name = selectorRegex(pattern);
  return [
    `ImportExpression[source.value=${name}]`,
    `CallExpression[callee.name="require"][arguments.0.value=${name}]`,
    `TSExternalModuleReference[expression.value=${name}]`,
    `TSImportType[source.value=${name}]`,
  ].map((selector) => ({ selector, message }));
}

/** Selectors for every way to load a module, re-exports included. */
function everyImportOf(pattern, message) {
  const name = selectorRegex(pattern);
  return [
    ...["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].map((node) => ({
      selector: `${node}[source.value=${name}]`,
      message,
    })),
    ...dynamicImportsOf(pattern, message),
  ];
}

/** import() and require() take a plain string, so the rules above can read it. */
const fixedModuleNames = [
  { selector: 'ImportExpression[source.type!="Literal"]', message: "Name the module in import() as a plain string." },
  {
    selector: 'CallExpression[callee.name="require"][arguments.0.type!="Literal"]',
    message: "Name the module in require() as a plain string.",
  },
];

/** Who may import whom (docs/plan.md, section 3). */
const workspacePackages = ["@nortfox/client", "@nortfox/contract", "@nortfox/engine", "@nortfox/i18n", "@nortfox/server", "@nortfox/ui", "@nortfox/web"];

function onlyImports(allowed, why) {
  const forbidden = workspacePackages.filter((name) => !allowed.includes(name)).map((name) => name.slice("@nortfox/".length));
  const rules = [
    // The package itself and any path inside it: "@nortfox/client/openapi.json" too.
    { pattern: `^@nortfox/(${forbidden.join("|")})(/|$)`, message: why },
    {
      pattern: String.raw`^(\.\./)+(apps|packages|scripts)/`,
      message: "Import another part of the repository by its package name, never by a path.",
    },
  ];
  return {
    imports: rules.map(({ pattern, message }) => ({ regex: pattern, message })),
    syntax: [...rules.flatMap(({ pattern, message }) => dynamicImportsOf(pattern, message)), ...fixedModuleNames],
  };
}

/** The repository's root, where this file is. */
const ROOT = import.meta.dirname;

/**
 * The part of the repository that a path from its root is in: a package of
 * apps/ or packages/, scripts, the files at the root and in its other
 * folders, or outside the repository.
 */
function partOf(path) {
  const [first, second] = path.split(sep);
  if (first === ".." || isAbsolute(path)) {
    return "outside";
  }
  if ((first === "apps" || first === "packages") && second !== undefined) {
    return `${first}/${second}`;
  }
  return first === "scripts" ? "scripts" : "root";
}

/**
 * The src folder of the package of apps/ or packages/ that a file is in, as
 * apps/web/src for apps/web/src/login/login-page.tsx. For any other file,
 * its own folder.
 */
function sourceFolderOf(filename) {
  const [first, second, third] = relative(ROOT, filename).split(sep);
  return (first === "apps" || first === "packages") && second !== undefined && third === "src" ? resolve(ROOT, first, second, "src") : dirname(filename);
}

const pathMessage = "Import another part of the repository by its package name, never by a path.";

/**
 * A relative path, resolved from its file's folder, that lands in another
 * package of apps/ or packages/, in scripts from outside it, or outside the
 * repository: ./../../../packages/client/src/runtime.ts from apps/web/src,
 * and ../../client/src/runtime.ts from packages/ui/src, which a pattern of
 * the path's text misses. Each way to load a module counts: an import, a
 * re-export, import(), require(), and a type's import(). The files at the
 * root, such as vitest.floors.ts, may be reached from any part.
 */
const pathsStayInTheirPart = {
  meta: { type: "problem", schema: [], messages: { path: pathMessage } },
  create(context) {
    const own = partOf(relative(ROOT, context.filename));
    const check = (node) => {
      if (node?.type !== "Literal" || typeof node.value !== "string" || !/^[.][.]?(\/|$)/.test(node.value)) {
        return;
      }
      const target = partOf(relative(ROOT, resolve(dirname(context.filename), node.value.replace(/[?#].*$/s, ""))));
      if (target === "outside" || (target !== "root" && target !== own)) {
        context.report({ node, messageId: "path" });
      }
    };
    return {
      "ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType"(node) {
        check(node.source);
      },
      'CallExpression[callee.name="require"]'(node) {
        check(node.arguments[0]);
      },
      TSExternalModuleReference(node) {
        check(node.expression);
      },
    };
  },
};

const callServerMessage = "Call the server through @nortfox/client. Only packages/client may use fetch.";
// caches: the Cache API's add and addAll send a request for each address they take.
// webkitRTCPeerConnection: Chromium's alias of RTCPeerConnection.
// WebSocketStream: WebSocket by its newer API.
// PaymentRequest: it fetches a payment method's manifest from the address it takes.
// IdentityProvider and IdentityCredential: FedCM's, which fetch a provider's configURL.
const networkGlobals = [
  "fetch",
  "XMLHttpRequest",
  "EventSource",
  "WebSocket",
  "fetchLater",
  "WebTransport",
  "RTCPeerConnection",
  "webkitRTCPeerConnection",
  "WebSocketStream",
  "PaymentRequest",
  "IdentityProvider",
  "IdentityCredential",
  "Worker",
  "SharedWorker",
  "caches",
];
const networkNames = `/^(${networkGlobals.join("|")})$/`;

/**
 * The browser's other windows, which hold their own fetch, and its Navigation
 * API, which leaves the page. No code of the repository needs them, so they
 * are refused as globals; a local of the same name is not the global.
 */
const otherWindows = ["navigation", "top", "parent", "frames", "opener"];
const otherWindowMessage = "Call the server through @nortfox/client, and leave the page only through apps/web/src/api/navigate.ts (plan 2.12): no other window and no Navigation API.";

/** Only the client calls the server. */
const callsNoServer = {
  globals: [
    ...networkGlobals.map((name) => ({ name, message: callServerMessage })),
    ...otherWindows.map((name) => ({ name, message: otherWindowMessage })),
  ],
  properties: [
    ...globalObjects.flatMap((object) =>
      networkGlobals.map((property) => ({ object, property, message: callServerMessage })),
    ),
    { object: "navigator", property: "sendBeacon", message: callServerMessage },
    // A service worker sees every request of the page, and may make its own (the PWA is slice 4h).
    { object: "navigator", property: "serviceWorker", message: callServerMessage },
  ],
  syntax: [
    {
      // sendBeacon on anything but the bare navigator, which the line above
      // covers: globalThis.navigator.sendBeacon, or navigator under another name.
      selector:
        'MemberExpression:matches([property.name="sendBeacon"], [property.value="sendBeacon"]):not([object.name="navigator"])',
      message: callServerMessage,
    },
    {
      // fetch read from anything but a plain name: globalThis.window.fetch,
      // document.defaultView.fetch. A plain name is either a global object,
      // which the lines above cover, or a value such as Hono's app.fetch.
      selector: `MemberExpression:matches([property.name=${networkNames}], [property.value=${networkNames}])[object.type!="Identifier"]`,
      message: callServerMessage,
    },
    {
      // The global object under another name: const g = globalThis; g.fetch().
      selector: usedAsAValue(globalObjects),
      message: `${callServerMessage} Use globalThis, window, self and global only before a dot, as in window.location.`,
    },
  ],
};

const fetchAloneMessage = "The compose test calls the stack with fetch alone, as a client from outside does.";
const otherNetworkGlobals = networkGlobals.filter((name) => name !== "fetch");
const otherNetworkNames = `/^(${otherNetworkGlobals.join("|")})$/`;

/**
 * The compose test calls the stack over the network with fetch, and with no
 * other network global. Each restriction of callsNoServer but those of fetch.
 */
const callsWithFetchAlone = {
  globals: otherNetworkGlobals.map((name) => ({ name, message: fetchAloneMessage })),
  properties: [
    ...globalObjects.flatMap((object) => otherNetworkGlobals.map((property) => ({ object, property, message: fetchAloneMessage }))),
    { object: "navigator", property: "sendBeacon", message: fetchAloneMessage },
  ],
  syntax: [
    {
      selector:
        'MemberExpression:matches([property.name="sendBeacon"], [property.value="sendBeacon"]):not([object.name="navigator"])',
      message: fetchAloneMessage,
    },
    {
      selector: `MemberExpression:matches([property.name=${otherNetworkNames}], [property.value=${otherNetworkNames}])[object.type!="Identifier"]`,
      message: fetchAloneMessage,
    },
    {
      selector: usedAsAValue(globalObjects),
      message: `${fetchAloneMessage} Use globalThis, window, self and global only before a dot, as in window.location.`,
    },
  ],
};

const nodeModuleNames = builtinModules.filter((name) => !name.includes("/") && !name.includes(":"));
const pureMessage = "The engine is pure: pass the time, the data and the settings in.";

/** The engine is pure: no I/O, no clock, no environment, no randomness. */
const engineIsPure = {
  globals: [
    ...[
      "process",
      "Date",
      "performance",
      "setTimeout",
      "setInterval",
      "setImmediate",
      "queueMicrotask",
      "crypto",
      "console",
      // Intl reads the host's locale and time zone, and format() with no date reads the clock.
      "Intl",
      // Code in a string, which lint cannot read: eval("Date.now()").
      "eval",
      "Function",
    ].map((name) => ({ name, message: pureMessage })),
    ...globalObjects.map((name) => ({ name, message: "The engine is pure: it reaches no global through the global object." })),
  ],
  properties: [
    { object: "Math", property: "random", message: "The engine is pure: pass randomness in." },
    { object: "Temporal", property: "Now", message: pureMessage },
  ],
  syntax: [
    // "node:fs", "fs" and "fs/promises", but not an npm package such as "fsevents".
    ...everyImportOf(`^(node:|(${nodeModuleNames.join("|")})(/|$))`, "The engine is pure: it imports no Node module."),
    {
      // Math and Temporal under another name: const m = Math; m.random().
      selector: usedAsAValue(["Math", "Temporal"]),
      message: "The engine is pure: use Math and Temporal only before a dot, as in Math.max, so lint sees what is read.",
    },
  ],
};

/** packages/i18n runs in the browser and on the server alike, so its source reaches for no Node module. */
const i18nRunsAnywhere = {
  syntax: everyImportOf(`^(node:|(${nodeModuleNames.join("|")})(/|$))`, "packages/i18n runs in the browser too: it imports no Node module."),
};

/** A letter of any script: text that a person reads. Punctuation and digits alone are not text. */
const LETTER_PATTERN = /\p{L}/u;
const LETTER = `/${LETTER_PATTERN.source}/u`;

/** The dashes that no screen text holds (packages/i18n/src/check.ts, DASHES). */
const DASH = String.raw`/[‒-―⸺⸻︱︲﹘]/u`;

/** A character reference: named, decimal or hexadecimal. */
const REFERENCE = "/&(?:[A-Za-z][A-Za-z0-9]*|#[0-9]+|#[xX][0-9A-Fa-f]+);/";

/**
 * The attributes whose text a screen shows or reads aloud, and children and
 * render, which give a child by other names (render is Base UI's).
 * TEXT_NAME is tested on the name in lower case: the type check lets a name
 * with a hyphen through in any case, such as aria-LABEL, React writes it as
 * it is, and HTML reads it as aria-label. TEXT_SUFFIX is tested on the name
 * as it is written: errorText, helperLabel, dialogTitle.
 */
const TEXT_NAME = /^(?:aria-label|aria-description|aria-valuetext|aria-roledescription|aria-placeholder|title|alt|placeholder|label|children|render)$/u;
const TEXT_SUFFIX = /(?:Label|Text|Title)$/u;

/** An attribute's name that TEXT_NAME or TEXT_SUFFIX holds. */
const isTextAttribute = (name) => TEXT_NAME.test(name.toLowerCase()) || TEXT_SUFFIX.test(name);

const textMessage = 'Screen text comes from packages/i18n: write t("key"), with the key\'s text in catalogue/sv.ts and catalogue/en.ts, in meSv.ts and meEn.ts for a key that starts with "me.", or in bankidSv.ts and bankidEn.ts for one that starts with "bankid-view.".';
const keyMessage = "Name the text's key in t() as a plain string, so the type check sees every key.";
const htmlMessage = "dangerouslySetInnerHTML puts HTML from a value on the page. Render text and elements instead.";
const dashMessage = "A screen text holds no en dash or em dash, and no character reference (docs/design/README.md). Write the hyphen-minus, a comma or the word.";
const spreadMessage = "Write each attribute itself, not a spread of an object literal, so the guards see it.";

/** A string or a template literal that holds a match of `pattern`. */
function literalWith(pattern) {
  return `:matches(Literal[value=${pattern}], TemplateLiteral:has(TemplateElement[value.cooked=${pattern}]))`;
}

/**
 * A string or a template literal in JavaScript that holds a dash, or a
 * character reference by its value, also written with an escape: React
 * shows a reference in a JavaScript string as it is written.
 */
const DASH_OR_REFERENCE = `:matches(${literalWith(DASH)}, ${literalWith(REFERENCE)})`;

/** The name dangerouslySetInnerHTML, as a key or a property: the JSX attribute by another way. */
const HTML_NAME = '"dangerouslySetInnerHTML"';

/**
 * Every text on a screen comes from packages/i18n (issue #13; plan 2.13): no
 * JSX text with a letter (here), and no string or template literal with a
 * letter in what a JSX child, a spread child, a text attribute or a spread
 * attribute shows, through a const's name too, or in what createElement,
 * document.title, textContent or innerText takes (the local rule
 * screen-text, below, which says what it follows and what it does not). A
 * key in t() is a plain string, so the type check sees every key.
 * No dangerouslySetInnerHTML, as an attribute, a key of an object or a
 * property; a type or a destructuring that names it to keep it out is let
 * through. No dash that the texts never use, and no character reference,
 * written raw, as a reference or as an escape, anywhere in JSX: in JSX text,
 * in an attribute's string, and in a JavaScript string in an expression of
 * JSX, in a spread child or in a spread attribute. JSX reads the references
 * of its text and of an attribute's string, so there a reference is found by
 * its raw form. React shows a reference in a JavaScript string as it is
 * written, so there it is found by the string's value, also when an escape
 * writes its ampersand.
 */
const textFromCatalogue = {
  syntax: [
    { selector: `JSXText[value=${LETTER}]`, message: textMessage },
    // A template literal, a sum or a name is not a plain string, nor is a call with no key.
    { selector: 'CallExpression:matches([callee.name="t"], [callee.property.name="t"])[arguments.0.type!="Literal"]', message: keyMessage },
    { selector: `JSXAttribute[name.name=${HTML_NAME}]`, message: htmlMessage },
    { selector: `:not(ObjectPattern) > Property:matches([key.name=${HTML_NAME}], [key.value=${HTML_NAME}])`, message: htmlMessage },
    { selector: `MemberExpression:matches([property.name=${HTML_NAME}], [property.value=${HTML_NAME}])`, message: htmlMessage },
    { selector: `:matches(JSXText[value=${DASH}], JSXText[raw=${REFERENCE}])`, message: dashMessage },
    { selector: `JSXAttribute > :matches(Literal[value=${DASH}], Literal[raw=${REFERENCE}])`, message: dashMessage },
    { selector: `:matches(JSXAttribute, JSXElement, JSXFragment) > :matches(JSXExpressionContainer, JSXSpreadChild) ${DASH_OR_REFERENCE}`, message: dashMessage },
    { selector: `JSXSpreadAttribute ${DASH_OR_REFERENCE}`, message: dashMessage },
  ],
};

/** A function written as a value, whose returns, or a generator's yields, are its value. */
const FUNCTION_VALUE = new Set(["ArrowFunctionExpression", "FunctionExpression"]);

/**
 * The values that the return statements and the yields under `node` give,
 * with yield and yield* alike, not those of a function nested in it, which
 * are that function's own. React renders what a generator child yields. A
 * yield can stand inside a return or another yield, so the search goes on
 * into what each gives.
 */
function* resultsOf(node, keys) {
  if ((node.type === "ReturnStatement" || node.type === "YieldExpression") && node.argument !== null) {
    yield node.argument;
  }
  for (const key of keys[node.type] ?? []) {
    for (const child of [node[key]].flat()) {
      if (typeof child?.type === "string" && !FUNCTION_VALUE.has(child.type) && child.type !== "FunctionDeclaration") {
        yield* resultsOf(child, keys);
      }
    }
  }
}

/** A key that is not written where it is read, as in labels[i]: it may be any item's or value's. */
const ANY_KEY = Symbol("any key");

/** An index of an array or of a text, as a member writes it: 0, 1, 2 and so on. */
const INDEX = /^(?:0|[1-9][0-9]*)$/u;

/** A key that may read an item of an array or a character of a text: an index, or a key that is not written. */
const isIndex = (key) => key === ANY_KEY || INDEX.test(key);

/**
 * Whether the keys still to read (`path`) give no text from a string, a
 * template literal or a sum: a key that is no index, such as length, reads a
 * number or a method, and nothing read from that is the string's text. So
 * code.length and `${n} kr`.length show a number.
 */
const readsNoText = (path) => !path.every(isIndex);

/** The key that a member reads: its name after a dot, or a string or a number in brackets. */
function memberKey(member) {
  if (member.computed) {
    return member.property.type === "Literal" ? String(member.property.value) : ANY_KEY;
  }
  return member.property.type === "Identifier" ? member.property.name : ANY_KEY;
}

/** The key of an object literal's property: its name, or a string or a number, also in brackets. */
function propertyKey(property) {
  if (property.key.type === "Literal") {
    return String(property.key.value);
  }
  return !property.computed && property.key.type === "Identifier" ? property.key.name : ANY_KEY;
}

/** No argument of a method in OWN_RESULT puts text in its result. */
const NO_ARGUMENT = Infinity;

/**
 * The methods whose result is made of the object they are called on, an
 * array or a string: one of its items, some of them, or its own text. Each
 * has the index of its first argument that puts items or text in the result
 * too, such as concat's, join's separator, padStart's fill or replace's
 * replacement, or NO_ARGUMENT: replace's pattern and split's separator are
 * not in the result. map, flatMap, reduce and the other methods whose result
 * comes from a callback are not here: a call carries on the functions it
 * takes, so ["sv", "en"].map(fn) reads fn and not its codes.
 */
const OWN_RESULT = new Map([
  // An array's and a string's.
  ["at", NO_ARGUMENT],
  ["slice", NO_ARGUMENT],
  ["concat", 0],
  ["toString", NO_ARGUMENT],
  ["valueOf", NO_ARGUMENT],
  ["toLocaleString", NO_ARGUMENT],
  // An array's.
  ["find", NO_ARGUMENT],
  ["findLast", NO_ARGUMENT],
  ["filter", NO_ARGUMENT],
  ["flat", NO_ARGUMENT],
  ["join", 0],
  ["fill", 0],
  ["pop", NO_ARGUMENT],
  ["shift", NO_ARGUMENT],
  ["splice", NO_ARGUMENT],
  ["toSpliced", 2],
  ["with", 1],
  ["reverse", NO_ARGUMENT],
  ["toReversed", NO_ARGUMENT],
  ["sort", NO_ARGUMENT],
  ["toSorted", NO_ARGUMENT],
  ["copyWithin", NO_ARGUMENT],
  ["values", NO_ARGUMENT],
  ["entries", NO_ARGUMENT],
  // A string's.
  ["charAt", NO_ARGUMENT],
  ["substring", NO_ARGUMENT],
  ["substr", NO_ARGUMENT],
  ["split", NO_ARGUMENT],
  ["match", NO_ARGUMENT],
  ["matchAll", NO_ARGUMENT],
  ["toUpperCase", NO_ARGUMENT],
  ["toLowerCase", NO_ARGUMENT],
  ["toLocaleUpperCase", NO_ARGUMENT],
  ["toLocaleLowerCase", NO_ARGUMENT],
  ["trim", NO_ARGUMENT],
  ["trimStart", NO_ARGUMENT],
  ["trimEnd", NO_ARGUMENT],
  ["trimLeft", NO_ARGUMENT],
  ["trimRight", NO_ARGUMENT],
  ["padStart", 1],
  ["padEnd", 1],
  ["repeat", NO_ARGUMENT],
  ["replace", 1],
  ["replaceAll", 1],
  ["normalize", NO_ARGUMENT],
  ["toWellFormed", NO_ARGUMENT],
]);

/**
 * The methods of OWN_RESULT that give one item of their object, or one
 * character of a string: the object is read with ANY_KEY before the keys
 * that the result is read with, so VAT.find(fn)?.rate reads each item's rate.
 */
const GIVES_AN_ITEM = new Set(["at", "find", "findLast", "pop", "shift"]);

/**
 * The methods of OWN_RESULT that give their object, or some of its items or
 * of its text, maybe in another order: the object is read with the keys that
 * the result is read with, an index as ANY_KEY, so rows.filter(fn).length
 * reads no item and rows.toSorted()[0] reads any. The other methods make a
 * new value of their object, such as join's text, so it is read whole.
 */
const GIVES_ITS_ITEMS = new Set(["slice", "concat", "filter", "fill", "splice", "toSpliced", "with", "reverse", "toReversed", "sort", "toSorted", "copyWithin", "values"]);

/**
 * The initializer of the const that `name` names, in the same file, as in
 * const label = "Spara"; or undefined. A let or a var, which code may set
 * again, a parameter, an import, a function's declaration and a name taken
 * from a pattern are not followed.
 */
function constValue(sourceCode, name) {
  for (let scope = sourceCode.getScope(name); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(name.name);
    if (variable !== undefined) {
      const definition = variable.defs.find((def) => def.type === "Variable");
      return definition?.parent.kind === "const" && definition.node.id === definition.name ? (definition.node.init ?? undefined) : undefined;
    }
  }
  return undefined;
}

/** Follows no name: the guard of a spread attribute reads only what is written there. */
const noConst = () => undefined;

/** A function, whose value is its own, or a call, which functionsOf does not read into. */
const isFunctionOrCall = (node) => FUNCTION_VALUE.has(node.type) || node.type === "CallExpression";

/**
 * The functions that `part` is, as valuesOf follows it but not into a call
 * or a function: a function written there, or one that a const's name, a
 * member of a const object literal, an item of a const array or a branch
 * gives, such as m.save in const m = { save: () => "Spara" }. Only a
 * function counts, so the codes in ["sv", "en"] are not read.
 */
function functionsOf(part, keys, constOf) {
  return [...valuesOf(part, keys, constOf, isFunctionOrCall)].filter(([node, path]) => FUNCTION_VALUE.has(node.type) && path.length === 0).map(([node]) => node);
}

/**
 * The keys to read the object of a method of OWN_RESULT with, when its
 * result is read with `path` (GIVES_AN_ITEM, GIVES_ITS_ITEMS): none, so all
 * of it, for a method that makes a new value of it.
 */
function objectPath(method, path) {
  if (GIVES_AN_ITEM.has(method)) {
    return [...path, ANY_KEY];
  }
  if (GIVES_ITS_ITEMS.has(method)) {
    return path.length > 0 && isIndex(path.at(-1)) ? [...path.slice(0, -1), ANY_KEY] : path;
  }
  return [];
}

/**
 * The parts of a call whose result is read with `path` that carry its value
 * on, each with the keys to read from it: the function it calls and the
 * functions it takes (functionsOf), whole; and for a method of OWN_RESULT,
 * the object it is called on (objectPath) and, whole, the arguments that
 * put text in its result.
 */
function callFields(call, path, keys, constOf) {
  const functions = [call.callee, ...call.arguments].flatMap((part) => functionsOf(part, keys, constOf)).map((fn) => [fn, []]);
  const method = call.callee.type === "MemberExpression" ? memberKey(call.callee) : undefined;
  const from = OWN_RESULT.get(method);
  return from === undefined ? functions : [...functions, [call.callee.object, objectPath(method, path)], ...call.arguments.slice(from).map((argument) => [argument, []])];
}

/**
 * The fields of a node that carry its value on to what a screen shows, each
 * with the keys still to read from it (`path`, whose last key is read
 * first): both
 * branches of a conditional (not its test), both sides of a logical and of a
 * +, what a type assertion wraps, an array's items, an object literal's
 * values (not its keys), a member's object, a sequence's last value, what an
 * assignment assigns, with = or a compound operator such as ||= or ??= (not
 * its target), a template literal's values, a tagged template's text and
 * values, such as String.raw`Spara`, an optional chain's value, and a
 * const's value (constOf), so a name bound to a text, an array or an object
 * in the same file is read. A member reads its object with its key: an
 * object literal then gives only the value of that key, and of a key that
 * is not written, so menu.save reads "Spara" in const menu = { save: "Spara",
 * size: 2 } and menu.size does not. A key that the member does not write,
 * as in labels[i], reads every value, and every item of an array. An array
 * gives the item of an index, such as PAIR[1], or any item from the first
 * spread on, which may move it, and nothing for a key that is no index,
 * such as length. A string, a template literal and a + give no text for
 * such a key (readsNoText), so COLUMNS.length and code.length show a
 * number. The keys go on through a conditional, a logical, a type
 * assertion, a spread, a sequence, an assignment, an optional chain, a name
 * and a method of OWN_RESULT (callFields). Another node that makes a new
 * value, such as a call, a + or a template literal, reads its parts whole.
 * A function's value is what it returns, and what it yields if it is a
 * generator (resultsOf): a render-function child such as a select's value,
 * children={fn} or render={fn}. A call carries on the parts of callFields:
 * an IIFE, .map's callback, a function called or passed by a const's name
 * or by a member of a const object literal, as m.save(), and the object of
 * a method of OWN_RESULT, so ["Nej", "Ja"].at(i) and "Nej".toUpperCase() are
 * read, and VAT.find(fn)?.rate reads each item's rate. A call's other
 * arguments do not, so t("key") and a code that a formatter takes are let
 * through, nor does the object of another method: ["sv", "en"].map(fn)
 * holds codes. A tagged
 * template is a call to its tag too, but its text is written in the JSX as a
 * template literal's is, and t() takes its key as a plain string, so its
 * text is read.
 */
function valueFields(node, path, keys, constOf) {
  const fresh = (nodes) => nodes.map((child) => [child, []]);
  const same = (nodes) => nodes.map((child) => [child, path]);
  const rest = path.slice(0, -1);
  switch (node.type) {
    case "Identifier": {
      const value = constOf(node);
      return value === undefined ? [] : same([value]);
    }
    case "ArrowFunctionExpression":
      return fresh(node.expression ? [node.body] : [...resultsOf(node.body, keys)]);
    case "FunctionExpression":
      return fresh([...resultsOf(node.body, keys)]);
    case "CallExpression":
      return callFields(node, path, keys, constOf);
    case "ChainExpression":
    case "JSXExpressionContainer":
      return same([node.expression]);
    case "ConditionalExpression":
      return same([node.consequent, node.alternate]);
    case "LogicalExpression":
      return same([node.left, node.right]);
    case "BinaryExpression":
      return node.operator === "+" && !readsNoText(path) ? fresh([node.left, node.right]) : [];
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "SpreadElement":
      return same([node.expression ?? node.argument]);
    case "ArrayExpression": {
      const key = path.at(-1);
      if (key === undefined || key === ANY_KEY) {
        return node.elements.filter((element) => element !== null).map((element) => [element, element.type === "SpreadElement" ? path : rest]);
      }
      if (!isIndex(key)) {
        return [];
      }
      const index = Number(key);
      const spread = node.elements.findIndex((element) => element?.type === "SpreadElement");
      if (spread === -1 || index < spread) {
        const element = node.elements[index];
        return element === undefined || element === null ? [] : [[element, rest]];
      }
      return node.elements
        .slice(spread)
        .filter((element) => element !== null)
        .map((element) => [element, element.type === "SpreadElement" ? [...rest, ANY_KEY] : rest]);
    }
    case "ObjectExpression": {
      const key = path.at(-1) ?? ANY_KEY;
      return node.properties.flatMap((property) => {
        if (property.type !== "Property") {
          return [[property, path]];
        }
        const own = propertyKey(property);
        return key === ANY_KEY || own === ANY_KEY || own === key ? [[property.value, rest]] : [];
      });
    }
    case "MemberExpression":
      return [[node.object, [...path, memberKey(node)]]];
    case "SequenceExpression":
      return same([node.expressions.at(-1)]);
    case "AssignmentExpression":
      return same([node.right]);
    case "TemplateLiteral":
      return readsNoText(path) ? [] : fresh(node.expressions);
    case "TaggedTemplateExpression":
      return readsNoText(path) ? [] : fresh([node.quasi]);
    default:
      return [];
  }
}

/**
 * `node` and every node that its value comes from, to any depth, each with
 * the keys still to read from it (valueFields), but not past a node for
 * which `stop` holds. `keys` are the parser's visitor keys, and `constOf`
 * gives a const's value. A node comes once for each path of keys, and a
 * cycle of names ends where it comes back.
 */
function* valuesOf(node, keys, constOf, stop = () => false) {
  const seen = new Map();
  const open = new Set();
  function* walk(value, path) {
    const id = JSON.stringify(path.map((key) => (key === ANY_KEY ? null : key)));
    const paths = seen.get(value) ?? new Set();
    if (paths.has(id) || open.has(value)) {
      return;
    }
    seen.set(value, paths.add(id));
    yield [value, path];
    if (stop(value, path)) {
      return;
    }
    open.add(value);
    for (const [field, fieldPath] of valueFields(value, path, keys, constOf)) {
      yield* walk(field, fieldPath);
    }
    open.delete(value);
  }
  yield* walk(node, []);
}

/** An object literal, which a spread attribute must not be: the guard stops at the first. */
const isObjectLiteral = (node) => node.type === "ObjectExpression";

/** An object literal as a whole, not one that a member reads a key of: the attributes of a spread or of createElement's props. */
const isAttributes = (node, path) => isObjectLiteral(node) && path.length === 0;

/** A string literal, or a template literal, with a letter in its own text, reached with keys (`path`) that read its text (readsNoText). */
function holdsText(node, path) {
  if (readsNoText(path)) {
    return false;
  }
  if (node.type === "Literal") {
    return typeof node.value === "string" && LETTER_PATTERN.test(node.value);
  }
  return node.type === "TemplateLiteral" && node.quasis.some((quasi) => LETTER_PATTERN.test(quasi.value.cooked ?? quasi.value.raw));
}

/** The name of a call to createElement: React's, also as React.createElement, and the document's. */
const CREATE_ELEMENT = "createElement";

/** A member that sets what a screen shows as text: textContent and innerText, and the document's title. */
function setsText(member) {
  const key = memberKey(member);
  const { object } = member;
  const isDocument = (object.type === "Identifier" && object.name === "document") || (object.type === "MemberExpression" && memberKey(object) === "document");
  return key === "textContent" || key === "innerText" || (key === "title" && isDocument);
}

/**
 * A selector cannot follow a value to any depth, so this local rule does
 * (issue #13; plan 2.13). It refuses a string or a template literal with a
 * letter in what a screen shows, along the fields of valueFields to any
 * depth: the expression written as a JSX child or a spread child, or as the
 * value of an attribute whose text a screen shows (isTextAttribute):
 * <p>{a ? null : b ? "Fel" : null}</p>, <p>{"Totalt: " + n}</p>,
 * <p>{"Spara" as string}</p>, <p>{(v) => v ?? "Välj"}</p>,
 * <p>{["Nej", "Ja"][i]}</p>, <p>{(shown ||= "Okänd")}</p>,
 * <p>{(function* () { yield "Spara"; })()}</p>,
 * <p>{String.raw`Spara`}</p>, <p>{...["Spara"]}</p> and
 * <p>{["Nej", "Ja"].at(i)}</p> alike. It follows a const's name to its
 * value in the same file, so const label = "Spara" and <p>{label}</p> is
 * refused, as is <p>{menu.save}</p> with const menu = { save: "Spara" },
 * and <p>{m.save()}</p> with const m = { save: () => "Spara" }. It reads
 * only the key that a member reads, also after a method that gives an item,
 * so the length of a const array of codes, a number item of a const tuple
 * and VAT.find(fn)?.rate with const VAT = [{ code: "MP1", rate: 25 }] are
 * let through.
 * An object literal's values are read too, so an object of settings in a
 * text attribute, such as label={{ position: "top" }}, is refused, also
 * through a const: pass it under a name that is no text attribute's, such
 * as labelPosition. A spread attribute of a name, or of
 * anything else that is no object literal, is read through names to the
 * object literals it gives: the value of each text attribute in them, and
 * of a key that is not written, and the objects that they spread. So
 * <p {...props} /> with const props = { title: "Spara" } is refused, and a
 * spread of an id, a class name or a handler is let through. A spread
 * attribute of an object literal, which would hide the attributes written
 * in it, is refused: write each attribute itself. That guard stops at the
 * object and follows no name, so it reports it once. Outside JSX, it reads
 * createElement's children and the text attributes of its props, but not
 * its type, and the value assigned to document.title, textContent or
 * innerText. Each text is reported once, where it is written.
 * It does not follow a let, a var, a parameter, an import, a function's
 * declaration or a name taken from a pattern, nor a call's other arguments,
 * so String("Spara") is not read, nor a text set in other ways outside
 * JSX, such as through innerHTML, setAttribute, a text node or
 * Object.assign, or through createElement under another name.
 */
const screenTextRule = {
  meta: { type: "problem", schema: [], messages: { text: textMessage, spread: spreadMessage } },
  create(context) {
    const { sourceCode } = context;
    const keys = sourceCode.visitorKeys;
    const constOf = (name) => constValue(sourceCode, name);
    const reported = new Set();
    const check = (value) => {
      for (const [node, path] of valuesOf(value, keys, constOf)) {
        if (holdsText(node, path) && !reported.has(node)) {
          reported.add(node);
          context.report({ node, messageId: "text" });
        }
      }
    };
    // The text attributes of the objects that `value` gives as attributes, not of an object in `done`.
    const checkAttributes = (value, done) => {
      for (const [node, path] of valuesOf(value, keys, constOf, isAttributes)) {
        if (isAttributes(node, path) && !done.has(node)) {
          done.add(node);
          for (const property of node.properties) {
            if (property.type === "SpreadElement") {
              checkAttributes(property.argument, done);
            } else {
              const key = propertyKey(property);
              if (key === ANY_KEY || isTextAttribute(key)) {
                check(property.value);
              }
            }
          }
        }
      }
    };
    return {
      ":matches(JSXElement, JSXFragment) > :matches(JSXExpressionContainer, JSXSpreadChild)"(node) {
        check(node.expression);
      },
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && isTextAttribute(node.name.name) && node.value !== null) {
          check(node.value);
        }
      },
      JSXSpreadAttribute(node) {
        const written = new Set();
        for (const [value] of valuesOf(node.argument, keys, noConst, isObjectLiteral)) {
          if (isObjectLiteral(value) && !written.has(value)) {
            written.add(value);
            context.report({ node: value, messageId: "spread" });
          }
        }
        checkAttributes(node.argument, written);
      },
      CallExpression(node) {
        const { callee } = node;
        const name = callee.type === "MemberExpression" ? memberKey(callee) : callee.type === "Identifier" ? callee.name : undefined;
        if (name === CREATE_ELEMENT) {
          const [, props, ...children] = node.arguments;
          if (props !== undefined) {
            checkAttributes(props, new Set());
          }
          children.forEach(check);
        }
      },
      AssignmentExpression(node) {
        if (node.left.type === "MemberExpression" && setsText(node.left)) {
          check(node.right);
        }
      },
    };
  },
};

/** A name that stands before a dot, as location in location.pathname: what is read from it is a member, which the selectors see. */
const standsBeforeADot = (name) => name.parent.type === "MemberExpression" && name.parent.object === name && !name.parent.computed;

/** A name bound to one of its own methods, as location in location.assign.bind(location): the method is a member, which the selectors see. */
function bindsItsOwnMethod(name) {
  const call = name.parent;
  const callee = call.type === "CallExpression" && call.arguments.length === 1 && call.arguments[0] === name ? call.callee : undefined;
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "bind" &&
    callee.object.type === "MemberExpression" &&
    callee.object.object.type === "Identifier" &&
    callee.object.object.name === name.name
  );
}

/**
 * A definition that the build drops: a declare line, a function's signature
 * with no body, or a type-only import. A name with only such definitions is
 * still the global at run time, as in declare const fetch: typeof
 * globalThis.fetch.
 */
function isAmbient(def) {
  if (def.type === "ImportBinding") {
    return def.node.importKind === "type" || def.parent?.importKind === "type";
  }
  return def.node.type === "TSDeclareFunction" || def.node.declare === true || def.parent?.declare === true;
}

/**
 * The kinds of file that the source may load by a path, in their own case:
 * those that lint reads, a style sheet and JSON. Vite bundles a file of a
 * kind it does not know, such as evil.TS, as JavaScript, and lint reads it
 * not. A file of any kind may be loaded with ?url or ?raw, which give its
 * address or its text.
 */
const SOURCE_KINDS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".css", ".json"]);

/**
 * The script that a path from `folder` leads to, in lower case and without
 * its ending, its query and its %-escapes: TypeScript and Vite find
 * app-link.tsx by app-link.js and app-link.jsx too, and a browser finds it by
 * app%2Dlink.tsx.
 */
function scriptOf(folder, path) {
  const [file = ""] = /^[^?#]*/u.exec(path) ?? [];
  const read = file.replaceAll(/%[0-9a-f]{2}/giu, (escape) => String.fromCharCode(Number.parseInt(escape.slice(1), 16)));
  return resolve(folder, read).toLowerCase().replace(/\.[cm]?[jt]sx?$/u, "");
}

/** A component's name: a capital first letter and a lower-case letter after it, as in Button, not FONTS. */
const isComponentName = (name) => typeof name === "string" && /^[A-Z]/u.test(name) && /[a-z]/u.test(name);

/** The name of a function as a component would have it: its own, or that of the const it is assigned to. */
function functionName(fn) {
  if (fn.id?.type === "Identifier") {
    return fn.id.name;
  }
  return fn.parent.type === "VariableDeclarator" && fn.parent.id.type === "Identifier" ? fn.parent.id.name : undefined;
}

/** A component by a name or a member that has a component's name, as Button and DialogPrimitive.Root. */
const namesAComponent = (node) =>
  (node.type === "Identifier" && isComponentName(node.name)) ||
  (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier" && isComponentName(node.property.name));

/**
 * Whether a variable may hold a component, so each of its uses is read
 * (standsAsAComponent): an import whose own name or local name is a
 * component's, a function with a component's name, and a const with a
 * component's name that holds a function or another component, as
 * const Combobox = ComboboxPrimitive.Root.
 */
function isComponentVariable(variable) {
  const [def] = variable.defs;
  if (def?.type === "ImportBinding") {
    return isComponentName(variable.name) || isComponentName(def.node.imported?.name ?? def.node.imported?.value);
  }
  if (def === undefined || !isComponentName(variable.name)) {
    return false;
  }
  return def.type === "FunctionName" || (def.type === "Variable" && def.node.init !== null && (FUNCTION_VALUE.has(def.node.init.type) || namesAComponent(def.node.init)));
}

/** The variable that a name reads, from the innermost scope out, or undefined. */
function variableOf(sourceCode, name) {
  for (let scope = sourceCode.getScope(name); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(name.name);
    if (variable !== undefined) {
      return variable;
    }
  }
  return undefined;
}

/**
 * Whether `node`, spread whole (`path` is empty), is a component's own
 * props: the first parameter of a function with a component's name, or the
 * rest of that parameter's pattern, as props in function Button({ className,
 * ...props }). A component's props come from where it is used as JSX, whose
 * attributes and spreads the guard reads, since a component stands nowhere
 * else (standsAsAComponent), as long as the component keeps them as they
 * came (keepsProps). A default export may be imported under any name, so
 * its props do not pass.
 */
function isComponentProps(sourceCode, node, path) {
  if (path.length > 0 || node.type !== "Identifier") {
    return false;
  }
  const variable = variableOf(sourceCode, node);
  const def = variable?.defs[0];
  if (def?.type !== "Parameter" || !isComponentName(functionName(def.node)) || def.node.parent.type === "ExportDefaultDeclaration") {
    return false;
  }
  const [first] = def.node.params;
  const isProps = def.name === first || (def.name.parent.type === "RestElement" && def.name.parent.parent === first && first.type === "ObjectPattern");
  return isProps && variable.references.every(({ identifier }) => keepsProps(identifier));
}

/**
 * Whether a use of a component's props leaves them as JSX gave them: a
 * spread, a member that is read, or an argument of mergeProps. A component
 * that sets, passes on or merges into its props, as in Object.assign(props,
 * JSON.parse(text)), may give them any key.
 */
function keepsProps(name) {
  const { parent } = name;
  switch (parent.type) {
    case "JSXSpreadAttribute":
      return true;
    case "CallExpression":
      return parent.callee !== name && calleeName(parent) === "mergeProps";
    case "MemberExpression":
      return parent.object === name && !isWrittenTo(parent);
    default:
      return false;
  }
}

/** Whether a node is written to: assigned, counted, deleted, or a target of a pattern, a for-in or a for-of (WRITTEN_TO). */
function isWrittenTo(node) {
  const { parent } = node;
  switch (parent.type) {
    case "AssignmentExpression":
    case "AssignmentPattern":
      return parent.left === node;
    case "UpdateExpression":
    case "RestElement":
    case "ArrayPattern":
      return true;
    case "UnaryExpression":
      return parent.operator === "delete";
    case "Property":
      return parent.value === node && parent.parent.type === "ObjectPattern";
    case "ForOfStatement":
    case "ForInStatement":
      return parent.left === node;
    default:
      return false;
  }
}

/** The members whose call runs a function with arguments of its caller's choosing. */
const CALLS_A_FUNCTION = new Set(["call", "apply", "bind"]);

/**
 * Whether a component, by a name or a member, stands where it can be given
 * props only by JSX: after new, before a dot of another member (but call,
 * apply and bind), with instanceof, in a type, as the value of a const with
 * a component's name (whose own uses are read), or passed on by an export
 * under a component's name. Anywhere else it is a value that may be called
 * with any object, as in Button({ formAction }) or rows.map(Row), or
 * imported under any name, as by export default. JSX names it with a
 * JSXIdentifier, which is no use here.
 */
function standsAsAComponent(node) {
  const { parent } = node;
  switch (parent.type) {
    case "NewExpression":
      return parent.callee === node;
    case "BinaryExpression":
      return parent.operator === "instanceof" && parent.right === node;
    case "TSTypeQuery":
    case "TSQualifiedName":
      return true;
    case "ExportSpecifier":
      return isComponentName(parent.exported.name ?? parent.exported.value);
    case "VariableDeclarator":
      return parent.init === node && parent.parent.kind === "const" && parent.id.type === "Identifier" && isComponentName(parent.id.name);
    case "MemberExpression":
      if (parent.object !== node || parent.computed || parent.property.type !== "Identifier" || CALLS_A_FUNCTION.has(parent.property.name)) {
        return false;
      }
      return !isComponentName(parent.property.name) || standsAsAComponent(parent);
    default:
      return false;
  }
}

/** The places where a namespace import stands as no value: in a type. */
const NAMESPACE_KEPT = new Set(["TSTypeQuery", "TSQualifiedName"]);

/**
 * Whether a name of `variable` (`name`) gives a component as a value, which
 * may then be called with any object (standsAsAComponent): a variable that
 * may hold one (isComponentVariable), used anywhere else; a member of any
 * import with a component's name, as ui.Button(props); and a namespace
 * import anywhere but before a dot or in a type, or by a computed member, so
 * const all = ui, export { ui } and ui[name] are refused.
 */
function givesAComponent(variable, name) {
  if (isComponentVariable(variable)) {
    return !standsAsAComponent(name);
  }
  const [def] = variable.defs;
  if (def?.type !== "ImportBinding") {
    return false;
  }
  const { parent } = name;
  const namespace = def.node.type === "ImportNamespaceSpecifier";
  if (parent.type !== "MemberExpression" || parent.object !== name) {
    return namespace && !NAMESPACE_KEPT.has(parent.type);
  }
  if (parent.computed) {
    return namespace;
  }
  return isComponentName(parent.property.name) && !standsAsAComponent(parent);
}

/** The name that a call calls: a name, or a member's name after a dot. */
function calleeName(call) {
  const { callee } = call;
  if (callee.type === "Identifier") {
    return callee.name;
  }
  return callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier" ? callee.property.name : undefined;
}

/** Base UI's useRender, which makes an element with the props it takes, and mergeProps, which merges such props (wayToServerRule's spread). */
const PROPS_HELPERS = "/^(useRender|mergeProps)$/";

/** The tags of the elements that load a file, leave the page or post a form through an attribute (LOADING_ATTRIBUTE). */
const LOADING_TAG = /^(a|area|audio|base|body|button|embed|form|frame|iframe|image|img|input|link|meta|object|portal|script|source|table|td|th|track|use|video|feImage)$/;

/** SVG's presentation attributes that take a url(), which loads a file: a paint, a mask, a filter, a clip, a marker and a cursor. */
const PRESENTATION = /^(fill|stroke|mask|filter|clipPath|clip-path|markerStart|marker-start|markerMid|marker-mid|markerEnd|marker-end|cursor)$/i;

/**
 * The attributes that make an element load a file, leave the page or post a
 * form, in any case, as a spread's keys may name them, and SVG's
 * presentation attributes (PRESENTATION).
 */
const LOADING_ATTRIBUTE = new RegExp(
  `${/^(src|srcset|imagesrcset|href|xlinkhref|xlink:href|data|poster|action|formaction|ping|background|srcdoc|httpequiv|http-equiv|codebase|archive|manifest|dangerouslysetinnerhtml)$/.source}|${PRESENTATION.source}`,
  "i",
);

/** The attributes whose value is a list of addresses, each with its size: srcset and imagesrcset. */
const ADDRESS_LIST = /^(image)?srcset$/i;

/**
 * The CSS properties that take an image or a url(), as CSSOM, a style
 * object and a style map name them, in camel case or with hyphens, with or
 * without a vendor's prefix: a background, a mask, a border's image, a
 * list's image, a cursor, content, a shape, a filter, a clip, a marker, a
 * paint, a path and a reflection.
 */
const STYLE_LOADS =
  /^(-?(webkit|moz|ms|o)-?)?(background(-?image)?|mask(-?(image|border(-?source)?|box-?image(-?source)?))?|border-?image(-?source)?|list-?style(-?image)?|cursor|content|shape-?outside|(backdrop-?)?filter|clip-?path|marker(-?(start|mid|end))?|fill|stroke|offset-?path|box-?reflect)$/i;

/** The TypeScript wrappers of a value, which change only its type: as, satisfies, ! and <T>. */
const TYPE_WRAPPERS = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion"]);

/**
 * The text of a key as lint can read it: a string, a number, a template
 * with no values, or a const that holds one of those, through a type's
 * wrapper (constValue); ANY_KEY for any other, such as a parameter. So
 * image[`src`] and image[KEY], with const KEY = "src", read the key src.
 */
function keyText(node, constOf, seen = new Set()) {
  if (node.type === "Literal") {
    return String(node.value);
  }
  if (node.type === "TemplateLiteral") {
    return node.expressions.length === 0 ? (node.quasis[0]?.value.cooked ?? ANY_KEY) : ANY_KEY;
  }
  if (TYPE_WRAPPERS.has(node.type)) {
    return keyText(node.expression, constOf, seen);
  }
  if (node.type === "Identifier" && !seen.has(node)) {
    seen.add(node);
    const value = constOf(node);
    return value === undefined ? ANY_KEY : keyText(value, constOf, seen);
  }
  return ANY_KEY;
}

/** The key that a member reads, or that a property of an object literal or a pattern names, as lint can read it (keyText). */
function writtenKey(node, constOf) {
  const key = node.type === "MemberExpression" ? node.property : node.key;
  if (node.computed) {
    return keyText(key, constOf);
  }
  if (key.type === "Literal") {
    return String(key.value);
  }
  return key.type === "PrivateIdentifier" ? `#${key.name}` : key.name;
}

/** A node with the TypeScript wrappers and the optional chain around it, up to the outermost: what its parent reads. */
function unwrapped(node) {
  let top = node;
  while (TYPE_WRAPPERS.has(top.parent.type) || top.parent.type === "ChainExpression") {
    top = top.parent;
  }
  return top;
}

/**
 * Whether the function that a member gives is called or passed on: the
 * member, through a conditional's branch, a logical, a sequence's last
 * value and a type's wrapper, is called, stands before a dot (call, apply,
 * bind), is an argument, or is the value of a name, an assignment, a
 * default, a property, an item, a spread or an export. A read as a test, a
 * JSX attribute's value, a result or an operand is no such use.
 */
function passesOn(node) {
  let top = unwrapped(node);
  for (;;) {
    const { parent } = top;
    const branch = parent.type === "ConditionalExpression" && parent.test !== top;
    const last = parent.type === "SequenceExpression" && parent.expressions.at(-1) === top;
    if (!(branch || last || parent.type === "LogicalExpression")) {
      break;
    }
    top = unwrapped(parent);
  }
  const { parent } = top;
  switch (parent.type) {
    case "CallExpression":
    case "NewExpression":
    case "ArrayExpression":
    case "SpreadElement":
    case "ExportDefaultDeclaration":
    case "YieldExpression":
      return true;
    case "MemberExpression":
      return parent.object === top;
    case "VariableDeclarator":
      return parent.init === top;
    case "AssignmentExpression":
    case "AssignmentPattern":
      return parent.right === top;
    case "Property":
      return parent.value === top && parent.parent.type === "ObjectExpression";
    case "TaggedTemplateExpression":
      return parent.tag === top;
    default:
      return false;
  }
}

/** Whether an object pattern is the props of a component: the first parameter of a function with a component's name, maybe with a default. */
function isComponentPattern(pattern) {
  const held = pattern.parent.type === "AssignmentPattern" && pattern.parent.left === pattern ? pattern.parent : pattern;
  const fn = held.parent;
  return FUNCTION_VALUE.has(fn.type) || fn.type === "FunctionDeclaration" ? fn.params[0] === held && isComponentName(functionName(fn)) : false;
}

/** The name of a JSX attribute as it is written: its own, or its namespace and its own, as in xlink:href. */
const attributeName = (name) => (name.type === "JSXNamespacedName" ? `${name.namespace.name}:${name.name.name}` : name.name);

/**
 * A path of the server, as the URL parser gives an address its path: /v1,
 * /mcp, /openapi.json, /.well-known and the compatible API's /3, as Caddy
 * passes them on, and all of its /oauth-v1. eslint-rules.test.ts holds it to
 * SERVER_PATHS of scripts/guards/deploy.ts, which pins the Caddyfile.
 */
const SERVER_PATHNAME = /^\/(v1|mcp|openapi\.json|\.well-known|3|oauth-v1)(\/|$)/u;

/** Pages of the site at each depth, over HTTPS as an install serves it and over HTTP as the dev server does, from which a relative path is resolved. */
const PAGES = ["https", "http"].flatMap((scheme) => ["page", "a/page", "a/b/page", "a/b/c/page", "a/b/c/d/page"].map((path) => new URL(`${scheme}://nortfox.example/${path}`)));

/**
 * Whether a browser reads `text` as an address of a path of the server on
 * the page's own origin, from a page at any depth (PAGES). The URL parser
 * drops a leading or trailing space or control character and every tab and
 * line end, reads a backslash as a slash, takes https:/v1 on an HTTPS page
 * as a path, and resolves dot segments, %2e among them. A relative path,
 * such as v1/me, is read so only in an attribute that loads
 * (`relativeToo`): elsewhere a word such as "3" is no address.
 */
function reachesServer(text, relativeToo) {
  let start = 0;
  while (start < text.length && text.charCodeAt(start) <= 0x20) {
    start += 1;
  }
  if (!relativeToo && !/^(https?:|[/\\])/iu.test(text.slice(start).replaceAll(/[\t\n\r]/gu, ""))) {
    return false;
  }
  return PAGES.some((page) => {
    const url = URL.parse(text, page);
    return url !== null && url.origin === page.origin && SERVER_PATHNAME.test(url.pathname);
  });
}

/** A key of what a call of an operation answers, for the options but and answerKey. */
const ANSWER_KEY = {
  type: "object",
  properties: { key: { type: "string" }, answerOf: { type: "string" } },
  required: ["key", "answerOf"],
  additionalProperties: false,
};

/**
 * A list of refusals under a rule of its own, so a block that sets it
 * leaves the four guards' options alone. Each is one of fourteen:
 *
 * - { selector, message }: a selector, as no-restricted-syntax takes it.
 * - { global, message, beforeADot, members }: the global of that name, not
 *   a local of the same name, which a selector cannot tell apart. A name
 *   whose every definition the build drops, such as declare const fetch or
 *   a type-only import, is still the global (isAmbient). With beforeADot it
 *   may stand only before a dot, or be bound to its own method, so const
 *   here = location and f(location) are refused, and location.pathname is
 *   not; without, every use is refused. With members, only those may follow
 *   the dot, so location.valueOf() is refused.
 * - { spread: true, message }: a spread attribute that gives an object,
 *   through a const's name, a conditional or another spread (valuesOf),
 *   with a key of LOADING_ATTRIBUTE, a key that is not written, or a style
 *   that may load, as the style option reads one; and a
 *   spread that gives anything lint cannot read, such as a call's result or
 *   a parameter, on any element, components among them, which may pass it
 *   on to the DOM. A component's own props, spread whole onto a component or
 *   onto an element that loads nothing, and only spread, read or merged by
 *   mergeProps, are let through (isComponentProps): they come from where the
 *   component is used as JSX, whose attributes and spreads the guard reads.
 *   Base UI's useRender and mergeProps are read as such a spread, and are
 *   only called, under their own names. So a component is used only as JSX
 *   (givesAComponent): a component, or a member of an import with a
 *   component's name, stands only after new, before a dot, with instanceof,
 *   in a type, as the value of a const with a component's name, or in an
 *   export under a component's name, and a namespace import only before a
 *   dot. Button({ formAction }), rows.map(Row), const go = Button and
 *   export default Button are refused.
 * - { ownSource: true, message }: a path that starts with a dot and,
 *   resolved from its file's folder, lands outside the file's own src
 *   folder (sourceFolderOf), or names a kind of file that is not in
 *   SOURCE_KINDS, without ?url or ?raw, in each way to load a module: an
 *   import, a re-export, import(), require(), and a type's import().
 * - { memberKey, use, message }: a member whose key, as lint reads it, a
 *   template or a const too (writtenKey), matches the pattern in any case:
 *   with use "any", wherever it stands, and a destructuring or Reflect's
 *   or Object's way to it by such a key; with use "write", where it is
 *   written to (isWrittenTo), and a key of Object.assign or defineProperties
 *   onto an object that is there, or a key or an object that lint cannot
 *   read there.
 * - { calledMember, except, message }: a member of that name, by any key
 *   that lint reads, that is called or passed on (passesOn), but on the
 *   global that except names, called as it stands; a call of that name;
 *   Reflect's or Object's way to the member by its key; and a destructuring
 *   that takes it under another name, but a component's own prop, or under
 *   its own name and then calls it or passes it on.
 * - { module, message }: an import(), an export *, a require() or an
 *   import = require() of that module, from the repository's root, by a
 *   relative path in any case, with any ending of a script's or none, with or
 *   without %-escapes and a query (scriptOf): its namespace gives each export
 *   with no name written.
 * - { setter, nameAt, loads, message }: a member of that name, such as
 *   setAttribute, by any key that lint reads, wherever it stands but in a
 *   call as it stands whose argument at nameAt is a string, written as it
 *   stands, that the pattern loads does not match in any case: so no call,
 *   apply, bind, Reflect.apply, spread or other name; a destructuring of it,
 *   a call of that name, and Reflect's or Object's way to it by its key.
 * - { namedAs, message }: a name that the pattern matches, written whole
 *   where the code gives it back as a string: the key of a property, a
 *   class's member or an enum's member (Object.keys), a function's or a
 *   class's name, and the name of the binding that a function or a class
 *   with no name of its own is put in (its name), a JSX attribute's name
 *   (the keys of a component's props), an export's name (the keys of a
 *   namespace), and a regular expression's pattern (its source). With
 *   { but: { key, answerOf } } one key passes: what answerKey refuses.
 * - { answerKey: { key, answerOf }, message }: a key of a destructuring that
 *   takes it from what a call of the operation answerOf answers, as it
 *   stands (isKeyOfAnswer).
 * - { linkTo, message }: a <Link> or <NavLink> whose to is neither a path of
 *   the app as it stands (isAppPath) nor a call of appPath, imported under
 *   its own name from that module by a relative path, which checks the
 *   path at run time.
 * - { namespaceMember, from, message }: a member that the pattern matches,
 *   read after a dot, with or without ?., from a namespace import of a
 *   module that from matches, as Router.redirect. The same name on any other
 *   value, such as a string's replace, passes.
 * - { style: true, message }: a JSX style that may set a property that
 *   takes an image (STYLE_LOADS), a custom property or a key that is not
 *   written, from a value that is not written as it stands (isFixed), or
 *   that lint cannot read, but a component's own style (isComponentStyle);
 *   and SVG's presentation attributes (PRESENTATION) from such a value. A
 *   function is written as it stands: it holds no address.
 * - { serverAddress: true, message }: a string or a template that a browser
 *   reads as an address of a path of the server (reachesServer), and in an
 *   attribute that loads, each address of a srcset, relative too.
 */
const wayToServerRule = {
  meta: {
    type: "problem",
    schema: {
      type: "array",
      items: {
        anyOf: [
          {
            type: "object",
            properties: { selector: { type: "string" }, message: { type: "string" } },
            required: ["selector", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: {
              global: { type: "string" },
              beforeADot: { type: "boolean" },
              members: { type: "array", items: { type: "string" } },
              message: { type: "string" },
            },
            required: ["global", "beforeADot", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { spread: { const: true }, message: { type: "string" } },
            required: ["spread", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { ownSource: { const: true }, message: { type: "string" } },
            required: ["ownSource", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { memberKey: { type: "string" }, use: { enum: ["any", "write"] }, message: { type: "string" } },
            required: ["memberKey", "use", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { calledMember: { type: "string" }, except: { type: "string" }, message: { type: "string" } },
            required: ["calledMember", "except", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { module: { type: "string" }, message: { type: "string" } },
            required: ["module", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { setter: { type: "string" }, nameAt: { type: "integer", minimum: 0 }, loads: { type: "string" }, message: { type: "string" } },
            required: ["setter", "nameAt", "loads", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { namedAs: { type: "string" }, but: ANSWER_KEY, message: { type: "string" } },
            required: ["namedAs", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { answerKey: ANSWER_KEY, message: { type: "string" } },
            required: ["answerKey", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { linkTo: { type: "string" }, message: { type: "string" } },
            required: ["linkTo", "message"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { namespaceMember: { type: "string" }, from: { type: "string" }, message: { type: "string" } },
            required: ["namespaceMember", "from", "message"],
            additionalProperties: false,
          },
          ...["style", "serverAddress"].map((kind) => ({
            type: "object",
            properties: { [kind]: { const: true }, message: { type: "string" } },
            required: [kind, "message"],
            additionalProperties: false,
          })),
        ],
      },
    },
  },
  create(context) {
    const { sourceCode } = context;
    const keys = sourceCode.visitorKeys;
    const constOf = (name) => constValue(sourceCode, name);
    const visitors = {};
    const on = (selector, visit) => {
      const earlier = visitors[selector];
      visitors[selector] = (node) => {
        earlier?.(node);
        visit(node);
      };
    };
    // Whether the objects that `value` gives as attributes hold a key that loads, or a key that is not written,
    // or whether `value` gives a value that lint cannot read, such as a call's result or a parameter: with
    // `propsPass`, a component's own props pass (isComponentProps).
    const givesLoading = (value, done, propsPass) =>
      [...valuesOf(value, keys, constOf, isAttributes)].some(([found, path]) => {
        if (!isAttributes(found, path)) {
          // A literal and the global undefined give no key.
          const none = found.type === "Literal" || (found.type === "Identifier" && found.name === "undefined" && (variableOf(sourceCode, found)?.defs.length ?? 0) === 0);
          const unread = !none && valueFields(found, path, keys, constOf).length === 0;
          return unread && !(propsPass && isComponentProps(sourceCode, found, path));
        }
        if (done.has(found)) {
          return false;
        }
        done.add(found);
        return found.properties.some((property) => {
          if (property.type === "SpreadElement") {
            return givesLoading(property.argument, done, propsPass);
          }
          const key = propertyKey(property);
          return key === ANY_KEY || LOADING_ATTRIBUTE.test(key) || (/^style$/i.test(key) && styleLoads(property.value, new Set()));
        });
      });
    const keyOf = (node) => writtenKey(node, constOf);
    // Whether a destructuring takes that key, into one name, from what a call of the operation answers, as it stands: const { location: address } = await client.startOidcLink(input, options).
    const isKeyOfAnswer = (node, { key, answerOf }) => {
      const declared = node.parent.parent;
      const call = declared.type === "VariableDeclarator" && declared.id === node.parent && declared.init?.type === "AwaitExpression" ? declared.init.argument : undefined;
      return node.parent.type === "ObjectPattern" && keyOf(node) === key && node.value.type === "Identifier" && call?.type === "CallExpression" && call.callee.type === "MemberExpression" && !call.callee.computed && call.callee.property.name === answerOf;
    };
    // A literal and the global undefined give nothing.
    const givesNothing = (node) => node.type === "Literal" || (node.type === "Identifier" && node.name === "undefined" && (variableOf(sourceCode, node)?.defs.length ?? 0) === 0);
    // A value that lint cannot read on: no const, no object literal, no branch to follow (valueFields).
    const unread = (node, path) => !givesNothing(node) && valueFields(node, path, keys, constOf).length === 0;
    // Whether a value is written as it stands: each part of it a literal, a template, a const of one of those, or a function.
    const isFixed = (value) =>
      [...valuesOf(value, keys, constOf, (node) => FUNCTION_VALUE.has(node.type))].every(
        ([found, path]) => FUNCTION_VALUE.has(found.type) || found.type === "TemplateLiteral" || !unread(found, path),
      );
    // A component's own style: the style of its props' pattern, or props.style, which come from where the component
    // is used as JSX, whose style the guard reads.
    const isComponentStyle = (node, path) => {
      if (node.type !== "Identifier") {
        return false;
      }
      if (path.length === 1 && path[0] === "style") {
        return isComponentProps(sourceCode, node, []);
      }
      const variable = variableOf(sourceCode, node);
      const def = variable?.defs[0];
      const held = def?.name.parent.type === "AssignmentPattern" ? def.name.parent : def?.name;
      const property = held?.parent;
      return (
        path.length === 0 &&
        def?.type === "Parameter" &&
        def.node.parent.type !== "ExportDefaultDeclaration" &&
        property.type === "Property" &&
        property.value === held &&
        propertyKey(property) === "style" &&
        isComponentPattern(property.parent) &&
        variable.references.every(({ identifier }) => !isWrittenTo(unwrapped(identifier)))
      );
    };
    // Whether a style object that `value` gives sets a property that takes an image, a custom property or a key that
    // is not written, from a value that is not written as it stands, or whether `value` gives a style that lint
    // cannot read, but a component's own.
    function styleLoads(value, done) {
      return [...valuesOf(value, keys, constOf, isAttributes)].some(([found, path]) => {
        if (!isAttributes(found, path)) {
          return unread(found, path) && !isComponentStyle(found, path);
        }
        if (done.has(found)) {
          return false;
        }
        done.add(found);
        return found.properties.some((property) => {
          if (property.type === "SpreadElement") {
            return styleLoads(property.argument, done);
          }
          const key = keyOf(property);
          return (key === ANY_KEY || key.startsWith("--") || STYLE_LOADS.test(key)) && !isFixed(property.value);
        });
      });
    }
    // Whether the objects that `value` gives hold a key that `named` takes, or one that is not written, or whether
    // `value` gives one that lint cannot read.
    const givesKey = (value, named, done) =>
      [...valuesOf(value, keys, constOf, isAttributes)].some(([found, path]) => {
        if (!isAttributes(found, path)) {
          return unread(found, path);
        }
        if (done.has(found)) {
          return false;
        }
        done.add(found);
        return found.properties.some((property) => {
          if (property.type === "SpreadElement") {
            return givesKey(property.argument, named, done);
          }
          const key = keyOf(property);
          return key === ANY_KEY || named(key);
        });
      });
    // The method of a global object that a call calls, such as assign of Object.assign, or undefined.
    const methodOf = (call, object) =>
      call.callee.type === "MemberExpression" && call.callee.object.type === "Identifier" && call.callee.object.name === object ? keyOf(call.callee) : undefined;
    for (const option of context.options) {
      if ("selector" in option) {
        on(option.selector, (node) => {
          context.report({ node, message: option.message });
        });
      } else if ("global" in option) {
        on("Program:exit", (program) => {
          const scope = sourceCode.getScope(program);
          const variable = scope.set.get(option.global);
          // A name whose every definition the build drops is still the global (isAmbient).
          const hidden = sourceCode.scopeManager.scopes.flatMap((inner) => {
            const local = inner.set.get(option.global);
            return local !== undefined && local.defs.length > 0 && local.defs.every(isAmbient) ? local.references : [];
          });
          const references = [
            ...(variable !== undefined && variable.defs.length === 0 ? variable.references : []),
            ...scope.through.filter((reference) => reference.identifier.name === option.global),
            ...hidden,
          ];
          const listed = (name) => option.members === undefined || option.members.includes(name.parent.property.name);
          for (const { identifier, isValueReference } of references) {
            const passes =
              isValueReference === false || (option.beforeADot && ((standsBeforeADot(identifier) && listed(identifier)) || bindsItsOwnMethod(identifier)));
            if (!passes) {
              context.report({ node: identifier, message: option.message });
            }
          }
        });
      } else if ("ownSource" in option) {
        const own = sourceFolderOf(context.filename);
        const check = (node) => {
          if (node?.type !== "Literal" || typeof node.value !== "string" || !node.value.startsWith(".")) {
            return;
          }
          const [, file, query = ""] = /^([^?#]*)(?:\?([^#]*))?/su.exec(node.value);
          const target = relative(own, resolve(dirname(context.filename), file));
          const params = new URLSearchParams(query);
          const asset = params.has("url") || params.has("raw");
          if (target === ".." || target.startsWith(`..${sep}`) || isAbsolute(target) || !(asset || SOURCE_KINDS.has(extname(file)))) {
            context.report({ node, message: option.message });
          }
        };
        on("ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType", (node) => {
          check(node.source);
        });
        on('CallExpression[callee.name="require"]', (node) => {
          check(node.arguments[0]);
        });
        on("TSExternalModuleReference", (node) => {
          check(node.expression);
        });
      } else if ("memberKey" in option) {
        const pattern = new RegExp(option.memberKey, "i");
        const named = (key) => typeof key === "string" && pattern.test(key);
        on("MemberExpression", (node) => {
          if (named(keyOf(node)) && (option.use === "any" || isWrittenTo(unwrapped(node)))) {
            context.report({ node, message: option.message });
          }
        });
        if (option.use === "any") {
          // A destructuring takes the member under any name, and Reflect's and Object's ways read it by its key.
          on("ObjectPattern > Property", (node) => {
            if (named(keyOf(node))) {
              context.report({ node, message: option.message });
            }
          });
          on("CallExpression", (node) => {
            const byKey = [methodOf(node, "Reflect"), methodOf(node, "Object")].some((method) => method !== undefined);
            if (byKey && node.arguments.some((argument) => named(keyText(argument, constOf)))) {
              context.report({ node, message: option.message });
            }
          });
        }
        if (option.use === "write") {
          // Object.assign and defineProperties set each key that their objects give, onto an object that is there.
          on("CallExpression", (node) => {
            const method = methodOf(node, "Object");
            const [target, ...given] = node.arguments;
            if ((method === "assign" || method === "defineProperties") && target !== undefined && target.type !== "ObjectExpression") {
              if ((method === "assign" ? given : given.slice(0, 1)).some((value) => givesKey(value, named, new Set()))) {
                context.report({ node, message: option.message });
              }
            }
          });
        }
      } else if ("calledMember" in option) {
        const name = option.calledMember;
        on("MemberExpression", (node) => {
          const except = node.object.type === "Identifier" && node.object.name === option.except && unwrapped(node).parent.callee === unwrapped(node);
          if (keyOf(node) === name && !except && passesOn(node)) {
            context.report({ node, message: option.message });
          }
        });
        // A call of a name taken by a destructuring, and Reflect's and Object's ways to read a member by its key.
        on("CallExpression, NewExpression", (node) => {
          const callee = node.callee.type === "Identifier" ? node.callee.name : undefined;
          const byKey = [methodOf(node, "Reflect"), methodOf(node, "Object")].some((method) => method !== undefined) && node.arguments.some((argument) => keyText(argument, constOf) === name);
          if (callee === name || byKey) {
            context.report({ node, message: option.message });
          }
        });
        // A destructuring that takes the member under another name, but a component's own prop. Under its own name,
        // the name is the member still, so it is only read: not called or passed on (passesOn), as open.call(w, url),
        // const away = open or [open] would.
        on("ObjectPattern > Property", (node) => {
          const value = node.value.type === "AssignmentPattern" ? node.value.left : node.value;
          if (keyOf(node) !== name || isComponentPattern(node.parent)) {
            return;
          }
          if (!(value.type === "Identifier" && value.name === name)) {
            context.report({ node, message: option.message });
            return;
          }
          for (const { identifier } of variableOf(sourceCode, value)?.references ?? []) {
            if (identifier !== value && passesOn(identifier)) {
              context.report({ node: identifier, message: option.message });
            }
          }
        });
      } else if ("module" in option) {
        const target = scriptOf(ROOT, option.module);
        const check = (source) => {
          if (source?.type === "Literal" && typeof source.value === "string" && source.value.startsWith(".") && scriptOf(dirname(context.filename), source.value) === target) {
            context.report({ node: source, message: option.message });
          }
        };
        on("ImportExpression, ExportAllDeclaration", (node) => {
          check(node.source);
        });
        on('CallExpression[callee.name="require"]', (node) => {
          check(node.arguments[0]);
        });
        on("TSExternalModuleReference", (node) => {
          check(node.expression);
        });
      } else if ("setter" in option) {
        const name = option.setter;
        const loads = new RegExp(option.loads, "i");
        const report = (node) => {
          context.report({ node, message: option.message });
        };
        // The member by any key that lint reads, but called as it stands with a name that is written and loads nothing.
        on("MemberExpression", (node) => {
          if (keyOf(node) !== name) {
            return;
          }
          const top = unwrapped(node);
          const given = top.parent.type === "CallExpression" && top.parent.callee === top ? top.parent.arguments[option.nameAt] : undefined;
          if (!(given?.type === "Literal" && typeof given.value === "string" && !loads.test(given.value))) {
            report(node);
          }
        });
        // A destructuring that takes it under any name, a call of that name, and Reflect's and Object's ways to it by its key.
        on("ObjectPattern > Property", (node) => {
          if (keyOf(node) === name) {
            report(node);
          }
        });
        on("CallExpression, NewExpression", (node) => {
          const byKey = [methodOf(node, "Reflect"), methodOf(node, "Object")].some((method) => method !== undefined) && node.arguments.some((argument) => keyText(argument, constOf) === name);
          if ((node.callee.type === "Identifier" && node.callee.name === name) || byKey) {
            report(node);
          }
        });
      } else if ("namedAs" in option) {
        const pattern = new RegExp(option.namedAs, "u");
        const named = (key) => typeof key === "string" && pattern.test(key);
        const report = (node) => {
          context.report({ node, message: option.message });
        };
        const nameOf = (node) => (node.type === "Literal" ? String(node.value) : node.name);
        // A function or a class with no name of its own, maybe in a type's wrapper, takes the name of the binding it is put in.
        const takesName = (value) => {
          let inner = value;
          while (TYPE_WRAPPERS.has(inner.type)) {
            inner = inner.expression;
          }
          return inner.type === "ArrowFunctionExpression" || ((inner.type === "FunctionExpression" || inner.type === "ClassExpression") && inner.id === null);
        };
        on(":matches(Property, PropertyDefinition, MethodDefinition, AccessorProperty, TSAbstractPropertyDefinition, TSAbstractMethodDefinition, TSAbstractAccessorProperty)", (node) => {
          if (named(keyOf(node)) && !(option.but !== undefined && isKeyOfAnswer(node, option.but))) {
            report(node);
          }
        });
        on("TSEnumMember", (node) => {
          if (named(nameOf(node.id))) {
            report(node);
          }
        });
        on(":matches(FunctionDeclaration, FunctionExpression, ClassDeclaration, ClassExpression)", (node) => {
          if (node.id !== null && named(node.id.name)) {
            report(node.id);
          }
        });
        on("VariableDeclarator", (node) => {
          if (node.id.type === "Identifier" && named(node.id.name) && node.init !== null && takesName(node.init)) {
            report(node.id);
          }
        });
        on(":matches(AssignmentPattern, AssignmentExpression)", (node) => {
          if (node.left.type === "Identifier" && named(node.left.name) && takesName(node.right)) {
            report(node.left);
          }
        });
        on("JSXAttribute", (node) => {
          if (node.name.type === "JSXIdentifier" && named(node.name.name)) {
            report(node.name);
          }
        });
        on("ExportSpecifier", (node) => {
          if (named(nameOf(node.exported))) {
            report(node.exported);
          }
        });
        on("Literal", (node) => {
          if (node.regex !== undefined && named(node.regex.pattern)) {
            report(node);
          }
        });
      } else if ("answerKey" in option) {
        on("ObjectPattern > Property", (node) => {
          if (isKeyOfAnswer(node, option.answerKey)) {
            context.report({ node, message: option.message });
          }
        });
      } else if ("linkTo" in option) {
        const target = resolve(ROOT, option.linkTo).toLowerCase();
        // A call of the module's appPath, imported under its own name by a relative path, with or without a query.
        const checked = (value) => {
          if (value.type !== "CallExpression" || value.callee.type !== "Identifier" || value.callee.name !== "appPath") {
            return false;
          }
          const def = variableOf(sourceCode, value.callee)?.defs[0];
          if (def?.type !== "ImportBinding" || def.node.type !== "ImportSpecifier" || (def.node.imported.name ?? def.node.imported.value) !== "appPath") {
            return false;
          }
          const source = def.parent.source.value;
          const [file = ""] = /^[^?#]*/u.exec(source) ?? [];
          return source.startsWith(".") && resolve(dirname(context.filename), file).toLowerCase() === target;
        };
        on(`${ROUTER_LINK} > JSXAttribute[name.name="to"]`, (node) => {
          const { value } = node;
          const asItStands = value?.type === "Literal" && typeof value.value === "string" && isAppPath(value.value);
          if (!asItStands && !(value?.type === "JSXExpressionContainer" && checked(value.expression))) {
            context.report({ node, message: option.message });
          }
        });
      } else if ("namespaceMember" in option) {
        const from = new RegExp(option.from, "u");
        const named = new RegExp(option.namespaceMember, "u");
        // A member of the module's namespace import, read after a dot, with or without ?.: Router.redirect. A string's
        // replace is no such member. The namespace by a computed member or as a value is the spread's (givesAComponent).
        on("ImportNamespaceSpecifier", (node) => {
          if (!from.test(String(node.parent.source.value))) {
            return;
          }
          for (const { identifier } of sourceCode.getDeclaredVariables(node)[0]?.references ?? []) {
            const { parent } = identifier;
            if (parent.type === "MemberExpression" && parent.object === identifier && !parent.computed && named.test(parent.property.name)) {
              context.report({ node: parent, message: option.message });
            }
          }
        });
      } else if ("style" in option) {
        on("JSXAttribute", (node) => {
          const name = attributeName(node.name);
          if (node.value?.type !== "JSXExpressionContainer") {
            return;
          }
          const { expression } = node.value;
          if (/^style$/i.test(name) ? styleLoads(expression, new Set()) : PRESENTATION.test(name) && !isFixed(expression)) {
            context.report({ node, message: option.message });
          }
        });
      } else if ("serverAddress" in option) {
        on("Literal", (node) => {
          if (typeof node.value !== "string") {
            return;
          }
          const attribute = node.parent.type === "JSXAttribute" && node.parent.value === node ? attributeName(node.parent.name) : "";
          const loads = LOADING_ATTRIBUTE.test(attribute);
          // Each address of a srcset, before its size.
          const addresses = loads && ADDRESS_LIST.test(attribute) ? [node.value, ...node.value.split(",").map((candidate) => candidate.trim().split(/\s+/u)[0] ?? "")] : [node.value];
          if (addresses.some((address) => reachesServer(address, loads))) {
            context.report({ node, message: option.message });
          }
        });
        on("TemplateLiteral", (node) => {
          if (reachesServer(node.quasis[0]?.value.cooked ?? "", false)) {
            context.report({ node, message: option.message });
          }
        });
      } else {
        on("JSXSpreadAttribute", (node) => {
          const tag = node.parent.name;
          if (givesLoading(node.argument, new Set(), !(tag.type === "JSXIdentifier" && LOADING_TAG.test(tag.name)))) {
            context.report({ node, message: option.message });
          }
        });
        // Base UI's useRender makes an element with the props it takes, and mergeProps merges such props:
        // each is read as a spread onto a component. A mergeProps call is read where it stands.
        const readProps = (value) => {
          if (!(value.type === "CallExpression" && calleeName(value) === "mergeProps") && givesLoading(value, new Set(), true)) {
            context.report({ node: value, message: option.message });
          }
        };
        on("CallExpression", (node) => {
          const name = calleeName(node);
          if (name === "mergeProps") {
            node.arguments.forEach(readProps);
          } else if (name === "useRender") {
            const [options] = node.arguments;
            if (options?.type !== "ObjectExpression" || options.properties.some((property) => property.type !== "Property" || propertyKey(property) === ANY_KEY)) {
              context.report({ node, message: option.message });
            } else {
              options.properties.filter((property) => propertyKey(property) === "props").forEach((property) => {
                readProps(property.value);
              });
            }
          }
        });
        // A component is used only as JSX, so its props come from attributes and spreads that the guard reads.
        on("Program:exit", () => {
          for (const variable of sourceCode.scopeManager.scopes.flatMap((scope) => scope.variables)) {
            for (const reference of variable.references) {
              if (reference.isValueReference && !reference.init && reference.identifier.type === "Identifier" && givesAComponent(variable, reference.identifier)) {
                context.report({ node: reference.identifier, message: option.message });
              }
            }
          }
        });
      }
    }
    return visitors;
  },
};

/**
 * The browsers that the web app supports (deploy/README.md, The browsers;
 * the owner's choice of 2026-12-06, #169): Chrome and Edge 111 and later,
 * Safari 16.4 and later, and Firefox 128 and later. It is the list that
 * Tailwind 4, which draws the styles, states, so the styles and the code
 * have the same floor. apps/web/vite.config.ts builds for them
 * (build.target), and scripts/guards/eslint-rules.test.ts holds the build
 * and the README to this line.
 */
const BROWSERS = { chrome: 111, edge: 111, safari: 16.4, firefox: 128 };

/** The browsers of BROWSERS, by their names. */
const BROWSER_NAMES = { chrome: "Chrome", edge: "Edge", safari: "Safari", firefox: "Firefox" };

/** A browser that has no version of a built-in yet. */
const NONE = Infinity;

/**
 * The built-ins of JavaScript and of the URL API that browsers added late,
 * each with the first version of Chrome, Edge, Safari and Firefox that has
 * it with no flag and no prefix (NONE where a browser has none yet). The
 * source is MDN's browser-compat-data 8.1.12, of 2026-12-03: its
 * javascript.builtins, and api.URL and api.URLPattern. A name with no dot is
 * a global; X.y is a member of the global X; .y is a method of a built-in's
 * values, which lint reads by its name on any value, since it does not know
 * a value's type: only those whose names no older built-in uses, so not an
 * Iterator's map or filter, which an array has, and not a getter, which
 * gives undefined where it is missing. The members of a late global, such
 * as Temporal's, need the global first. The rule refuses each one that a
 * browser of its target lacks (browserTargetRule). toSorted, Intl.Segmenter
 * and the others that the target has are listed too: Vite's default target
 * before #169, Firefox 114, lacked them.
 */
const LATE_BUILT_INS = [
  // [name, Chrome, Edge, Safari, Firefox]
  ["AsyncDisposableStack", 134, 134, 27.3, 141],
  ["DisposableStack", 134, 134, 27.3, 141],
  ["Float16Array", 135, 135, 18.2, 129],
  ["Iterator", 122, 122, 18.4, 131],
  ["SuppressedError", 134, 134, 27.3, 141],
  ["Temporal", 144, 144, 27.3, 139],
  ["URLPattern", 95, 95, 26, 142],
  ["Array.fromAsync", 121, 121, 16.4, 115],
  ["Atomics.pause", 133, 133, 18.4, 137],
  ["Atomics.waitAsync", 90, 90, 16.4, 145],
  ["Error.captureStackTrace", 3, 79, 17.2, 138],
  ["Error.isError", 134, 134, NONE, 138],
  ["Intl.DurationFormat", 129, 129, 16.4, 136],
  ["Intl.Segmenter", 87, 87, 14.1, 125],
  ["JSON.isRawJSON", 114, 114, 18.4, 135],
  ["JSON.rawJSON", 114, 114, 18.4, 135],
  ["Map.groupBy", 117, 117, 17.4, 119],
  ["Math.f16round", 135, 135, 18.2, 129],
  ["Math.sumPrecise", 147, 147, 26.2, 137],
  ["Object.groupBy", 117, 117, 17.4, 119],
  ["Promise.try", 128, 128, 18.2, 134],
  ["Promise.withResolvers", 119, 119, 17.4, 121],
  ["RegExp.escape", 136, 136, 18.2, 134],
  ["Symbol.asyncDispose", 127, 127, 27.3, 141],
  ["Symbol.dispose", 125, 125, 27.3, 141],
  ["Uint8Array.fromBase64", 140, 140, 18.2, 133],
  ["Uint8Array.fromHex", 140, 140, 18.2, 133],
  ["URL.canParse", 120, 120, 17, 115],
  ["URL.parse", 126, 126, 18, 126],
  // A Set's methods of sets, and those of an Iterator's helpers whose names no older built-in has.
  ...["union", "intersection", "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf", "isDisjointFrom"].map((name) => [`.${name}`, 122, 122, 17, 127]),
  ...["take", "drop", "toArray"].map((name) => [`.${name}`, 122, 122, 18.4, 131]),
  // An array's copying methods, and a string's well-formed ones.
  ...["toSorted", "toReversed", "toSpliced"].map((name) => [`.${name}`, 110, 110, 16, 115]),
  ...["isWellFormed", "toWellFormed"].map((name) => [`.${name}`, 111, 111, 16.4, 119]),
  // An ArrayBuffer's transfer, a DataView's half floats, a Map's and a WeakMap's getOrInsert, and a Uint8Array's base64 and hex.
  ...["transfer", "transferToFixedLength"].map((name) => [`.${name}`, 114, 114, 17.4, 122]),
  ...["getFloat16", "setFloat16"].map((name) => [`.${name}`, 135, 135, 18.2, 129]),
  ...["getOrInsert", "getOrInsertComputed"].map((name) => [`.${name}`, 145, 145, 26.2, 144]),
  ...["toBase64", "toHex", "setFromBase64", "setFromHex"].map((name) => [`.${name}`, 140, 140, 18.2, 133]),
  // An Intl.Locale's information, and a Date's Temporal instant.
  ...["getCalendars", "getCollations", "getHourCycles", "getNumberingSystems", "getTextInfo", "getTimeZones", "getWeekInfo"].map((name) => [`.${name}`, 130, 130, 17, 153]),
  [".toTemporalInstant", 144, 144, 27.3, 139],
];

/**
 * A regular expression's v flag, with the first version of Chrome, Edge,
 * Safari and Firefox that has it (browser-compat-data 8.1.12,
 * javascript.builtins.RegExp.unicodeSets). Vite does not lower it: it
 * writes a literal with it as a call of RegExp, which throws in a browser
 * that lacks the flag.
 */
const V_FLAG = ["The v flag of a regular expression", 112, 112, 17, 116];

/** The global object by its names, before whose dot a global stands too: window.URL is URL. */
const GLOBAL_OBJECTS = new Set(globalObjects);

/**
 * Code that runs in the browser calls only the built-ins that each browser
 * of its target has (LATE_BUILT_INS; #169). Vite lowers most syntax to its
 * target, but not a regular expression's v flag (V_FLAG), and it adds no
 * built-in that a browser lacks. It refuses a late global used as a value,
 * by its own name or after the global object's dot; a late member of a
 * global by any key that lint reads, a template or a const too, with or
 * without ?., after the global object too, and taken by a destructuring;
 * and a call of a late method by its name on any value. It reads through
 * a TypeScript wrapper, as in (URL as typeof URL).parse. A local of the same
 * name is not the global, but a name whose every definition the build
 * drops is (isAmbient), as in declare const URL. It refuses the v flag in a
 * literal, and in a call of RegExp whose flags lint reads. Like the other
 * guards, it reads what is written: a name built at run time is not seen.
 * It knows JavaScript's built-ins and the URL API, not the DOM's.
 */
const browserTargetRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: Object.fromEntries(Object.keys(BROWSERS).map((browser) => [browser, { type: "number" }])),
        required: Object.keys(BROWSERS),
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { sourceCode } = context;
    const [target] = context.options;
    const browsers = Object.keys(BROWSERS);
    const supported = `${BROWSER_NAMES.chrome} and ${BROWSER_NAMES.edge} ${String(target.chrome)}, ${BROWSER_NAMES.safari} ${String(target.safari)} and ${BROWSER_NAMES.firefox} ${String(target.firefox)} and later`;
    // What the rule says of a late built-in that a browser of the target lacks, or undefined when each of them has it.
    const lateMessage = ([name, ...versions]) => {
      const lacking = browsers.flatMap((browser, index) => (versions[index] > target[browser] ? [[browser, versions[index]]] : []));
      const told = lacking.map(([browser, version], index) =>
        version === NONE ? `${BROWSER_NAMES[browser]} has none yet` : `${BROWSER_NAMES[browser]} ${index === 0 ? "has it " : ""}from ${String(version)}`,
      );
      if (lacking.length === 0) {
        return undefined;
      }
      const list = told.length === 1 ? told[0] : `${told.slice(0, -1).join(", ")} and ${told.at(-1)}`;
      return `${name} is newer than the browsers that the web app supports, ${supported} (deploy/README.md, The browsers): ${list}. Write it with what each of them has.`;
    };
    // Each late built-in that a browser of the target lacks, with what the rule says of it.
    const late = new Map();
    for (const entry of LATE_BUILT_INS) {
      const message = lateMessage(entry);
      if (message !== undefined) {
        late.set(entry[0], message);
      }
    }
    const vFlag = lateMessage(V_FLAG);
    const constOf = (name) => constValue(sourceCode, name);
    const report = (node, name) => {
      context.report({ node, message: late.get(name) });
    };
    // The v flag in the flags that a call of RegExp, which `node` stands for, gives as its second argument.
    const flagsOf = (node) => {
      const top = unwrapped(node);
      const call = top.parent;
      const flags = (call.type === "CallExpression" || call.type === "NewExpression") && call.callee === top && call.arguments.length > 1 ? keyText(call.arguments[1], constOf) : undefined;
      if (vFlag !== undefined && typeof flags === "string" && flags.includes("v")) {
        context.report({ node: call.arguments[1], message: vFlag });
      }
    };
    // The members of a global that `node` stands for, through a TypeScript wrapper: its own late members, read after a dot or taken by a destructuring.
    const members = (node, owner) => {
      const top = unwrapped(node);
      const { parent } = top;
      if (parent.type === "MemberExpression" && parent.object === top) {
        const key = writtenKey(parent, constOf);
        if (typeof key === "string" && late.has(`${owner}.${key}`)) {
          report(parent, `${owner}.${key}`);
        }
      } else if (parent.type === "VariableDeclarator" && parent.init === top && parent.id.type === "ObjectPattern") {
        for (const property of parent.id.properties) {
          const key = property.type === "Property" ? writtenKey(property, constOf) : undefined;
          if (typeof key === "string" && late.has(`${owner}.${key}`)) {
            report(property, `${owner}.${key}`);
          }
        }
      }
    };
    // A global by its own name, or after the global object's dot.
    const lateGlobal = (node, name) => {
      if (late.has(name)) {
        report(node, name);
      } else {
        if (name === "RegExp") {
          flagsOf(node);
        }
        members(node, name);
      }
    };
    return {
      "Program:exit"(program) {
        const scope = sourceCode.getScope(program);
        // A name whose every definition the build drops, as in declare const URL, is still the global (isAmbient).
        const ambient = sourceCode.scopeManager.scopes.flatMap((inner) => [...inner.set.values()].filter((variable) => variable.defs.length > 0 && variable.defs.every(isAmbient)));
        const references = [
          ...[...scope.set.values()].filter((variable) => variable.defs.length === 0).flatMap((variable) => variable.references),
          ...scope.through,
          ...ambient.flatMap((variable) => variable.references),
        ];
        for (const { identifier, isValueReference } of references) {
          if (isValueReference === false) {
            continue;
          }
          const top = unwrapped(identifier);
          if (GLOBAL_OBJECTS.has(identifier.name) && top.parent.type === "MemberExpression" && top.parent.object === top) {
            const key = writtenKey(top.parent, constOf);
            if (typeof key === "string") {
              lateGlobal(top.parent, key);
            }
          } else {
            lateGlobal(identifier, identifier.name);
          }
        }
      },
      Literal(node) {
        if (vFlag !== undefined && node.regex?.flags.includes("v") === true) {
          context.report({ node, message: vFlag });
        }
      },
      MemberExpression(node) {
        const key = writtenKey(node, constOf);
        const top = unwrapped(node);
        if (typeof key === "string" && late.has(`.${key}`) && top.parent.type === "CallExpression" && top.parent.callee === top) {
          report(node, `.${key}`);
        }
      },
    };
  },
};

/** The repository's own rules, beside the four core rules of guards(). */
const nortfox = {
  rules: { "screen-text": screenTextRule, "no-way-to-server": wayToServerRule, "no-path-to-another-part": pathsStayInTheirPart, "browser-target": browserTargetRule },
};

/** The four rules, each with every restriction from `parts`. */
function guards(...parts) {
  const all = (key) => parts.flatMap((part) => part[key] ?? []);
  return {
    "no-restricted-imports": ["error", { patterns: all("imports") }],
    "no-restricted-syntax": ["error", ...all("syntax")],
    "no-restricted-globals": ["error", ...all("globals")],
    "no-restricted-properties": ["error", ...all("properties")],
  };
}

const engineImports = onlyImports([], "The engine imports nothing from the repository.");

const uiImports = onlyImports(["@nortfox/engine", "@nortfox/i18n"], "packages/ui may import i18n and the engine.");

const lucideMessage =
  "Import each Lucide icon by name from lucide-react. lucide-react/dynamic makes a chunk per icon, and its other paths are its own (plan 2.2).";

/** Lucide's icons come by name from the package itself, never through a path inside it. */
const lucideByName = {
  imports: [{ regex: "^lucide-react/", message: lucideMessage }],
  syntax: dynamicImportsOf("^lucide-react/", lucideMessage),
};

/** Node's globals, which the browser does not have. */
const nodeGlobals = ["process", "Buffer", "require", "module", "__dirname", "__filename", "global"];
const nodeGlobalMessage =
  "packages/ui runs in the browser: its source uses no Node global. Only its tests that run in Node, *.test.ts, and its scripts may.";

/**
 * packages/ui's source and its browser tests run in the browser, so they
 * import no Node module and use no Node global, by its own name or through
 * the global object. Its tests that run in Node and the build's plugin in
 * scripts/ read files, and may. packages/ui/tsconfig.browser.json checks the
 * source's types without the Node types too.
 */
const uiRunsInBrowser = {
  globals: nodeGlobals.map((name) => ({ name, message: nodeGlobalMessage })),
  properties: globalObjects.flatMap((object) =>
    nodeGlobals.filter((name) => name !== object).map((property) => ({ object, property, message: nodeGlobalMessage })),
  ),
  syntax: everyImportOf(
    `^(node:|(${nodeModuleNames.join("|")})(/|$))`,
    "packages/ui runs in the browser: its source imports no Node module. Only its tests that run in Node, *.test.ts, and its scripts may.",
  ),
};

const consoleMessage = "packages/ui writes nothing to the console, so no token from an address reaches it (plan 2.12).";

/** No console, also through the global object; the rule no-console sees the bare name. */
const noConsole = {
  properties: globalObjects.map((object) => ({ object, property: "console", message: consoleMessage })),
};

const elementMessage =
  "Only packages/ui/src/theme/apply.ts makes an element that loads a file, with an address from a ?url import (plan 2.12). Render elements with JSX.";

/** The tag names of the elements that load a file or hold CSS or code. */
const loadingTags = "/^(link|style|script)$/i";

/** React DOM's resource hints, each of which puts a <link> or a <script> in the page's head. */
const resourceHints = "/^(preinit|preinitModule|preload|preloadModule|preconnect|prefetchDNS)$/";

/** A value that is an argument of a call, such as a test's getByRole("link"), or a type: it names no element to make. */
const notATagValue = ":not(:matches(CallExpression, NewExpression) > .arguments, TSLiteralType > .literal)";

/**
 * No element made by hand, nor a <link>, <style> or <script>: theme/apply.ts
 * makes the one <link>. createElement and React DOM's resource hints are
 * refused by any spelling, a call, a member, an import under another name or
 * a destructuring; React's JSX runtime, whose jsx("link") is JSX by another
 * name, is not imported; and a tag's name is no value, such as
 * const Tag = "link" or as="link", but as an argument of a call or as a
 * type. Like the screen-text rule, it reads what is written: a name built
 * from parts at run time is not seen. The browser tests of packages/ui cover
 * what it cannot read, at run time: their setup watches the page from before
 * a file's first test to a short while after its last, and a <link>, <style>
 * or <script> that is added fails a test, or the file when it lands after
 * the last test, and so does a frame or a shadow root, which the watch does
 * not see into (packages/ui/test/added-elements.ts).
 */
const elementsOnlyInApply = {
  imports: [{ regex: "^react/jsx(-dev)?-runtime$", message: elementMessage }],
  syntax: [
    { selector: "Identifier[name=/^createElement(NS)?$/]", message: elementMessage },
    { selector: "Literal[value=/^createElement(NS)?$/]", message: elementMessage },
    { selector: `Identifier[name=${resourceHints}]`, message: elementMessage },
    { selector: `Literal[value=${resourceHints}]`, message: elementMessage },
    ...dynamicImportsOf("^react/jsx(-dev)?-runtime$", elementMessage),
    // In JSX, a name in capitals is a component, such as a router's <Link>.
    { selector: "JSXOpeningElement[name.name=/^(link|style|script)$/]", message: elementMessage },
    { selector: `Literal[value=${loadingTags}]${notATagValue}`, message: elementMessage },
    { selector: `TemplateLiteral[expressions.length=0]${notATagValue} > TemplateElement[value.cooked=${loadingTags}]`, message: elementMessage },
  ],
};

const wayMessage =
  "The web app and packages/ui reach the server only through the generated client's fetch, and leave the page only through apps/web/src/api/navigate.ts (plan 2.12).";

/** A worklet loads a module from an address, as a worker does. */
const worklets = ["Worklet", "addModule", "audioWorklet", "paintWorklet", "layoutWorklet", "animationWorklet"];

/** The names that call the server or leave the page, read as a member of any object: history too, which reloads with go(0) and goes to any path of the site with pushState and go(0). */
const WAY_NAMES = [...networkGlobals, ...worklets, "sendBeacon", "serviceWorker", "location", "navigation", "history"];
const WAY_MEMBERS = `/^(${WAY_NAMES.join("|")})$/`;

/**
 * Where a string that names a way out may stand: in role or an aria-*
 * attribute of an element of the page, a tag in lower case, as
 * role="navigation" and aria-current="location" need, and in a type. A
 * component's prop is no such place: the component may read any member by
 * it, as (event.view as Calls)[name](address) does.
 */
const NAMES_NO_WAY = ':not(JSXOpeningElement[name.name=/^[a-z]/] > JSXAttribute[name.name=/^(role|aria-[a-z]+)$/] > .value, TSLiteralType > .literal)';

/**
 * A call of a credentials container's get, as navigator.credentials.get:
 * FedCM's identity in its options fetches the provider's configURL and
 * well-known file.
 */
const CREDENTIALS_GET =
  'CallExpression:matches([callee.property.name="get"], [callee.property.value="get"]):matches([callee.object.property.name="credentials"], [callee.object.property.value="credentials"])';

/** The Web Animations API and a keyframes rule, which set a style, a property that takes an image too, from keyframes. */
const ANIMATES = "/^(animate|setKeyframes|appendRule|KeyframeEffect)$/";

/** React Router's ways to move the app to a path, which push any path of the site, the server's too: only apps/web/src/app/go.tsx uses them, and checks the path. */
const ROUTER_MOVES = "/^(useNavigate|Navigate|useLinkClickHandler)$/";

/** A property's descriptor, whose set sets the property, such as an element's src, from a value. */
const DESCRIPTORS = "/^(getOwnPropertyDescriptors?|__lookupSetter__)$/";

/** What may follow location's dot: a read of the address, and assign and reload, which the navigate and reload groups refuse but to their named modules. */
const LOCATION_MEMBERS = ["href", "origin", "protocol", "host", "hostname", "port", "pathname", "search", "hash", "assign", "reload"];

/** Where a member is written to: an assignment, ++ or --, a pattern of a destructuring, and a for-in or for-of. */
const WRITTEN_TO = [
  "AssignmentExpression > .left",
  "UpdateExpression > .argument",
  "ArrayPattern > .elements",
  "ObjectPattern > Property > .value",
  ":matches(ForOfStatement, ForInStatement) > .left",
  "AssignmentPattern > .left",
  "RestElement > .argument",
].join(", ");

/**
 * The ways to put HTML from a value on the page, and the parsers that make
 * it, in any case: setHTML, parseHTML, the methods that insert HTML beside or
 * in an element (appendHTML, beforeHTML, streamHTML and the others), and the
 * Unsafe form of each.
 */
const HTML_SINKS =
  "/^(innerHTML|outerHTML|insertAdjacentHTML|srcdoc|createContextualFragment|parseFromString|insertHTML|DOMParser|(set|parse|append|prepend|before|after|replaceWith|stream|streamAppend|streamPrepend|streamBefore|streamAfter|streamReplaceWith)HTML(Unsafe)?)$/i";

/** React Router's links, which render an <a> with the address of their to. */
const ROUTER_LINKS = "/^(Link|NavLink)$/";

/** A JSX element of a router link, by its own name or through a namespace. */
const ROUTER_LINK = `JSXOpeningElement:matches([name.name=${ROUTER_LINKS}], [name.property.name=${ROUTER_LINKS}])`;

/**
 * A path of the app as it stands, in the plain form that go.tsx's appPath
 * takes: its pathname, up to a query or a hash, a slash and segments between
 * single slashes, with no backslash or control character, and no dot
 * segment, written or encoded. Two slashes or a backslash make it another
 * site's address, and React Router collapses slashes and resolves only a
 * written dot segment before the browser reads the path, so the two would
 * read any other form apart, and the serverAddress option reads only the
 * browser's reading.
 */
function isAppPath(text) {
  const pathname = text.replace(/[?#].*$/su, "");
  return /^\/$|^(?:\/[^/\\\p{Cc}]+)+\/?$/u.test(pathname) && !/\/(?:\.|%2e){1,2}(?:\/|$)/iu.test(pathname);
}

/** SMIL's animations, which write a value, an address too, into an attribute. */
const ANIMATIONS = "/^(set|animate|animateMotion|animateTransform|animateColor)$/";

/** A member of any object by its name, written after a dot or as a string in brackets. */
const memberNamed = (names) => `MemberExpression:matches([property.name=${names}], [property.value=${names}])`;

/** A name written in any way that lint reads: as a name, a string or a template, so an import under another name, a destructuring, a passing on and a computed member all hold it. */
const nameAnywhere = (name) => [`Identifier[name=${name}]`, `Literal[value=${name}]`, `TemplateElement[value.cooked=${name}]`];

/** The global object by the other names that a member gives it: globalThis.window, window.self, document.defaultView, a frame's contentWindow. */
const WINDOW_MEMBERS = "/^(window|self|frames|globalThis|opener|defaultView|contentWindow)$/";

/** The CSS that loads a file: url( and the other functions that load, and @import, in any case. */
const CSS_LOADS = "/(url|image-set|-webkit-image-set|image|cross-fade|element|src)\\(|@import/i";

/** The attributes that an element takes from a value only when it is written as it stands, in any case: React writes Src as src. */
const WRITTEN_ATTRIBUTES = "/^(srcSet|imageSrcSet|data|poster)$/i";

/** A JSX href that is not written as it stands, in any case. */
const HREF_OF_A_VALUE = 'JSXAttribute[name.name=/^href$/i][value.type="JSXExpressionContainer"]';

/** The attributes that no element takes: a form's post, a ping, a refresh, the old ways to an address. */
const REFUSED_ATTRIBUTES = "/^(action|formAction|ping|xlinkHref|background|codeBase|archive|manifest|srcdoc|httpEquiv|http-equiv)$/i";

/**
 * The members that make an element load a file when they are set: an
 * address, each part of a link's address (a link sets its href from them),
 * baseVal, which sets an SVG element's href, an element's style, and a
 * style's property that takes an image (STYLE_LOADS), on any object, since a
 * style may stand under any name.
 */
const LOADING_MEMBERS = new RegExp(
  `${/^(src|srcset|href|data|poster|action|formAction|ping|background|codeBase|archive|imageSrcset|protocol|username|password|host|hostname|port|pathname|search|hash|baseVal|style)$/.source}|${STYLE_LOADS.source}`,
  "i",
);

/** The members that set an attribute or a style through another object: an attribute's node, a style's text and its typed map, a sheet's rules, by insertRule and by its older name addRule. */
const SETS_THROUGH = /^(setAttributeNode|setAttributeNodeNS|setNamedItem|setNamedItemNS|getAttributeNode|getAttributeNodeNS|getNamedItem|getNamedItemNS|attributes|cssText|insertRule|addRule|adoptedStyleSheets|replaceSync|setProperty|attributeStyleMap|styleMap)$/;

/** The attributes that setAttribute makes load a file, with or without the xlink prefix, a style, which may, and SVG's presentation attributes, which take a url(). */
const LOADING_ATTRIBUTE_NAMES =
  /^(xlink:)?(src|srcset|imagesrcset|href|data|poster|action|formaction|ping|background|codebase|archive|srcdoc|http-equiv|style|fill|stroke|mask|filter|clip-path|marker-start|marker-mid|marker-end|cursor)$/i;

/** A string, as a call's argument or a type may hold a tag's name, as a test's getByRole("link") does. A JSX variant such as variant="link" is no tag either. */
const notATag = ':not(:matches(CallExpression, NewExpression) > .arguments, TSLiteralType > .literal, JSXAttribute[name.name="variant"] > .value)';

/** A module that Vite makes into a worker: ?worker, ?sharedworker, and ?worker&inline. */
const WORKER_MODULE = "/[?&](shared)?worker([&=]|$)/";

/** A module named by a path of the site or by an address with a scheme, which Vite leaves out of the bundle for the browser to load. */
const ADDRESS_MODULE = "/^(\\x2F|[A-Za-z][A-Za-z0-9+.-]*:)/";

/** Every statement and expression that loads a module by a name. */
const LOADS_A_MODULE = ":matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)";

/** Each way to load a module whose name matches `pattern`: an import, a re-export, import(), require(), import = require() and a type's import(). */
const loadsModule = (pattern) => [
  `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType)[source.value=${pattern}]`,
  `CallExpression[callee.name="require"][arguments.0.value=${pattern}]`,
  `TSExternalModuleReference[expression.value=${pattern}]`,
];

/** Each way to take a whole module's namespace by its name, whose values hold each export with no name written: import(), export *, require() and import = require(). */
const takesNamespace = (pattern) => [
  `:matches(ImportExpression, ExportAllDeclaration)[source.value=${pattern}]`,
  `CallExpression[callee.name="require"][arguments.0.value=${pattern}]`,
  `TSExternalModuleReference[expression.value=${pattern}]`,
];

/**
 * A test, a test's support or the browser suite: a file name with .test or
 * .spec before a dot, a query, a slash or its end, as Vite and the type check
 * find ./x.browser.test without its extension, or a folder named test, tests
 * or e2e, in any case, as a disk that ignores case finds it. The browser
 * guard does not read them, and the suite may use fetch.
 */
const TEST_MODULE = "/(^|\\x2F)(test|tests|e2e)(\\x2F|$)|[.](test|spec)([.?#\\x2F]|$)/i";

/** The ways to write HTML into any document, to a frame's document or one made from HTML, and execCommand, which inserts an image or a link by its address. */
const DOCUMENT_WRITES = "/^(write|writeln|execCommand|contentDocument|createHTMLDocument)$/";

/** React Router's data routers, whose loaders and actions send the browser to any address that a redirect gives. The app uses its declarative routers (D19). */
const DATA_ROUTERS =
  "/^(createBrowserRouter|createHashRouter|createMemoryRouter|createStaticRouter|createStaticHandler|createRoutesStub|createRequestHandler|UNSAFE_createRouter|RouterProvider|StaticRouterProvider|HydratedRouter|ServerRouter|unstable_RSCHydratedRouter|unstable_RSCStaticRouter|unstable_createCallServer)$/";

/**
 * React Router's internals and React's: a name that starts with UNSAFE_ or
 * unstable_ and goes on in camel case, as theirs do, not a constant such as
 * UNSAFE_VALUE. Among them are the navigation contexts, whose navigator is
 * the browser's history, and the history factories: history.push leaves for
 * any site and go(0) reloads, with no check of where it goes. The app uses
 * none.
 */
const UNSAFE_NAMES = "/^(UNSAFE|unstable)_[A-Za-z0-9]*[a-z]/";

/** A declaration that the build drops, so a name it declares is still the browser's own global at run time (isAmbient). */
const AMBIENT = [":matches(VariableDeclaration, ClassDeclaration, TSEnumDeclaration)[declare=true]", "TSDeclareFunction", "TSModuleDeclaration"];

/** A namespace passed on by export * as, whose members, components among them, an importer may read by any key. */
const NAMESPACE_EXPORT = "ExportAllDeclaration[exported.type]";

/**
 * A network name, a service worker, the address, the Navigation API or
 * history (WAY_NAMES) read as a member of any value, with or without ?.,
 * held in a string or a template, as in w[NAME] and Reflect.get(w, "fetch"),
 * or written whole where the code gives it back as a string, the key of a
 * destructuring among them (namedAs). The always group's first refusals,
 * and all that packages/i18n's source, which has no DOM, takes of the
 * browser guard (plan 2.12).
 */
const NETWORK_MEMBERS = [memberNamed(WAY_MEMBERS), `Literal[value=${WAY_MEMBERS}]${NAMES_NO_WAY}`, `TemplateElement[value.cooked=${WAY_MEMBERS}]`, { namedAs: `^(${WAY_NAMES.join("|")})$` }];

/** The one location that is no part of the browser's: the provider's address in startOidcLink's answer (issue #148). The always group leaves it to the linkAddress group. */
const LINK_ADDRESS = { key: "location", answerOf: "startOidcLink" };

/**
 * The browser's other ways to the server, and away from the page, in the
 * source of apps/web and packages/ui (plan 2.12, issue #13 I2). They are a
 * local rule's, no-way-to-server, beside the four guards, so each named
 * module of plan 2.12 drops only its own groups in a block of its own, and
 * every other rule of its package holds. Each group is a list of refusals
 * (wayToServerRule): selectors, as no-restricted-syntax takes them, globals,
 * the spread attributes, and checks that read a key, a style, an address or
 * a module's path as a browser does.
 *
 * - always: a declaration that the build drops (AMBIENT): a declare line,
 *   a function's signature, a namespace and declare global, so no
 *   declaration hides a global, and the network names and the other
 *   windows as globals here too, where a type-only import hides none
 *   (isAmbient); a network name (the Cache API's caches,
 *   webkitRTCPeerConnection, Chromium's alias of RTCPeerConnection,
 *   WebSocketStream, PaymentRequest and FedCM's IdentityProvider and
 *   IdentityCredential among them), a service worker, the address, the
 *   Navigation API or history read as a member of any object, with or
 *   without ?., as in window.location, frame.contentWindow?.fetch or an
 *   event's view?.history, or held in a string or a template, as in w[NAME]
 *   with const NAME = "fetch" and Reflect.get(w, "fetch"), or taken by a
 *   destructuring; such a name written whole where the code gives it back
 *   as a string (the namedAs of wayToServerRule): the key of a property, so
 *   Object.assign(view, { location }) too, a class's or an enum's member, a
 *   function's or a class's name, the binding that a function with no name
 *   of its own is put in, a JSX attribute's name, an export's name and a
 *   regular expression's pattern; such a string, an HTML sink's and a
 *   document's write pass only in role or an aria-* attribute of an element
 *   of the page and in a type (NAMES_NO_WAY), not as a component's prop,
 *   which the component may use as a key; FedCM's configURL by any spelling, and
 *   credentials.get with an identity, a spread, a computed key or options
 *   that lint cannot read (CREDENTIALS_GET); the global object
 *   by another name that a member gives, such as globalThis.window or
 *   document.defaultView; the address itself anywhere but before a dot,
 *   so const here = location, location = and Reflect.set(location, ...) are
 *   refused, and location.pathname is not; after its dot only a read of the
 *   address (LOCATION_MEMBERS), so location.valueOf() and location.replace
 *   are refused; Location; a member of location written to in any way: an
 *   assignment, ++, a destructuring's pattern, a for-in or for-of; open, by
 *   its own name or as a value, and a member named open, by any key that
 *   lint reads (a template or a const too), that is called, stands before a
 *   dot, is passed on or is held under another name (passesOn): a document's
 *   open() with three arguments opens a window, as the global object's
 *   does, and any value may be a window or a document, such as this in a
 *   listener, an event's target or a node's root; a call of a name open,
 *   Reflect's or Object's way to the member by its key, and a destructuring
 *   that takes it under another name, but a component's own prop, or under
 *   its own name and then calls it or passes it on. indexedDB.open is no
 *   such open; history, which reloads with go(0) and may leave the app, as a
 *   global too, and History; React
 *   Router's document navigations, its data routers by any spelling, whose
 *   loaders send the browser to any address that a redirect gives (the app
 *   uses its declarative routers, D19), and an import of its redirect or
 *   replace, and either read from its namespace, so Router.redirect, with
 *   an import(), an export * or a require() of React Router, whose
 *   namespace gives them with no name written (the namespaceMember of
 *   wayToServerRule; a string's replace passes); React Router's and
 *   React's names that start with UNSAFE_ or
 *   unstable_ (UNSAFE_NAMES), by any spelling, among them the navigation
 *   contexts and the history factories, whose push leaves for any site and
 *   whose go(0) reloads; React Router's Router and a navigator given to a
 *   router; a <Link> or <NavLink> whose to is neither a path of the app as
 *   it stands (isAppPath) nor what go.tsx's appPath gives (the linkTo of
 *   wayToServerRule), since a value in a template may hold a dot segment,
 *   as ../v1/me, or that has a target or a spread, and either link under
 *   another name or as a value; an import, a re-export or an
 *   import() of a path of the site or an address, which Vite leaves for the
 *   browser to load, and a module that Vite makes into a worker; a worklet's
 *   module; importScripts; Image, Audio, FontFace, CSSStyleSheet, DOMParser,
 *   Worklet and Notification, whose icon, image and badge load, by their
 *   own names or as members, and a service worker's showNotification;
 *   innerHTML and the other ways to put HTML on the page (HTML_SINKS):
 *   setHTML, parseHTML, the methods that insert HTML and the Unsafe form of
 *   each, as members, strings or keys;
 *   document anywhere but before a dot; write and writeln of any
 *   document, execCommand, a frame's contentDocument and
 *   createHTMLDocument, as members, strings or keys; srcDoc; url(
 *   and the other CSS that loads, in any string or template; a JSX style
 *   whose property that takes an image (STYLE_LOADS), custom property or key
 *   that is not written takes a value that is not written as it stands, a
 *   literal, a template or a const of one, or a style that lint cannot read
 *   but a component's own, which comes from where the component is used as
 *   JSX (the style of wayToServerRule); SVG's presentation attributes that
 *   take a url() (PRESENTATION) from such a value; a JSX href of anything
 *   but an <a> (operatorHref has that one), srcSet, imageSrcSet, data or
 *   poster that is not written as it stands, in any case; a form's action
 *   and formAction, a ping, an httpEquiv, an xlink:href and the old
 *   attributes that load, and React Router's <Form>, which posts; SMIL's
 *   animations, which write an address into an attribute; a spread attribute
 *   that may give one of those, or a src, or that gives anything lint cannot
 *   read but a component's own props, the props that Base UI's useRender and
 *   mergeProps take, read the same way, and a component used as anything but
 *   JSX (the spread of wayToServerRule); useRender and mergeProps under
 *   another name or as a value; a namespace passed on by export * as; and a
 *   string that a browser reads as an address of a path of the server
 *   (reachesServer): one that starts with the path, or with a space, a
 *   control character, a tab, a line end, a backslash or https: before it, or
 *   with a dot segment in it, and in an attribute that loads, a relative path
 *   such as v1/me too, from a page at any depth.
 * - navigate: location.assign, and navigate.ts's own way out, leaving,
 *   which only apps/web/src/api/navigate.ts uses, and an import(), an
 *   export * or a require() of navigate.ts, whose namespace holds leaving
 *   and gives it with no name written (the module of wayToServerRule).
 * - go: React Router's navigate, <Navigate> and useLinkClickHandler by any
 *   spelling (ROUTER_MOVES), which only apps/web/src/app/go.tsx uses: they
 *   push any path of the site, the server's too, and then navigate(0)
 *   reloads there, and a form with no action posts there. go.tsx throws on
 *   a path that is not the app's.
 * - reload: location.reload, and chunk-reload.tsx's own reloading,
 *   chunkFailed, chunksLoaded, pageLoad and marking, which only
 *   apps/web/src/app/chunk-reload.tsx uses (D46): chunkFailed reloads, and
 *   with a storage that keeps no mark, given or put in marking, after
 *   chunksLoaded, or with pageLoad set back, it reloads each time; and an
 *   import(), an export * or a require() of chunk-reload.tsx.
 * - client: createClient, which only apps/web/src/api/client.ts calls, and
 *   an import(), an export * or a require() of @nortfox/client, with or
 *   without a query, whose namespace holds createClient with no name
 *   written (takesNamespace). A static import of a named export, such as
 *   ApiError, passes.
 * - operationMap: the client's operation map, which only
 *   apps/web/src/frame/menu.ts reads (D27), with or without a query, in each
 *   way to load a module (loadsModule). It loads with the frame: the first
 *   file, which holds navigate.ts, has no room for it.
 * - redirects: the client's list of the operations that answer 303, which
 *   only navigate.ts reads, in the same ways.
 * - openapi: @nortfox/client/openapi.json, with or without a query, in each
 *   way to load a module: no browser code imports it (D27). No module drops
 *   it.
 * - leaveFor: the way back to the program that asked, which only the consent page,
 *   apps/web/src/oauth/, takes, and navigate.ts declares.
 * - leaveForProvider: the way to a provider whose account the person links,
 *   which only apps/web/src/me/security/start-link.ts takes, with the
 *   address of startOidcLink's answer, and navigate.ts declares (issue #148).
 * - linkAddress: that address, the location of startOidcLink's answer, taken
 *   from the call as it stands, which only start-link.ts reads: it leaves
 *   for it at once and gives it to nobody. Every other location stays in
 *   always, in start-link.ts too.
 * - console: the console anywhere but before a dot, so no token reaches it
 *   under another name or by a destructuring, and the console read as a
 *   member of any object, such as an event's view or this in a listener,
 *   held in a string or a template, or taken by a destructuring, and the
 *   word written whole where the code gives it back as a string, as the
 *   always group reads a network name (namedAs); no-console refuses the rest. No module drops it. The tests may spy on
 *   it.
 * - tests: an import of a test, a test's support or the browser suite,
 *   which the browser guard does not read and where fetch may be, with or
 *   without its extension, in any case (TEST_MODULE). No module drops it.
 * - ownSource: a path to a file outside the file's own src folder, such as
 *   apps/web/lib, packages/ui/scripts or deploy/compose-test, or to a kind
 *   of file that lint does not read, such as evil.TS or a name with no
 *   extension (SOURCE_KINDS; any file with ?url or ?raw), in any way that
 *   loads a module (the ownSource of wayToServerRule); import.meta.glob,
 *   whose patterns Vite loads as imports and which may climb out of src or
 *   name a test; and @nortfox/ui/vite, the build's plugin in
 *   packages/ui/scripts. The browser guard reads only apps/web/src and
 *   packages/ui/src, so the source reaches no file that it does not read.
 *   No module drops it.
 * - link: an element made by hand or set to load a file, which only
 *   packages/ui/src/theme/apply.ts does, for its <link>: createElement,
 *   cloneElement and React DOM's resource hints by any spelling, React's
 *   JSX runtime, a JSX <link>, <style> or <script>, a tag's name as a value,
 *   an element's src, href or another member that loads (LOADING_MEMBERS:
 *   each part of a link's address too, an SVG element's href.baseVal, an
 *   element's style, and a style's property that takes an image, on any
 *   object, since a style may stand under any name), by any key that lint
 *   reads, a template or a const too, written to in any way (an assignment,
 *   ++, a destructuring's pattern, a for-in or for-of), or set by
 *   Object.assign or defineProperties onto an object that is there, with
 *   such a key, a key that is not written or an object that lint cannot
 *   read, by Object.defineProperty, Reflect.set or defineProperty, or by
 *   setAttribute and setAttributeNS by any key that lint reads, but in a
 *   call as it stands with a name that is written and loads nothing (not
 *   SVG's presentation attributes either), so no call, apply, bind,
 *   Reflect.apply, spread or destructuring (the setter of
 *   wayToServerRule); a property's descriptor by any spelling, whose set
 *   sets it (DESCRIPTORS); an attribute's node, whose value sets the
 *   attribute, a style set through CSSOM, as theme/apply.ts sets the
 *   tokens, a style's typed map, and a style sheet's text and rules, by
 *   insertRule and its older name addRule (SETS_THROUGH, by any key that
 *   lint reads, a destructuring and Reflect.get too); the Web Animations
 *   API and a keyframes rule by any spelling (ANIMATES): animate,
 *   setKeyframes, KeyframeEffect and appendRule set a style from
 *   keyframes, a property that takes an image too; and CSS.registerProperty
 *   by any spelling, which gives a custom property its first value, that a
 *   style or a class such as bg-(image:--x) reads. JSX gives an element its
 *   style.
 * - logoSrc: a JSX src that is not written as it stands, in any case, which
 *   only packages/ui/src/brands/logo.tsx gives, from its fixed map (D51).
 * - operatorHref: an <a>'s JSX href that is not written as it stands, in any
 *   case, which only three modules give: apps/web/src/shared/operator-link.tsx,
 *   once it has read the address as https (issue #245),
 *   apps/web/src/bankid/app-link.tsx, whose address opens the BankID app with
 *   the order's token (issue #153), and code-file.tsx below. An href of
 *   anything else than an <a>, such as an SVG image, which loads with no
 *   click, stays in always.
 * - codeFile: a file made in the page's own memory, by any spelling of
 *   URL.createObjectURL, and the browser's download, by an attribute, a
 *   property or a name in any case, which only
 *   apps/web/src/me/security/code-file.tsx uses, for the recovery code's file
 *   (issue #148).
 * - bankidApp: the opening of the BankID app with no press of its own on the
 *   link: app-link.tsx's own way out, opening, by any spelling, which only
 *   that file uses, and an import(), an export * or a require() of it, whose
 *   namespace holds opening and gives it with no name written. Another file
 *   shows its AppLink, which opens the app once for an order, and the order
 *   starts at the person's press. No other module drops it,
 *   operator-link.tsx and code-file.tsx neither.
 *
 * The tests that a run runs are left to the four guards (RUN_TESTS). A
 * path to another part of the repository is refused everywhere, by
 * no-path-to-another-part.
 *
 * A name in the navigate, go, reload, client, leaveFor and leaveForProvider
 * groups is refused wherever it is written: imported, under another name,
 * passed on, read by a destructuring or as a computed member. Like the other
 * guards, it reads what is written: a name built from parts at run time is
 * not seen. The browser suite's fixture finds at run time what lint cannot
 * see (apps/web/e2e/support).
 */
const WAY_TO_SERVER = {
  always: [
    ...AMBIENT,
    // The network names and the other windows as globals here too, so a declaration or a type-only import hides none (isAmbient).
    ...[...networkGlobals, ...otherWindows].map((name) => ({ global: name, beforeADot: false })),
    ...NETWORK_MEMBERS.map((refusal) => (typeof refusal === "string" ? refusal : { ...refusal, but: LINK_ADDRESS })),
    memberNamed(WINDOW_MEMBERS),
    { global: "location", beforeADot: true, members: LOCATION_MEMBERS },
    { global: "Location", beforeADot: false },
    `MemberExpression[object.name="location"]:matches(${WRITTEN_TO})`,
    { global: "open", beforeADot: false },
    { calledMember: "open", except: "indexedDB" },
    'JSXAttribute[name.name="reloadDocument"]',
    ...nameAnywhere('"redirectDocument"'),
    ...nameAnywhere(DATA_ROUTERS),
    ...nameAnywhere(UNSAFE_NAMES),
    // React Router's Router takes any navigator, whose push it calls.
    "ImportDeclaration[source.value=/^react-router/] > ImportSpecifier[imported.name=/^(Router|redirect|replace)$/]",
    'JSXAttribute[name.name="navigator"]',
    "ExportNamedDeclaration[source.value=/^react-router/] > ExportSpecifier[local.name=/^(Router|redirect|replace)$/]",
    // Its redirect and replace from its namespace: a namespace import's member, and import(), export * and require(), whose namespace gives them with no name written.
    { namespaceMember: "^(redirect|replace)$", from: "^react-router" },
    ...takesNamespace("/^react-router/"),
    { global: "history", beforeADot: false },
    { global: "History", beforeADot: false },
    { linkTo: "apps/web/src/app/go.tsx" },
    `${ROUTER_LINK} > :matches(JSXAttribute[name.name="target"], JSXSpreadAttribute)`,
    `ImportDeclaration[source.value=/^react-router/] > ImportSpecifier[imported.name=${ROUTER_LINKS}]:not([local.name=${ROUTER_LINKS}])`,
    `Identifier[name=${ROUTER_LINKS}]:not(ImportSpecifier > *, :matches(VariableDeclarator, FunctionDeclaration, ClassDeclaration) > .id, TSTypeQuery > .exprName)`,
    `${LOADS_A_MODULE}[source.value=${ADDRESS_MODULE}]`,
    `${LOADS_A_MODULE}[source.value=${WORKER_MODULE}]`,
    ...["importScripts", "Image", "Audio", "FontFace", "CSSStyleSheet", "DOMParser", "Worklet", "Notification"].map((name) => ({ global: name, beforeADot: false })),
    memberNamed("/^(Image|Audio|FontFace|CSSStyleSheet|Notification|showNotification)$/"),
    memberNamed(HTML_SINKS),
    `:matches(Literal[value=${HTML_SINKS}]${NAMES_NO_WAY}, TemplateElement[value.cooked=${HTML_SINKS}])`,
    `Property:matches([key.name=${HTML_SINKS}], [key.value=${HTML_SINKS}])`,
    { global: "document", beforeADot: true },
    memberNamed(DOCUMENT_WRITES),
    `:matches(Literal[value=${DOCUMENT_WRITES}]${NAMES_NO_WAY}, TemplateElement[value.cooked=${DOCUMENT_WRITES}])`,
    `Property:matches([key.name=${DOCUMENT_WRITES}], [key.value=${DOCUMENT_WRITES}])`,
    `:matches(Literal[value=${CSS_LOADS}], TemplateElement[value.cooked=${CSS_LOADS}])`,
    { style: true },
    `JSXAttribute[name.name=${WRITTEN_ATTRIBUTES}][value.type="JSXExpressionContainer"]`,
    `JSXOpeningElement:not([name.name="a"]) > ${HREF_OF_A_VALUE}`,
    `JSXAttribute[name.name=${REFUSED_ATTRIBUTES}]`,
    'JSXAttribute[name.namespace.name="xlink"]',
    `JSXOpeningElement[name.name=${ANIMATIONS}]`,
    { spread: true },
    // useRender and mergeProps keep their names and are only called, so the spread's check reads what they take.
    `ImportSpecifier:matches([imported.name=${PROPS_HELPERS}], [imported.value=${PROPS_HELPERS}]):not([local.name=${PROPS_HELPERS}])`,
    `Identifier[name=${PROPS_HELPERS}]:not(CallExpression > .callee, ImportSpecifier > *, TSQualifiedName > .left, TSTypeQuery > .exprName, MemberExpression > .property)`,
    `MemberExpression[property.name=${PROPS_HELPERS}]:not(CallExpression > .callee)`,
    NAMESPACE_EXPORT,
    'JSXOpeningElement[name.name="Form"]',
    { serverAddress: true },
    // FedCM: its configURL by any spelling, and an identity, a spread, a computed key or options that lint cannot read in credentials.get.
    ...nameAnywhere('"configURL"'),
    `${CREDENTIALS_GET}:not([arguments.0.type="ObjectExpression"])`,
    `${CREDENTIALS_GET} > ObjectExpression > :matches(Property[computed=true], Property[key.name="identity"], Property[key.value="identity"], SpreadElement)`,
  ],
  navigate: [`${memberNamed('"assign"')}[object.name="location"]`, ...nameAnywhere('"leaving"'), { module: "apps/web/src/api/navigate.ts" }],
  go: [...nameAnywhere(ROUTER_MOVES), `JSXIdentifier[name=${ROUTER_MOVES}]`],
  reload: [`${memberNamed('"reload"')}[object.name="location"]`, ...nameAnywhere("/^(reloading|chunkFailed|chunksLoaded|pageLoad|marking)$/"), { module: "apps/web/src/app/chunk-reload.tsx" }],
  client: [...nameAnywhere('"createClient"'), ...takesNamespace("/^@nortfox\\x2Fclient([?#]|$)/")],
  operationMap: loadsModule("/^@nortfox\\x2Fclient\\x2Foperation-map([?#]|$)/"),
  redirects: loadsModule("/^@nortfox\\x2Fclient\\x2Fredirects([?#]|$)/"),
  openapi: loadsModule("/^@nortfox\\x2Fclient\\x2Fopenapi\\.json([?#]|$)/"),
  leaveFor: nameAnywhere('"leaveFor"'),
  leaveForProvider: nameAnywhere('"leaveForProvider"'),
  linkAddress: [{ answerKey: LINK_ADDRESS }],
  console: [
    { global: "console", beforeADot: true },
    memberNamed('"console"'),
    'Literal[value="console"]:not(TSLiteralType > .literal)',
    'TemplateElement[value.cooked="console"]',
    { namedAs: "^console$" },
  ],
  tests: [`${LOADS_A_MODULE}[source.value=${TEST_MODULE}]`],
  ownSource: [
    { ownSource: true },
    `${memberNamed("/^glob/")}[object.type="MetaProperty"][object.meta.name="import"]`,
    `:matches(${LOADS_A_MODULE}, TSImportType)[source.value=/^@nortfox\\x2Fui\\x2Fvite$/]`,
    'CallExpression[callee.name="require"][arguments.0.value=/^@nortfox\\x2Fui\\x2Fvite$/]',
  ],
  link: [
    "Identifier[name=/^createElement(NS)?$/]",
    "Literal[value=/^createElement(NS)?$/]",
    ...nameAnywhere('"cloneElement"'),
    `Identifier[name=${resourceHints}]`,
    `Literal[value=${resourceHints}]`,
    ":matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=/^react\\x2Fjsx(-dev)?-runtime$/]",
    "JSXOpeningElement[name.name=/^(link|style|script)$/]",
    `Literal[value=${loadingTags}]${notATag}`,
    `TemplateLiteral[expressions.length=0]${notATag} > TemplateElement[value.cooked=${loadingTags}]`,
    { memberKey: LOADING_MEMBERS.source, use: "write" },
    `CallExpression:matches([callee.object.name="Reflect"][callee.property.name=/^(set|defineProperty)$/], [callee.object.name="Object"][callee.property.name="defineProperty"]):matches([arguments.1.type!="Literal"], [arguments.1.value=/${LOADING_MEMBERS.source}/i])`,
    { setter: "setAttribute", nameAt: 0, loads: LOADING_ATTRIBUTE_NAMES.source },
    { setter: "setAttributeNS", nameAt: 1, loads: LOADING_ATTRIBUTE_NAMES.source },
    ...nameAnywhere(DESCRIPTORS),
    // An attribute's node sets the attribute through its value, and a style's text and map set its properties.
    { memberKey: SETS_THROUGH.source, use: "any" },
    'AssignmentExpression > MemberExpression.left[object.property.name="style"]',
    ...nameAnywhere(ANIMATES),
    // CSS.registerProperty gives a custom property its first value, an image too, which a style or a class reads.
    ...nameAnywhere('"registerProperty"'),
  ],
  logoSrc: ['JSXAttribute[name.name=/^src$/i][value.type="JSXExpressionContainer"]'],
  operatorHref: [`JSXOpeningElement[name.name="a"] > ${HREF_OF_A_VALUE}`],
  codeFile: [
    ...nameAnywhere('"createObjectURL"'),
    "JSXAttribute[name.name=/^download$/i]",
    "Identifier[name=/^download$/i]",
    "Literal[value=/^download$/i]",
    "TemplateElement[value.cooked=/^download$/i]",
  ],
  bankidApp: [...nameAnywhere('"opening"'), { module: "apps/web/src/bankid/app-link.tsx" }],
};

/** What each group says when it refuses. */
const WAY_MESSAGES = {
  always: wayMessage,
  navigate: "Only apps/web/src/api/navigate.ts sends the browser away from the app (plan 2.12).",
  go: "Only apps/web/src/app/go.tsx moves the app to another of its pages, and only to a path of the app, which it checks (plan 2.12): use its useGo, GoTo or appPath.",
  reload: "Only apps/web/src/app/chunk-reload.tsx reloads the page (plan 2.12, D46).",
  client: "Only apps/web/src/api/client.ts makes the client: take it from ClientContext (plan 2.12).",
  operationMap: "Only apps/web/src/frame/menu.ts reads the client's operation map, which loads with the frame and not with the first file (plan 2.12, D27).",
  redirects: "Only apps/web/src/api/navigate.ts reads the client's redirects, the operations that answer 303: use its goToServer (plan 2.12).",
  openapi:
    "No browser code imports openapi.json, the named modules neither: apps/web/src/frame/menu.ts reads the client's operation map, a few KB, and apps/web/src/api/navigate.ts its redirects (plan 2.12, D27).",
  leaveFor: "Only the consent page, apps/web/src/oauth/, sends the browser back to the program that asked (plan 2.12).",
  leaveForProvider: "Only apps/web/src/me/security/start-link.ts sends the browser to a provider that the person links an account of (plan 2.12, issue #148): use its useStartLink.",
  linkAddress: "Only apps/web/src/me/security/start-link.ts reads the address that startOidcLink answers, and leaves for it at once (issue #148): use its useStartLink.",
  console: "The web app and packages/ui write nothing to the console, so no token from an address reaches it (plan 2.12): not under another name either.",
  tests:
    "The source of apps/web and packages/ui imports no test, no test's support and nothing of the browser suite: the browser guard does not read them, and the suite may use fetch (plan 2.12).",
  ownSource:
    "The source of apps/web and packages/ui loads by a path only the files of its own src folder, of a kind that lint reads, a style sheet or JSON (any file with ?url or ?raw), uses no import.meta.glob, and does not load @nortfox/ui/vite, the build's plugin: the browser guard reads no other file (plan 2.12).",
  link: "Only packages/ui/src/theme/apply.ts makes an element that loads a file, with an address from a ?url import (plan 2.12). Render elements with JSX.",
  logoSrc: "Only packages/ui/src/brands/logo.tsx gives an element a src that is not written as it stands: a brand logo's fixed address (plan 2.12, D51).",
  operatorHref:
    "Only apps/web/src/shared/operator-link.tsx, apps/web/src/bankid/app-link.tsx and apps/web/src/me/security/code-file.tsx give a link an href that is not written as it stands: the first an address that the operator has set, read as https, which opens in a new tab (issue #245), the second the address that opens the BankID app (issue #153), the third the recovery code's file, made in the page (issue #148).",
  codeFile:
    "Only apps/web/src/me/security/code-file.tsx makes a file in the page and hands it to the browser's download: the recovery code's file, which goes nowhere over the network (issue #148).",
  bankidApp: "Only apps/web/src/bankid/app-link.tsx opens the BankID app, once for each order that the person's press started (issue #153): show its AppLink.",
};

/** The browser guard's options: every group but those that the file's named module may do. */
function wayToServer(...allowed) {
  return [
    "error",
    ...Object.entries(WAY_TO_SERVER)
      .filter(([group]) => !allowed.includes(group))
      .flatMap(([group, refusals]) =>
        refusals.map((refusal) => ({ ...(typeof refusal === "string" ? { selector: refusal } : refusal), message: WAY_MESSAGES[group] })),
      ),
  ];
}

/**
 * The tests in that source that a run runs (vitest.browser.config.ts, and
 * packages/ui's Node project in vitest.config.ts). Only these: a file whose
 * name holds .test. in another way, such as away.test.data.ts, runs in no
 * run, and shipped code may import it.
 */
const RUN_TESTS = ["apps/web/src/**/*.browser.test.{ts,tsx}", "packages/ui/src/**/*.browser.test.{ts,tsx}", "packages/ui/src/**/*.test.ts"];

/** The browser guard's files: the source of apps/web and packages/ui. The tests make the elements they check, and call no server (the four guards hold there). */
const BROWSER_SOURCE = { files: ["apps/web/src/**", "packages/ui/src/**"], ignores: RUN_TESTS };

const suiteMessage = "The browser suite drives the app from outside: it imports nothing of the app's source.";

/** The browser suite imports nothing of the web app's own source by a path. */
const suiteOutsideTheApp = {
  imports: [{ regex: String.raw`^([.][.]/)+src(/|$)`, message: suiteMessage }],
  syntax: dynamicImportsOf(String.raw`^([.][.]/)+src(/|$)`, suiteMessage),
};

/**
 * The browser guard in packages/i18n's source, which reaches the browser's
 * bundle too: a network name or location read as a member of any value
 * (NETWORK_MEMBERS), which no core rule sees (plan 2.12, #163). It has no
 * DOM, and its type check stops the bare globals.
 */
const i18nWay = [
  "error",
  ...NETWORK_MEMBERS.map((refusal) => ({
    ...(typeof refusal === "string" ? { selector: refusal } : refusal),
    message: "packages/i18n reaches no server and leaves no page: its source runs in the browser too, so it reads no network name, service worker, location, Navigation API or history from any value (plan 2.12).",
  })),
];

const webConsoleMessage = "The web app writes nothing to the console, so no token from an address reaches it (plan 2.12).";

/** No console in the web app, also through the global object; the rule no-console sees the bare name. */
const webNoConsole = {
  properties: globalObjects.map((object) => ({ object, property: "console", message: webConsoleMessage })),
};

export default defineConfig(
  globalIgnores(["**/dist/", "**/coverage/", "**/.turbo/", "**/node_modules/"]),

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    plugins: { nortfox },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: "error",
      reportUnusedInlineConfigs: "error",
    },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true },
      ],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
      eqeqeq: "error",
      "no-console": ["error", { allow: ["log", "error"] }],
      // No block sets it again, so it holds in every file.
      "nortfox/no-path-to-another-part": "error",
      // Code in a string hides from every rule here, the guards too: eval('fetch("/v1")').
      "no-eval": "error",
      "no-new-func": "error",
    },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
  {
    // Vite bundles a .jsx file, so lint reads it, with every rule of its
    // folder: a pattern such as apps/web/src/** names no new kind of file.
    // It is in no TypeScript project, so the type-aware rules are off.
    files: ["**/*.jsx"],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // The guards, from broad to narrow. Each block sets all four rules.
  {
    ignores: ["packages/client/**"],
    rules: guards(callsNoServer),
  },
  {
    files: ["packages/client/**"],
    rules: guards(onlyImports([], "The client is generated from openapi.json and imports nothing from the repository.")),
  },
  {
    files: ["packages/engine/**"],
    rules: guards(callsNoServer, engineImports),
  },
  {
    files: ["packages/engine/src/**"],
    ignores: ["**/*.test.ts"],
    rules: guards(callsNoServer, engineImports, engineIsPure),
  },
  {
    files: ["packages/contract/**"],
    rules: guards(callsNoServer, onlyImports(["@nortfox/engine"], "The contract may import the engine and nothing else from the repository.")),
  },
  {
    files: ["packages/i18n/**"],
    rules: guards(callsNoServer, onlyImports([], "packages/i18n imports nothing from the repository.")),
  },
  {
    files: ["packages/i18n/src/**"],
    ignores: ["**/*.test.ts"],
    // As in apps/web and packages/ui, no comment in the source turns a rule off, nor sets one.
    linterOptions: { noInlineConfig: true },
    rules: {
      ...guards(callsNoServer, onlyImports([], "packages/i18n imports nothing from the repository."), i18nRunsAnywhere),
      "nortfox/no-way-to-server": i18nWay,
    },
  },
  {
    // The components of the screens (slice 2d, part 3a): each shows what the
    // web app passes in, with texts from packages/i18n.
    files: ["packages/ui/**"],
    rules: {
      ...guards(callsNoServer, uiImports, textFromCatalogue, lucideByName, noConsole, elementsOnlyInApply),
      "nortfox/screen-text": "error",
      // The options too: a severity alone would keep the base block's allow list.
      "no-console": ["error", {}],
    },
  },
  {
    // What runs in the browser imports no Node module and uses no Node
    // global: the source and the browser tests, but not the tests that run
    // in Node (vitest.config.ts).
    files: ["packages/ui/src/**"],
    ignores: ["**/*.test.ts", "!**/*.browser.test.ts"],
    rules: guards(callsNoServer, uiImports, textFromCatalogue, lucideByName, noConsole, elementsOnlyInApply, uiRunsInBrowser),
  },
  {
    // The theme runtime makes the one <link>, for a style's file and a
    // font's CSS, with addresses from ?url imports (plan 2.12). Every other
    // rule of packages/ui holds.
    files: ["packages/ui/src/theme/apply.ts"],
    rules: guards(callsNoServer, uiImports, textFromCatalogue, lucideByName, noConsole, uiRunsInBrowser),
  },
  {
    files: ["apps/server/**"],
    rules: guards(
      callsNoServer,
      onlyImports(["@nortfox/contract", "@nortfox/engine", "@nortfox/i18n"], "The server may import the engine, the contract and i18n."),
    ),
  },
  {
    // The server's tests call the API through the generated client too, with
    // a fetch of their own that calls the app. The server's code may not.
    files: ["apps/server/**/*.test.ts", "apps/server/test/**"],
    rules: guards(
      callsNoServer,
      onlyImports(
        ["@nortfox/client", "@nortfox/contract", "@nortfox/engine", "@nortfox/i18n"],
        "The server's tests may import the engine, the contract, i18n and the client.",
      ),
    ),
  },
  {
    files: ["apps/web/**"],
    rules: {
      ...guards(
        callsNoServer,
        onlyImports(["@nortfox/client", "@nortfox/engine", "@nortfox/i18n", "@nortfox/ui"], "The web app may import the client, ui, i18n and the engine."),
        textFromCatalogue,
        webNoConsole,
      ),
      "nortfox/screen-text": "error",
      // The options too: a severity alone would keep the base block's allow list.
      "no-console": ["error", {}],
    },
  },
  // The browser's other ways to the server, in the source of apps/web and
  // packages/ui (plan 2.12), and the named modules, each with its one thing.
  // No comment in the source turns a rule off there, nor sets one.
  { ...BROWSER_SOURCE, linterOptions: { noInlineConfig: true }, rules: { "nortfox/no-way-to-server": wayToServer() } },
  { files: ["apps/web/src/api/client.ts"], rules: { "nortfox/no-way-to-server": wayToServer("client") } },
  { files: ["apps/web/src/api/navigate.ts"], rules: { "nortfox/no-way-to-server": wayToServer("navigate", "redirects", "leaveFor", "leaveForProvider") } },
  { files: ["apps/web/src/frame/menu.ts"], rules: { "nortfox/no-way-to-server": wayToServer("operationMap") } },
  { files: ["apps/web/src/oauth/**"], ignores: RUN_TESTS, rules: { "nortfox/no-way-to-server": wayToServer("leaveFor") } },
  { files: ["apps/web/src/app/chunk-reload.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("reload") } },
  { files: ["apps/web/src/app/go.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("go") } },
  { files: ["packages/ui/src/theme/apply.ts"], rules: { "nortfox/no-way-to-server": wayToServer("link") } },
  { files: ["packages/ui/src/brands/logo.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("logoSrc") } },
  { files: ["apps/web/src/shared/operator-link.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("operatorHref") } },
  { files: ["apps/web/src/me/security/code-file.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("operatorHref", "codeFile") } },
  { files: ["apps/web/src/me/security/start-link.ts"], rules: { "nortfox/no-way-to-server": wayToServer("leaveForProvider", "linkAddress") } },
  { files: ["apps/web/src/bankid/app-link.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("operatorHref", "bankidApp") } },
  {
    files: ["scripts/**"],
    rules: guards(
      callsNoServer,
      onlyImports(["@nortfox/contract", "@nortfox/engine"], "The repository's own checks may import the engine and the contract."),
    ),
  },
  {
    // The compose test is a client from outside the stack: it calls the
    // install through Caddy over the network, as a browser and an MCP client
    // do, and reads what the generated client does not show, such as the
    // headers of an answer, the web app's page and the authorization
    // endpoint's redirect. So it may use fetch, and no other network global.
    // It calls the operations through the client, and imports nothing else
    // from the repository.
    files: ["deploy/compose-test/**"],
    rules: guards(
      callsWithFetchAlone,
      onlyImports(["@nortfox/client"], "The compose test may import the client and nothing else from the repository."),
    ),
  },
  {
    // The browser suite (apps/web/e2e) drives Playwright's Chromium against
    // the compose stack from outside, as the compose test does. So it may use
    // fetch, to send the old session cookie, and no other network global. It
    // reads the client's operation map, and the screens' texts from i18n,
    // and imports nothing else from the repository. The pages it drives keep
    // every rule of apps/web/src. The tests of its helpers, which Vitest runs
    // in Node (support/*.test.ts), keep these rules too.
    files: ["apps/web/e2e/**"],
    rules: guards(
      callsWithFetchAlone,
      onlyImports(["@nortfox/client", "@nortfox/i18n"], "The browser suite may import the client and i18n, and nothing else from the repository."),
      suiteOutsideTheApp,
    ),
  },
  {
    // What reaches the browser's bundle calls only the built-ins that the
    // supported browsers have (BROWSERS, #169): the source of the web app
    // and of the packages that it imports. Their tests run in Chromium or in
    // Node. The bundle's dependencies keep to their own makers' targets.
    files: ["apps/web/src/**", "packages/ui/src/**", "packages/i18n/src/**", "packages/engine/src/**", "packages/client/src/**"],
    ignores: [...RUN_TESTS, "packages/{i18n,engine,client}/src/**/*.test.ts"],
    rules: { "nortfox/browser-target": ["error", BROWSERS] },
  },

  {
    files: ["apps/web/src/**"],
    languageOptions: { globals: globals.browser },
  },
);
