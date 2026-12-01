// SPDX-License-Identifier: AGPL-3.0-only

// Keeps every container image pinned (docs/decisions/0010-quality-gates.md).
// Each image that a workflow, a compose file or a Dockerfile names carries its
// digest, so a tag that moves never changes what CI or an install runs. And
// every PostgreSQL image has one digest, so the database tests, CI and an
// install all run the same PostgreSQL.
//
// The guard reads these forms. In a YAML file: an image: key, a job's
// container: given as a string or as a flow map, and a step that uses a
// docker:// action. A container: given as a block map has its image: on a
// line of its own. In a Dockerfile: the syntax parser directive at its top,
// which BuildKit pulls as an image, each FROM, and the image of a COPY --from
// and of a RUN --mount's from=. A stage that the file builds itself, named by
// its name or its number, is no image, and neither is scratch.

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

/** A parser directive at the top of a Dockerfile, such as # syntax=docker/dockerfile:1: its key and its value. */
const DIRECTIVE = /^#[ \t]*([A-Za-z][A-Za-z0-9]*)[ \t]*=[ \t]*(.+?)[ \t]*$/;

/** An image pinned by its digest. */
const PINNED = /^[^\s@]+@sha256:[0-9a-f]{64}$/;

/** A YAML value without its quotes and a comment after it. */
export function yamlValue(text: string): string {
  return text
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");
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
    if (match[1] === "container:") {
      // A block map has its image: on a line of its own; a flow map holds it.
      const image = value.startsWith("{") ? FLOW_IMAGE.exec(value)?.[1] : value === "" ? undefined : value;
      if (image === undefined) {
        continue;
      }
      value = yamlValue(image);
    }
    found.push({ path, line: index + 1, image: value });
  }
  return found;
}

/** A word of a Dockerfile instruction, with the line it starts on. */
interface Word {
  readonly text: string;
  readonly line: number;
}

/**
 * The instructions of a Dockerfile, each as its words, from its lines after
 * the parser directives. A line that ends in the escape character goes on in
 * the next, and a comment line or an empty line inside such an instruction is
 * left out, as BuildKit does.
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
    const trimmed = text.trimEnd();
    const goesOn = trimmed.endsWith(escape);
    parts.push({ text: goesOn ? trimmed.slice(0, -escape.length) : text, line });
    if (!goesOn) {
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
  const numbered = lines.map((text, index) => ({ text, line: index + 1 }));
  // The parser directives are the lines at the top in their form; the first other line ends them.
  const directives = numbered.findIndex(({ text }) => !DIRECTIVE.test(text));
  const top = directives < 0 ? numbered.length : directives;
  let escape = "\\";
  for (const { text, line } of numbered.slice(0, top)) {
    const [, key, value] = DIRECTIVE.exec(text) as RegExpExecArray & [string, string, string];
    if (key.toLowerCase() === "syntax") {
      found.push({ path, line, image: value });
    } else if (key.toLowerCase() === "escape") {
      escape = value;
    }
  }
  const instructions = dockerInstructions(numbered.slice(top), escape);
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
