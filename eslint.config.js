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
const networkGlobals = ["fetch", "XMLHttpRequest", "EventSource", "WebSocket"];
const networkNames = `/^(${networkGlobals.join("|")})$/`;

/** Only the client calls the server. */
const callsNoServer = {
  globals: networkGlobals.map((name) => ({ name, message: callServerMessage })),
  properties: [
    ...globalObjects.flatMap((object) =>
      networkGlobals.map((property) => ({ object, property, message: callServerMessage })),
    ),
    { object: "navigator", property: "sendBeacon", message: callServerMessage },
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
 * letter in the expression written as a JSX child, a spread child or a text
 * attribute's value (the local rule screen-text, below, which says what it
 * follows and what it does not). A key in t() is a plain string, so the type
 * check sees every key.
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

/**
 * The fields of a node that carry its value on to what a screen shows: both
 * branches of a conditional (not its test), both sides of a logical and of a
 * +, what a type assertion wraps, an array's items, an object literal's
 * values (not its keys), the object of a member, so ["Nej", "Ja"][i] and
 * { sv: "Svenska" }[code] are read (not the member's name or index), a
 * sequence's last value, what an assignment assigns, with = or a compound
 * operator such as ||= or ??= (not its target), a template literal's values,
 * a tagged template's text and values, such as String.raw`Spara`, and an
 * optional chain's value. A function's value is what it returns, and what
 * it yields if it is a generator (resultsOf): a render-function child such
 * as a select's value, children={fn} or render={fn}. A call carries on the
 * function it calls, when that is written there (an IIFE), and the functions
 * that it takes, such as .map's callback.
 * A call's other arguments do not, so t("key") and a code that a formatter
 * takes are let through, nor does the object whose method it calls:
 * ["sv", "en"].map(fn) holds codes, and a method's result is its own, so
 * ["Nej", "Ja"].at(i) and "Nej".toUpperCase() are not read. A tagged template
 * is a call to its tag too, but its text is written in the JSX as a template
 * literal's is, and t() takes its key as a plain string, so its text is read.
 * A name is not followed, nor what a named function returns.
 */
function valueFields(node, keys) {
  switch (node.type) {
    case "ArrowFunctionExpression":
      return node.expression ? [node.body] : [...resultsOf(node.body, keys)];
    case "FunctionExpression":
      return [...resultsOf(node.body, keys)];
    case "CallExpression":
      return [node.callee, ...node.arguments].filter((part) => FUNCTION_VALUE.has(part.type));
    case "ChainExpression":
      return [node.expression];
    case "ConditionalExpression":
      return [node.consequent, node.alternate];
    case "LogicalExpression":
      return [node.left, node.right];
    case "BinaryExpression":
      return node.operator === "+" ? [node.left, node.right] : [];
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "SpreadElement":
      return [node.expression ?? node.argument];
    case "ArrayExpression":
      return node.elements.filter((element) => element !== null);
    case "ObjectExpression":
      return node.properties.map((property) => (property.type === "Property" ? property.value : property));
    case "MemberExpression":
      return [node.object];
    case "SequenceExpression":
      return [node.expressions.at(-1)];
    case "AssignmentExpression":
      return [node.right];
    case "TemplateLiteral":
      return node.expressions;
    case "TaggedTemplateExpression":
      return [node.quasi];
    case "JSXExpressionContainer":
      return [node.expression];
    default:
      return [];
  }
}

/**
 * `node` and every node that its value comes from, to any depth, but not
 * past a node for which `stop` holds. `keys` are the parser's visitor keys.
 */
function* valuesOf(node, keys, stop = () => false) {
  yield node;
  if (stop(node)) {
    return;
  }
  for (const field of valueFields(node, keys)) {
    yield* valuesOf(field, keys, stop);
  }
}

/** An object literal, which a spread attribute must not be: the guard stops at the first. */
const isObjectLiteral = (node) => node.type === "ObjectExpression";

/** A string literal, or a template literal, with a letter in its own text. */
function holdsText(node) {
  if (node.type === "Literal") {
    return typeof node.value === "string" && LETTER_PATTERN.test(node.value);
  }
  return node.type === "TemplateLiteral" && node.quasis.some((quasi) => LETTER_PATTERN.test(quasi.value.cooked ?? quasi.value.raw));
}

/**
 * A selector cannot follow a value to any depth, so this local rule does
 * (issue #13; plan 2.13). It refuses a string or a template literal with a
 * letter in the expression written as a JSX child, or as the value of an
 * attribute whose text a screen shows (isTextAttribute), or as a spread
 * child, along the fields of valueFields to any depth:
 * <p>{a ? null : b ? "Fel" : null}</p>, <p>{"Totalt: " + n}</p>,
 * <p>{"Spara" as string}</p>, <p>{(v) => v ?? "Välj"}</p>,
 * <p>{["Nej", "Ja"][i]}</p>, <p>{(shown ||= "Okänd")}</p>,
 * <p>{(function* () { yield "Spara"; })()}</p>,
 * <p>{String.raw`Spara`}</p> and <p>{...["Spara"]}</p> alike. An object
 * literal's values are read too, so an object of settings in a text
 * attribute, such as label={{ position: "top" }}, is refused: name it as a
 * const. It refuses a spread attribute of an object literal, which would
 * hide the attributes written in it: write each attribute itself. That
 * guard stops at the object, so it reports it once. The rule reads only what
 * is written in the JSX. It does not follow a name, so a text bound to a
 * const, a spread of a named object, and a text set outside JSX, such as
 * through React's createElement or an assignment to document.title, are not
 * seen. Nor does it read the object whose method a call calls (valueFields).
 */
const screenTextRule = {
  meta: { type: "problem", schema: [], messages: { text: textMessage, spread: spreadMessage } },
  create(context) {
    const keys = context.sourceCode.visitorKeys;
    const check = (value) => {
      for (const node of valuesOf(value, keys)) {
        if (holdsText(node)) {
          context.report({ node, messageId: "text" });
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
        for (const value of valuesOf(node.argument, keys, isObjectLiteral)) {
          if (isObjectLiteral(value)) {
            context.report({ node: value, messageId: "spread" });
          }
        }
      },
    };
  },
};

/** The repository's own rules, beside the four core rules of guards(). */
const nortfox = { rules: { "screen-text": screenTextRule } };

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
      ),
      "nortfox/screen-text": "error",
    },
  },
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
    files: ["apps/web/src/**"],
    languageOptions: { globals: globals.browser },
  },
);
