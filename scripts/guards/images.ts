// SPDX-License-Identifier: AGPL-3.0-only

// Keeps every container image pinned (docs/decisions/0010-quality-gates.md).
// Each image that a workflow, a compose file or a Dockerfile names carries its
// digest, so a tag that moves never changes what CI or an install runs. And
// every PostgreSQL image has one digest, so the database tests, CI and an
// install all run the same PostgreSQL.
//
// The guard reads these forms. In a YAML file: an image: key, a job's
// container: given as a string or as a flow map, on the key's line or on the
// next, and a step that uses a docker:// action. A container: given as a
// block map has its image: on a line of its own. In a Dockerfile: the syntax
// parser directive, which BuildKit pulls as an image, each FROM, and the image
// of a COPY --from and of a RUN --mount's from=. A stage that the file builds
// itself, named by its name or its number, is no image, and neither is
// scratch.
//
// The guard reads a Dockerfile as BuildKit does (frontend/dockerfile/parser in
// its source). It drops a byte order mark at the start. The syntax directive
// is in a # comment at the top, after a first line that starts with #! if
// there is one, or else in a // comment there, or else it is the syntax key of
// a file in JSON. The escape directive is in a # comment at the top, where an
// indent counts for nothing and a #! line ends the directives. A key that
// BuildKit does not know, or one given twice, ends them too. A line goes on in
// the next when it ends in the escape character, then only spaces and tabs,
// and that character is not escaped itself.

export interface ImageUse {
  readonly path: string;
  readonly line: number;
  readonly image: string;
}

/** Whether a file can name a container image: a YAML file or a Dockerfile. */
export function readsImages(path: string): boolean {
  return /\.ya?ml$/.test(path) || /(?:^|\/)Dockerfile$/.test(path);
}

/** A YAML line with an image: or a container: key, or a step that uses a docker:// action. */
const YAML_IMAGE = /^\s*(?:-\s+)?(image:|container:|uses:\s*docker:\/\/)(.*)$/;

/** The image: key of a YAML flow map, as in container: { image: node:24 }. */
const FLOW_IMAGE = /[{,]\s*image:\s*([^,}]*)/;

/**
 * A parser directive after its comment mark, such as syntax=docker/dockerfile:1:
 * its key and its value. Its white space is that of Go's \s: a space, a tab,
 * a line feed, a form feed or a carriage return.
 */
const DIRECTIVE = /^([A-Za-z][A-Za-z0-9]*)[\t\n\f\r ]*=[\t\n\f\r ]*([^\n]+?)[\t\n\f\r ]*$/;

/** The parser directives that BuildKit knows. */
const DIRECTIVE_KEYS = new Set(["syntax", "escape", "check"]);

/** White space at the start of a text, as Go's unicode.IsSpace knows it, which BuildKit drops there. */
const LEADING_SPACE = /^[\t\n\v\f\r \u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/;

/** An image pinned by its digest. */
const PINNED = /^[^\s@]+@sha256:[0-9a-f]{64}$/;

/** A YAML value without its quotes and a comment after it. */
export function yamlValue(text: string): string {
  return text
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");
}

/** A YAML line that holds a key of a block map: no quote or brace at its start, and a colon at its end or before a space. */
const YAML_KEY = /^[^"'{].*?:(?:\s|$)/;

/**
 * The value of the key on `lines[index]` that starts on a later line: the
 * next line that is neither empty nor a comment, when it is indented more
 * than the key at `column`, without its comment. Otherwise the key has no
 * value.
 */
function nextValue(lines: readonly string[], index: number, column: number): { readonly text: string; readonly line: number } | undefined {
  for (const [offset, text] of lines.slice(index + 1).entries()) {
    if (/^\s*(?:#|$)/.test(text)) {
      continue;
    }
    const indent = text.search(/[^ ]/);
    return indent > column ? { text: text.replace(/\s+#.*$/, "").trim(), line: index + offset + 2 } : undefined;
  }
  return undefined;
}

/** The images a YAML file names, each with its line. */
function yamlImages(path: string, lines: readonly string[]): ImageUse[] {
  const found: ImageUse[] = [];
  for (const [index, line] of lines.entries()) {
    const match = YAML_IMAGE.exec(line);
    if (match === null) {
      continue;
    }
    let value = yamlValue(match[2] ?? "");
    let at = index + 1;
    if (match[1] === "container:") {
      if (value === "") {
        // The value starts on the next line. A block map there has its image: on a line of its own.
        const next = nextValue(lines, index, line.indexOf("container:"));
        if (next === undefined || YAML_KEY.test(next.text)) {
          continue;
        }
        value = next.text;
        at = next.line;
      }
      // A flow map holds its image:; a string is the image.
      const image = value.startsWith("{") ? FLOW_IMAGE.exec(value)?.[1] : value;
      if (image === undefined) {
        continue;
      }
      value = yamlValue(image);
    }
    found.push({ path, line: at, image: value });
  }
  return found;
}

/** A word of a Dockerfile instruction, with the line it starts on. */
interface Word {
  readonly text: string;
  readonly line: number;
}

/** A parser directive: its key in lower case, its value and its line. */
interface Directive {
  readonly key: string;
  readonly value: string;
  readonly line: number;
}

/**
 * The parser directives at the top of `lines`, as BuildKit's DirectiveParser
 * reads them. Each line starts with `mark`, after its indent when `indented`,
 * and holds a key that BuildKit knows, = and a value. The first other line, or
 * a key given twice, ends them.
 */
function directivesIn(lines: readonly Word[], mark: string, indented: boolean): Directive[] {
  const found: Directive[] = [];
  for (const { text, line } of lines) {
    const start = indented ? text.replace(LEADING_SPACE, "") : text;
    const match = start.startsWith(mark) ? DIRECTIVE.exec(start.slice(mark.length).replace(LEADING_SPACE, "")) : null;
    if (match === null) {
      break;
    }
    const [, name, value] = match as RegExpExecArray & [string, string, string];
    const key = name.toLowerCase();
    if (!DIRECTIVE_KEYS.has(key) || found.some((directive) => directive.key === key)) {
      break;
    }
    found.push({ key, value, line });
  }
  return found;
}

/**
 * The image that a Dockerfile's syntax directive names, as BuildKit's
 * DetectSyntax finds it. It skips a first line that starts with #!. Then it
 * reads the directives in # comments, then those in // comments, and takes
 * the value's first word. Else it reads the file as JSON and takes its syntax
 * key.
 */
function syntaxImage(lines: readonly Word[]): Word | undefined {
  const shebang = lines[0]?.text.startsWith("#!") === true ? 1 : 0;
  const rest = lines.slice(shebang);
  for (const mark of ["#", "//"]) {
    const syntax = directivesIn(rest, mark, false).find((directive) => directive.key === "syntax");
    if (syntax !== undefined) {
      const space = syntax.value.indexOf(" ");
      return { text: space < 0 ? syntax.value : syntax.value.slice(0, space), line: syntax.line };
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(rest.map(({ text }) => text).join("\n"));
  } catch {
    return undefined;
  }
  const syntax = typeof json === "object" && json !== null ? (json as Record<string, unknown>)["syntax"] : undefined;
  return typeof syntax === "string" ? { text: syntax, line: shebang + 1 } : undefined;
}

/**
 * A line without the escape character at its end, when it goes on in the
 * next: the character is last but for spaces and tabs, and is not escaped
 * itself, as BuildKit's lineContinuationRegex finds it.
 */
function goingOn(text: string, escape: string): string | undefined {
  const body = text.replace(/[ \t]+$/, "");
  return body.endsWith(escape) && !body.slice(0, -escape.length).endsWith(escape) ? body.slice(0, -escape.length) : undefined;
}

/**
 * The instructions of a Dockerfile, each as its words. A line that goes on in
 * the next joins it, and a comment line or an empty line inside such an
 * instruction is left out, as BuildKit does.
 */
function dockerInstructions(lines: readonly Word[], escape: string): Word[][] {
  const instructions: Word[][] = [];
  let parts: Word[] = [];
  const end = (): void => {
    // Each word keeps the line it starts on, also when a line in the middle of it goes on in the next.
    const text = parts.map((part) => part.text).join("");
    let offset = 0;
    const starts = parts.map((part) => {
      const start = { offset, line: part.line };
      offset += part.text.length;
      return start;
    });
    instructions.push(
      [...text.matchAll(/\S+/g)].map((match) => ({
        text: match[0],
        line: starts.reduce((line, start) => (start.offset <= match.index ? start.line : line), 0),
      })),
    );
    parts = [];
  };
  for (const { text, line } of lines) {
    if (/^\s*(?:#|$)/.test(text)) {
      continue;
    }
    const body = goingOn(text, escape);
    parts.push({ text: body ?? text, line });
    if (body === undefined) {
      end();
    }
  }
  if (parts.length > 0) {
    end();
  }
  return instructions;
}

/** The flags of an instruction, the words after its keyword that start with --. */
function flags(words: readonly Word[]): Word[] {
  const found: Word[] = [];
  for (const word of words.slice(1)) {
    if (!word.text.startsWith("--")) {
      break;
    }
    found.push(word);
  }
  return found;
}

/** The image of a FROM and the name it gives its stage, in lower case. */
function fromOf(words: readonly Word[]): { readonly image: Word | undefined; readonly stage: string | undefined } {
  const at = flags(words).length + 1;
  const stage = words[at + 1]?.text.toUpperCase() === "AS" ? words[at + 2]?.text.toLowerCase() : undefined;
  return { image: words[at], stage };
}

/** The images a Dockerfile names, each with its line. */
function dockerfileImages(path: string, lines: readonly string[]): ImageUse[] {
  const found: ImageUse[] = [];
  // BuildKit drops a byte order mark at the start.
  const numbered = lines.map((text, index) => ({ text: index === 0 ? text.replace(/^\uFEFF/, "") : text, line: index + 1 }));
  const syntax = syntaxImage(numbered);
  if (syntax !== undefined) {
    found.push({ path, line: syntax.line, image: syntax.text });
  }
  // The parser reads the escape directive without the indent, and a #! line ends the directives. A comment line is no instruction.
  const escape = directivesIn(numbered, "#", true).find((directive) => directive.key === "escape")?.value === "`" ? "`" : "\\";
  const instructions = dockerInstructions(numbered, escape);
  const froms = instructions.filter((words) => words[0]?.text.toUpperCase() === "FROM").map(fromOf);
  const stages = new Set(["scratch", ...froms.flatMap(({ stage }) => (stage === undefined ? [] : [stage]))]);
  /** A COPY --from or a RUN --mount's from= names a stage by its name, anywhere in the file, or by its number. */
  const fromImage = (image: string, line: number): void => {
    if (!/^\d+$/.test(image) && !stages.has(image.toLowerCase())) {
      found.push({ path, line, image });
    }
  };
  // A FROM names only a stage built before it.
  const before = new Set(["scratch"]);
  for (const words of instructions) {
    const keyword = words[0]?.text.toUpperCase();
    const given = flags(words);
    if (keyword === "FROM") {
      const { image, stage } = fromOf(words);
      if (image !== undefined && !before.has(image.text.toLowerCase())) {
        found.push({ path, line: image.line, image: image.text });
      }
      if (stage !== undefined) {
        before.add(stage);
      }
    } else if (keyword === "COPY") {
      for (const flag of given.filter((word) => word.text.startsWith("--from="))) {
        fromImage(flag.text.slice("--from=".length), flag.line);
      }
    } else if (keyword === "RUN") {
      for (const flag of given.filter((word) => word.text.startsWith("--mount="))) {
        for (const field of flag.text.slice("--mount=".length).split(",")) {
          const [key = "", ...value] = field.replace(/^"(.*)"$/, "$1").split("=");
          if (key.toLowerCase() === "from") {
            fromImage(value.join("="), flag.line);
          }
        }
      }
    }
  }
  return found;
}

/** The images a file names, each with its line. */
export function imagesIn(path: string, text: string): ImageUse[] {
  const lines = text.split(/\r?\n/);
  return /\.ya?ml$/.test(path) ? yamlImages(path, lines) : dockerfileImages(path, lines);
}

/** Whether an image is PostgreSQL's own: its name, without a registry, tag or digest, ends in postgres. */
export function isPostgres(image: string): boolean {
  const name = image.split("@")[0]?.split(":")[0] ?? "";
  return /(?:^|\/)postgres$/.test(name);
}

/** What is wrong with the images, in plain words; empty when nothing is. */
export function imageProblems(uses: readonly ImageUse[]): string[] {
  const problems: string[] = [];
  for (const use of uses) {
    if (!PINNED.test(use.image)) {
      problems.push(
        `${use.path}:${String(use.line)} uses the image ${use.image} without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.`,
      );
    }
  }
  const digests = new Map<string, string[]>();
  for (const use of uses.filter((found) => isPostgres(found.image) && PINNED.test(found.image))) {
    const digest = use.image.slice(use.image.indexOf("@") + 1);
    digests.set(digest, [...(digests.get(digest) ?? []), `${use.path}:${String(use.line)}`]);
  }
  if (digests.size > 1) {
    const listed = [...digests].map(([digest, places]) => `${digest} (${places.join(", ")})`);
    problems.push(
      `The PostgreSQL images have ${String(digests.size)} digests: ${listed.slice(0, -1).join(", ")} and ${listed.at(-1) ?? ""}. ` +
        "Every PostgreSQL image uses one digest, so the tests, CI and an install run the same PostgreSQL.",
    );
  }
  return problems;
}
