// SPDX-License-Identifier: AGPL-3.0-only

import js from "@eslint/js";
import { builtinModules } from "node:module";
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

const callServerMessage = "Call the server through @nortfox/client. Only packages/client may use fetch.";
const networkGlobals = ["fetch", "XMLHttpRequest", "EventSource", "WebSocket", "fetchLater", "WebTransport", "RTCPeerConnection", "Worker", "SharedWorker"];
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

const textMessage = 'Screen text comes from packages/i18n: write t("key"), with the key\'s text in catalogue/sv.ts and catalogue/en.ts.';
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

/**
 * A list of selectors, as no-restricted-syntax takes them, under a rule of
 * its own: a block that sets it leaves the four guards' options alone.
 */
const wayToServerRule = {
  meta: {
    type: "problem",
    schema: {
      type: "array",
      items: {
        type: "object",
        properties: { selector: { type: "string" }, message: { type: "string" } },
        required: ["selector", "message"],
        additionalProperties: false,
      },
    },
  },
  create(context) {
    const visitors = {};
    for (const { selector, message } of context.options) {
      const earlier = visitors[selector];
      visitors[selector] = (node) => {
        earlier?.(node);
        context.report({ node, message });
      };
    }
    return visitors;
  },
};

/** The repository's own rules, beside the four core rules of guards(). */
const nortfox = { rules: { "screen-text": screenTextRule, "no-way-to-server": wayToServerRule } };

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

/**
 * packages/ui's source and its browser tests run in the browser, so they
 * import no Node module. Its tests that run in Node and the build's plugin
 * in scripts/ read files, and may.
 */
const uiRunsInBrowser = {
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
 * from parts at run time is not seen.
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

/** A path of the server: /v1, /mcp, /openapi.json and /.well-known, as Caddy passes them on. */
const SERVER_PATH = String.raw`/^\x2F(v1|mcp|openapi[.]json|[.]well-known)([\x2F?#]|$)/`;

/** The names that call the server or leave the page, read as a member of any object. */
const WAY_MEMBERS = `/^(${[...networkGlobals, "sendBeacon", "serviceWorker", "location", "navigation"].join("|")})$/`;

/** A member of any object by its name, written after a dot or as a string in brackets. */
const memberNamed = (names) => `MemberExpression:matches([property.name=${names}], [property.value=${names}])`;

/**
 * The browser's other ways to the server, and away from the page, in the
 * source of apps/web and packages/ui (plan 2.12, issue #13 I2). They are a
 * local rule's, no-way-to-server, beside the four guards, so each named
 * module of plan 2.12 drops only its one group in a block of its own, and
 * every other rule of its package holds. Each group is a list of
 * selectors, as no-restricted-syntax takes them:
 *
 * - always: a network name, a service worker, the address or the
 *   Navigation API read as a member of any object, with or without ?., as
 *   in window.location or frame.contentWindow?.fetch; a change of the
 *   address, location = or location.href =; location.replace; window.open
 *   and open; an import() of a path of the site or an address; new Image and
 *   new Audio; innerHTML, outerHTML, insertAdjacentHTML and document.write;
 *   srcDoc; url( in a style; a JSX href, srcSet, data, poster or httpEquiv
 *   that is not written as it stands; a form's action and formAction, and
 *   React Router's <Form>, which posts; and a string that starts with a path
 *   of the server.
 * - navigate: location.assign, which only apps/web/src/api/navigate.ts calls.
 * - reload: location.reload, which only apps/web/src/app/chunk-reload.tsx calls (D46).
 * - client: createClient, which only apps/web/src/api/client.ts calls.
 * - operationMap: the client's operation map, which only navigate.ts and
 *   apps/web/src/frame/menu.ts read (D27).
 * - leaveFor: the way back to an MCP client, which only the consent page,
 *   apps/web/src/oauth/, takes.
 * - link: createElement by any spelling, which only
 *   packages/ui/src/theme/apply.ts calls, for its <link>.
 * - logoSrc: a JSX src that is not written as it stands, which only
 *   packages/ui/src/brands/logo.tsx gives, from its fixed map (D51).
 *
 * Like the other guards, it reads what is written. The browser suite's
 * fixture finds at run time what lint cannot see (apps/web/e2e/support).
 */
const WAY_TO_SERVER = {
  always: [
    memberNamed(WAY_MEMBERS),
    'AssignmentExpression[left.name="location"]',
    'AssignmentExpression > MemberExpression.left[object.name="location"]',
    `${memberNamed('"replace"')}[object.name="location"]`,
    `${memberNamed('"open"')}[object.name=/^(window|globalThis|self)$/]`,
    'CallExpression[callee.type="Identifier"][callee.name="open"]',
    "ImportExpression[source.value=/^(\\x2F|[A-Za-z][A-Za-z0-9+.-]*:)/]",
    "NewExpression[callee.name=/^(Image|Audio)$/]",
    memberNamed("/^(innerHTML|outerHTML|insertAdjacentHTML|srcdoc)$/"),
    `${memberNamed("/^(write|writeln)$/")}[object.name="document"]`,
    "JSXAttribute[name.name=/^srcdoc$/i]",
    'JSXAttribute[name.name="style"] :matches(Literal[value=/url\\(/i], TemplateElement[value.cooked=/url\\(/i])',
    'JSXAttribute[name.name=/^(href|srcSet|data|poster|httpEquiv)$/][value.type="JSXExpressionContainer"]',
    "JSXAttribute[name.name=/^(action|formAction)$/]",
    'JSXOpeningElement[name.name="Form"]',
    `Literal[value=${SERVER_PATH}]`,
    `TemplateLiteral > TemplateElement:first-child[value.cooked=${SERVER_PATH}]`,
  ],
  navigate: [`${memberNamed('"assign"')}[object.name="location"]`],
  reload: [`${memberNamed('"reload"')}[object.name="location"]`],
  client: ['ImportSpecifier[imported.name="createClient"]', memberNamed('"createClient"'), 'CallExpression[callee.name="createClient"]'],
  operationMap: ["ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression"].map(
    (nodes) => `:matches(${nodes})[source.value=/^@nortfox\\x2Fclient\\x2Foperation-map$/]`,
  ),
  leaveFor: ['ImportSpecifier[imported.name="leaveFor"]', memberNamed('"leaveFor"')],
  link: ["Identifier[name=/^createElement(NS)?$/]", "Literal[value=/^createElement(NS)?$/]"],
  logoSrc: ['JSXAttribute[name.name="src"][value.type="JSXExpressionContainer"]'],
};

/** What each group says when it refuses. */
const WAY_MESSAGES = {
  always: wayMessage,
  navigate: "Only apps/web/src/api/navigate.ts sends the browser away from the app (plan 2.12).",
  reload: "Only apps/web/src/app/chunk-reload.tsx reloads the page (plan 2.12, D46).",
  client: "Only apps/web/src/api/client.ts makes the client: take it from ClientContext (plan 2.12).",
  operationMap: "Only apps/web/src/api/navigate.ts and apps/web/src/frame/menu.ts read the client's operation map (plan 2.12, D27).",
  leaveFor: "Only the consent page, apps/web/src/oauth/, sends the browser back to an MCP client (plan 2.12).",
  link: "Only packages/ui/src/theme/apply.ts makes an element that loads a file, with an address from a ?url import (plan 2.12). Render elements with JSX.",
  logoSrc: "Only packages/ui/src/brands/logo.tsx gives an element a src that is not written as it stands: a brand logo's fixed address (plan 2.12, D51).",
};

/** The browser guard's options: every group but those that the file's named module may do. */
function wayToServer(...allowed) {
  return [
    "error",
    ...Object.entries(WAY_TO_SERVER)
      .filter(([group]) => !allowed.includes(group))
      .flatMap(([group, selectors]) => selectors.map((selector) => ({ selector, message: WAY_MESSAGES[group] }))),
  ];
}

/** The browser guard's files: the source of apps/web and packages/ui. The tests make the elements they check, and call no server (the four guards hold there). */
const BROWSER_SOURCE = { files: ["apps/web/src/**", "packages/ui/src/**"], ignores: ["**/*.test.*"] };

const suiteMessage = "The browser suite drives the app from outside: it imports nothing of the app's source.";

/** The browser suite imports nothing of the web app's own source by a path. */
const suiteOutsideTheApp = {
  imports: [{ regex: String.raw`^([.][.]/)+src(/|$)`, message: suiteMessage }],
  syntax: dynamicImportsOf(String.raw`^([.][.]/)+src(/|$)`, suiteMessage),
};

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
    rules: guards(callsNoServer, onlyImports([], "packages/i18n imports nothing from the repository."), i18nRunsAnywhere),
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
    // What runs in the browser imports no Node module: the source and the
    // browser tests, but not the tests that run in Node (vitest.config.ts).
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
  { ...BROWSER_SOURCE, rules: { "nortfox/no-way-to-server": wayToServer() } },
  { files: ["apps/web/src/api/client.ts"], rules: { "nortfox/no-way-to-server": wayToServer("client") } },
  { files: ["apps/web/src/api/navigate.ts"], rules: { "nortfox/no-way-to-server": wayToServer("navigate", "operationMap") } },
  { files: ["apps/web/src/frame/menu.ts"], rules: { "nortfox/no-way-to-server": wayToServer("operationMap") } },
  { files: ["apps/web/src/oauth/**"], ignores: ["**/*.test.*"], rules: { "nortfox/no-way-to-server": wayToServer("leaveFor") } },
  { files: ["apps/web/src/app/chunk-reload.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("reload") } },
  { files: ["packages/ui/src/theme/apply.ts"], rules: { "nortfox/no-way-to-server": wayToServer("link") } },
  { files: ["packages/ui/src/brands/logo.tsx"], rules: { "nortfox/no-way-to-server": wayToServer("logoSrc") } },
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
    // every rule of apps/web/src.
    files: ["apps/web/e2e/**"],
    rules: guards(
      callsWithFetchAlone,
      onlyImports(["@nortfox/client", "@nortfox/i18n"], "The browser suite may import the client and i18n, and nothing else from the repository."),
      suiteOutsideTheApp,
    ),
  },

  {
    files: ["apps/web/src/**"],
    languageOptions: { globals: globals.browser },
  },
);
