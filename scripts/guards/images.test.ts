// SPDX-License-Identifier: AGPL-3.0-only

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gitText, nulList } from "../names/git.ts";
import { imageProblems, imagesIn, isPostgres, readsImages } from "./images.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const DIGEST = "5c4783a8cc3f0074912164f94dfa1be4e043438f0f707cf968d7af9a0d31a2c8";
const OTHER = "41a369edc91d9bdd7a58be6bc71ea0f8f7a3f49e82818a9f0829021ea7840b7c";

const tracked = nulList(gitText(ROOT, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]));

describe("the repository", () => {
  it("pins every container image by its digest, the Dockerfiles too, and runs one PostgreSQL everywhere", () => {
    const uses = tracked.filter(readsImages).flatMap((path) => imagesIn(path, readFileSync(`${ROOT}/${path}`, "utf8")));
    expect(imageProblems(uses)).toEqual([]);
    const postgres = uses.filter((use) => isPostgres(use.image)).map((use) => use.path);
    expect(postgres).toEqual(expect.arrayContaining([".github/workflows/ci.yml", "deploy/test-database/compose.yaml", "deploy/postgres/Dockerfile"]));
    const dockerfiles = uses.filter((use) => use.path.endsWith("Dockerfile")).map((use) => use.path);
    expect(dockerfiles).toEqual(["deploy/caddy/Dockerfile", "deploy/caddy/Dockerfile", "deploy/postgres/Dockerfile", "deploy/server/Dockerfile", "deploy/server/Dockerfile"]);
  });

  it("pins the compose test's mail sink, Mailpit, by its digest (plan D40)", () => {
    const uses = imagesIn("deploy/compose-test/compose.yaml", readFileSync(`${ROOT}/deploy/compose-test/compose.yaml`, "utf8"));
    expect(uses.map((use) => use.image)).toEqual([expect.stringMatching(/^axllent\/mailpit:v\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/) as string]);
    expect(imageProblems(uses)).toEqual([]);
  });

  it("builds every image of an install's compose file, and pins the bases of Caddy's image by their digests", () => {
    expect(imagesIn("deploy/compose.yaml", readFileSync(`${ROOT}/deploy/compose.yaml`, "utf8"))).toEqual([]);
    const uses = imagesIn("deploy/caddy/Dockerfile", readFileSync(`${ROOT}/deploy/caddy/Dockerfile`, "utf8"));
    expect(uses.map((use) => use.image)).toEqual([expect.stringMatching(/^node:\d+\.\d+\.\d+-bookworm-slim@sha256:[0-9a-f]{64}$/), expect.stringMatching(/^caddy:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/)]);
    expect(imageProblems(uses)).toEqual([]);
  });
});

describe("the image guard", () => {
  it("reads the images of workflows, compose files and Dockerfiles", () => {
    expect(readsImages(".github/workflows/ci.yml")).toBe(true);
    expect(readsImages("deploy/compose.yaml")).toBe(true);
    expect(readsImages("deploy/server/Dockerfile")).toBe(true);
    expect(readsImages("Dockerfile")).toBe(true);
    expect(readsImages("deploy/README.md")).toBe(false);
    expect(
      imagesIn(
        ".github/workflows/ci.yml",
        [
          "jobs:",
          "  build:",
          "    services:",
          "      postgres:",
          `        image: postgres:18-bookworm@sha256:${DIGEST}`,
          `        image: "postgres:18@sha256:${DIGEST}" # quoted, with a comment`,
          "    steps:",
          `      - uses: docker://alpine:3@sha256:${OTHER}`,
          "      - uses: actions/checkout@v7",
          "      # image: not an image, a comment",
        ].join("\n"),
      ),
    ).toEqual([
      { path: ".github/workflows/ci.yml", line: 5, image: `postgres:18-bookworm@sha256:${DIGEST}` },
      { path: ".github/workflows/ci.yml", line: 6, image: `postgres:18@sha256:${DIGEST}` },
      { path: ".github/workflows/ci.yml", line: 8, image: `alpine:3@sha256:${OTHER}` },
    ]);
  });

  it("reads each FROM of a Dockerfile, but not a stage it built itself or scratch", () => {
    const dockerfile = [
      "# SPDX-License-Identifier: AGPL-3.0-only",
      `FROM --platform=linux/amd64 node:24-bookworm-slim@sha256:${DIGEST} AS build`,
      "FROM build AS test",
      "from scratch",
      `FROM postgres:18-bookworm@sha256:${DIGEST}`,
    ].join("\r\n");
    expect(imagesIn("deploy/postgres/Dockerfile", dockerfile)).toEqual([
      { path: "deploy/postgres/Dockerfile", line: 2, image: `node:24-bookworm-slim@sha256:${DIGEST}` },
      { path: "deploy/postgres/Dockerfile", line: 5, image: `postgres:18-bookworm@sha256:${DIGEST}` },
    ]);
  });

  it("reads a syntax line, the image of a COPY --from and of a RUN --mount's from=, but not a stage the file builds, by its name or its number", () => {
    const dockerfile = [
      `#  SYNTAX = docker/dockerfile:1@sha256:${OTHER}`,
      "# escape=`",
      "# SPDX-License-Identifier: AGPL-3.0-only",
      "# syntax=not/a-directive:1, since a comment came before it",
      `FROM node:24@sha256:${DIGEST} AS Build`,
      "RUN true",
      `FROM node:24@sha256:${DIGEST}`,
      "COPY --from=build /a /a",
      "COPY --chown=node --from=0 /a /b",
      "COPY --from=Later /a /c",
      `COPY --link --from=alpine:3@sha256:${OTHER} /bin/busybox /bin/busybox`,
      "RUN --mount=type=cache,target=/root/.npm `",
      "    # a comment inside the instruction",
      "",
      `    --mount=type=bind,from=debian:12@sha256:${OTHER},target=/d \``,
      "    --mount=type=bind,FROM=1,target=/b --network=none true",
      "RUN echo --mount=type=bind,from=ubuntu:24 COPY --from=ubuntu:24",
      "COPY a b",
      "FROM build AS later",
    ].join("\n");
    expect(imagesIn("deploy/server/Dockerfile", dockerfile)).toEqual([
      { path: "deploy/server/Dockerfile", line: 1, image: `docker/dockerfile:1@sha256:${OTHER}` },
      { path: "deploy/server/Dockerfile", line: 5, image: `node:24@sha256:${DIGEST}` },
      { path: "deploy/server/Dockerfile", line: 7, image: `node:24@sha256:${DIGEST}` },
      { path: "deploy/server/Dockerfile", line: 11, image: `alpine:3@sha256:${OTHER}` },
      { path: "deploy/server/Dockerfile", line: 15, image: `debian:12@sha256:${OTHER}` },
    ]);
  });

  it("reads a job's container given as a plain string or a flow map, but not a container_name", () => {
    expect(
      imagesIn(
        ".github/workflows/ci.yml",
        [
          "jobs:",
          "  test:",
          "    container: node:24",
          `    container: "node:24@sha256:${DIGEST}" # quoted, with a comment`,
          "    container:",
          `      image: node:24@sha256:${OTHER}`,
          `    container: { image: 'alpine:3@sha256:${OTHER}', options: --cpus 1 }`,
          "    container: {options: --cpus 1}",
          "    container_name: nortfox",
          "    # container: not an image, a comment",
        ].join("\n"),
      ),
    ).toEqual([
      { path: ".github/workflows/ci.yml", line: 3, image: "node:24" },
      { path: ".github/workflows/ci.yml", line: 4, image: `node:24@sha256:${DIGEST}` },
      { path: ".github/workflows/ci.yml", line: 6, image: `node:24@sha256:${OTHER}` },
      { path: ".github/workflows/ci.yml", line: 7, image: `alpine:3@sha256:${OTHER}` },
    ]);
  });

  it("reads a job's container given as a string on the next line, but not the keys of a block map", () => {
    expect(
      imagesIn(
        ".github/workflows/ci.yml",
        [
          "jobs:",
          "  test:",
          "    container:",
          "      node:24",
          "    steps: []",
          "  build:",
          "    container: # the image on the next line",
          "",
          "      # a comment first",
          `      "node:24@sha256:${DIGEST}" # quoted`,
          "  lint:",
          "    - container:",
          `        { image: alpine:3@sha256:${OTHER}, options: --cpus 1 }`,
          "  deploy:",
          "    container:",
          `      image: node:24@sha256:${OTHER}`,
          "      options: --cpus 1",
          "  none:",
          "    container:",
          "    steps: []",
          "    args:",
          "      - container:",
          "      - node:24",
          "    container:",
        ].join("\n"),
      ),
    ).toEqual([
      { path: ".github/workflows/ci.yml", line: 4, image: "node:24" },
      { path: ".github/workflows/ci.yml", line: 10, image: `node:24@sha256:${DIGEST}` },
      { path: ".github/workflows/ci.yml", line: 13, image: `alpine:3@sha256:${OTHER}` },
      { path: ".github/workflows/ci.yml", line: 16, image: `node:24@sha256:${OTHER}` },
    ]);
    expect(imageProblems(imagesIn("ci.yml", "jobs:\n  test:\n    container:\n      node:24\n    steps: []\n"))).toEqual([
      "ci.yml:4 uses the image node:24 without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.",
    ]);
  });

  it("reads the syntax directive where BuildKit finds it: after a byte order mark or a #! line, in a // comment, and as the syntax key of a file in JSON", () => {
    const syntax = (text: string) => imagesIn("Dockerfile", text).filter((use) => use.image.startsWith("docker/dockerfile"));
    const at = (line: number, image = "docker/dockerfile:1") => [{ path: "Dockerfile", line, image }];
    expect(syntax("\uFEFF# syntax=docker/dockerfile:1\nFROM scratch")).toEqual(at(1));
    expect(syntax("#!/usr/bin/env buildctl\n# syntax=docker/dockerfile:1\nFROM scratch")).toEqual(at(2));
    expect(syntax("\uFEFF#!/usr/bin/env buildctl\r\n#\tsyntax = docker/dockerfile:1\r\nFROM scratch")).toEqual(at(2));
    expect(syntax("// syntax=docker/dockerfile:1\n// check=skip=all")).toEqual(at(1));
    expect(syntax('#!/usr/bin/env buildctl\n{\n  "escape": "`",\n  "syntax": "docker/dockerfile:1 not cut"\n}')).toEqual(at(2, "docker/dockerfile:1 not cut"));
    // BuildKit pulls the value's first word only, and drops any white space after the mark.
    expect(syntax(`# syntax=docker/dockerfile:1@sha256:${OTHER} --an-option\nFROM scratch`)).toEqual(at(1, `docker/dockerfile:1@sha256:${OTHER}`));
    expect(syntax("#\u00A0syntax=docker/dockerfile:1")).toEqual(at(1));
    // Not a directive: a #! line after the first, a directive after another kind of line, after a key BuildKit does not know or after a key given twice,
    // white space before the = that Go's \s does not know, and JSON without a syntax.
    expect(syntax("# check=skip=all\n#!/usr/bin/env buildctl\n# syntax=docker/dockerfile:1")).toEqual([]);
    expect(syntax("  # syntax=docker/dockerfile:1\n# a comment\n// syntax=docker/dockerfile:1")).toEqual([]);
    expect(syntax("# other=1\n# syntax=docker/dockerfile:1")).toEqual([]);
    expect(syntax("# check=skip=all\n# CHECK=skip=all\n# syntax=docker/dockerfile:1")).toEqual([]);
    expect(syntax("# syntax\u00A0=docker/dockerfile:1")).toEqual([]);
    expect(syntax('{ "syntax": 1, "escape": "docker/dockerfile:1" }')).toEqual([]);
    expect(syntax('["syntax", "docker/dockerfile:1"]')).toEqual([]);
    expect(syntax("null")).toEqual([]);
    for (const text of ["\uFEFF# syntax=docker/dockerfile:1", "#!/usr/bin/env buildctl\n# syntax=docker/dockerfile:1", "// syntax=docker/dockerfile:1", '{"syntax":"docker/dockerfile:1"}']) {
      expect(imageProblems(imagesIn("Dockerfile", text))).toHaveLength(1);
    }
  });

  it("reads the escape directive and the lines that go on in the next as BuildKit's parser does", () => {
    const from = (lines: readonly string[]) => imagesIn("Dockerfile", lines.join("\n")).map((use) => [use.line, use.image]);
    // The escape directive after a byte order mark, and with an indent.
    expect(from(["\uFEFF# escape=`", "COPY `", "  --from=alpine:3 /a /b"])).toEqual([[3, "alpine:3"]]);
    expect(from(["  # escape=`", "COPY `", "  --from=alpine:3 /a /b"])).toEqual([[3, "alpine:3"]]);
    expect(from(["\u3000# escape=`", "COPY `", "  --from=alpine:3 /a /b"])).toEqual([[3, "alpine:3"]]);
    // No escape directive: after a key that BuildKit does not know, and after a #! line, which the parser reads as a comment.
    expect(from(["# other=1", "# escape=`", "COPY \\", "  --from=alpine:3 /a /b"])).toEqual([[4, "alpine:3"]]);
    expect(from(["#!/usr/bin/env buildctl", "# escape=`", "COPY \\", "  --from=alpine:3 /a /b"])).toEqual([[4, "alpine:3"]]);
    // A line that ends in an escaped escape character, or in a space other than a space or a tab, does not go on in the next.
    expect(from(["RUN echo a\\\\", "COPY --from=alpine:3 /a /b"])).toEqual([[2, "alpine:3"]]);
    expect(from(["RUN echo a \\\u00A0", "COPY --from=alpine:3 /a /b"])).toEqual([[2, "alpine:3"]]);
    expect(from(["# escape=`", "RUN echo a``", "COPY --from=alpine:3 /a /b"])).toEqual([[3, "alpine:3"]]);
    // A line that ends in the escape character, then spaces and tabs, goes on, also when the character stands alone.
    expect(from(["COPY \\ \t", "\\", "  --from=alpine:3 /a /b"])).toEqual([[3, "alpine:3"]]);
  });

  it("fails an unpinned image of a COPY --from, a RUN --mount, a syntax line and a container", () => {
    const pin = (line: number, image: string) =>
      `Dockerfile:${String(line)} uses the image ${image} without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.`;
    expect(
      imageProblems(
        imagesIn(
          "Dockerfile",
          [
            "# syntax=docker/dockerfile:1",
            `FROM node:24@sha256:${DIGEST} AS build`,
            "COPY --from=alpine:3 /bin/busybox /usr/local/bin/busybox",
            "RUN --mount=type=bind,from=debian:12,target=/d true",
          ].join("\n"),
        ),
      ),
    ).toEqual([pin(1, "docker/dockerfile:1"), pin(3, "alpine:3"), pin(4, "debian:12")]);
    expect(imageProblems(imagesIn("Dockerfile", "# check=skip=all\n# syntax=docker/dockerfile:1"))).toEqual([pin(2, "docker/dockerfile:1")]);
    expect(imageProblems(imagesIn("Dockerfile", "FROM\nCOPY \\\n  --from=alpine:3 \\"))).toEqual([pin(3, "alpine:3")]);
    expect(imageProblems(imagesIn("ci.yml", "    container: node:24\n"))).toEqual([
      "ci.yml:1 uses the image node:24 without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.",
    ]);
  });

  it("holds a PostgreSQL container to the one digest", () => {
    const workflow = ["services:", "  postgres:", `    image: postgres:18@sha256:${DIGEST}`, "jobs:", "  test:", "    container: postgres:18"];
    expect(imageProblems(imagesIn("ci.yml", workflow.join("\n")))).toEqual([
      "ci.yml:6 uses the image postgres:18 without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.",
    ]);
    workflow[5] = `    container: postgres:18@sha256:${OTHER}`;
    expect(imageProblems(imagesIn("ci.yml", workflow.join("\n")))).toEqual([
      `The PostgreSQL images have 2 digests: sha256:${DIGEST} (ci.yml:3) and sha256:${OTHER} (ci.yml:6). Every PostgreSQL image uses one digest, so the tests, CI and an install run the same PostgreSQL.`,
    ]);
  });

  it("passes images pinned by digest", () => {
    expect(
      imageProblems([
        { path: "a.yml", line: 1, image: `postgres:18-bookworm@sha256:${DIGEST}` },
        { path: "b.yml", line: 1, image: `docker.io/library/postgres@sha256:${DIGEST}` },
        { path: "c.yml", line: 1, image: `alpine:3@sha256:${OTHER}` },
      ]),
    ).toEqual([]);
  });

  it.each([
    ["a tag only", "postgres:18-bookworm"],
    ["no tag at all", "postgres"],
    ["a short digest", `postgres:18@sha256:${DIGEST.slice(1)}`],
    ["a digest in capitals", `postgres:18@sha256:${DIGEST.toUpperCase()}`],
    ["another algorithm", `postgres:18@sha512:${DIGEST}`],
    ["a variable", "${POSTGRES_IMAGE}"],
  ])("fails an image with %s", (_case, image) => {
    expect(imageProblems([{ path: "deploy/compose.yaml", line: 3, image }])).toEqual([
      `deploy/compose.yaml:3 uses the image ${image} without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.`,
    ]);
  });

  it("fails Caddy by its tag alone", () => {
    expect(imageProblems(imagesIn("deploy/compose.yaml", "  caddy:\n    image: caddy:2.11.9-alpine\n"))).toEqual([
      "deploy/compose.yaml:2 uses the image caddy:2.11.9-alpine without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.",
    ]);
  });

  it("fails an unpinned FROM and an unpinned docker:// action", () => {
    expect(imageProblems(imagesIn("Dockerfile", "FROM node:24\n"))).toEqual([
      "Dockerfile:1 uses the image node:24 without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.",
    ]);
    expect(imageProblems(imagesIn("ci.yml", "      - uses: docker://alpine:3\n"))).toEqual([
      "ci.yml:1 uses the image alpine:3 without its digest. Pin it as name:tag@sha256: and the 64 hex digits of its digest.",
    ]);
  });

  it("fails two PostgreSQL images with two digests", () => {
    expect(
      imageProblems([
        { path: ".github/workflows/ci.yml", line: 30, image: `postgres:18-bookworm@sha256:${DIGEST}` },
        { path: "deploy/test-database/compose.yaml", line: 17, image: `postgres:18-bookworm@sha256:${OTHER}` },
        { path: "deploy/postgres/Dockerfile", line: 2, image: `docker.io/library/postgres:18@sha256:${OTHER}` },
      ]),
    ).toEqual([
      `The PostgreSQL images have 2 digests: sha256:${DIGEST} (.github/workflows/ci.yml:30) and sha256:${OTHER} (deploy/test-database/compose.yaml:17, deploy/postgres/Dockerfile:2). Every PostgreSQL image uses one digest, so the tests, CI and an install run the same PostgreSQL.`,
    ]);
  });

  it("knows a PostgreSQL image by its name", () => {
    expect(isPostgres(`postgres:18@sha256:${DIGEST}`)).toBe(true);
    expect(isPostgres(`docker.io/library/postgres:18@sha256:${DIGEST}`)).toBe(true);
    expect(isPostgres("postgres")).toBe(true);
    expect(isPostgres(`postgrest/postgrest:12@sha256:${DIGEST}`)).toBe(false);
  });
});
