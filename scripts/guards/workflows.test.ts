// SPDX-License-Identifier: AGPL-3.0-only

// The approval workflow keeps the triggers, the checkout, the concurrency and
// the settings that its checks depend on (docs/plan.md, section 6). The CI
// workflow checks every commit that a push to main adds. Both workflows pin
// every action to a full commit SHA, with one pin for each action. The tests
// take each pin from the workflows, so an update of an action, which changes
// every use of it, passes them.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTestRepo, FAKE_LIST, FAKE_WORDS, type TestRepo } from "../testing/repo.ts";
import { actionPins, APPROVAL_EVENT_TYPES, BANKID_TEST, approvalsProblems, bankIdTestProblems, block, children, listOf } from "./workflows.ts";

const approvals = readFileSync(new URL("../../.github/workflows/approvals.yml", import.meta.url), "utf8");
const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
/** Both workflows, by file name, as the pin check reads them. */
const WORKFLOWS: ReadonlyMap<string, string> = new Map([
  ["approvals.yml", approvals],
  ["ci.yml", ci],
]);

/** An action as the workflows use it, "name@SHA # version", with the one pin that they give it. */
function pinned(action: string, workflows: ReadonlyMap<string, string> = WORKFLOWS): string {
  const pin = actionPins(workflows).pins.get(action);
  if (pin === undefined) {
    throw new Error(`The workflows do not use ${action}.`);
  }
  return `${action}@${pin.sha} # ${pin.version}`;
}

/** The pin that the workflows give an action: its SHA, and the version in its comment, as in v1.2.3. */
function pinOf(action: string): { sha: string; version: string } {
  const [, sha = "", version = ""] = /@([0-9a-f]{40}) # (\S+)$/.exec(pinned(action)) ?? [];
  return { sha, version };
}

/** A SHA that differs from the given one in its first character. */
const otherSha = (sha: string): string => (sha.startsWith("0") ? "1" : "0") + sha.slice(1);

/** The workflow with one text replaced; the replaced text must be there. */
function changed(from: string, to: string): string {
  expect(approvals).toContain(from);
  return approvals.replace(from, to);
}

const PR_PART =
  "The workflow may name the PR only by github.event.pull_request.number, " +
  'and its head commit only in the line "HEAD_SHA: ${{ github.event.pull_request.head.sha }}". ' +
  "So it names no other part of the PR, no head_ref or base_ref, and no github.event.after or github.event.before.";
const PLAIN_LINE =
  "Outside run:, each line must be one plain key, with a value that ends on that line. " +
  "The guard cannot read a quoted key, a space before a colon, a list item without a key, or a text over more lines, as after | or >.";
const BRACKETS =
  "The workflow holds { }, [ ] or a .* filter outside run:. The guard cannot see the keys in a { } or [ ] form, " +
  "or what an index such as a['b'] or a filter reads. Only {} and a one-line list of plain words may hold brackets.";
const LINE_BREAK =
  "The workflow holds a character that YAML reads as a line break, where the guard sees none: " +
  "a carriage return without a line feed, U+0085, U+2028 or U+2029.";
const NAMES_RESULT = "          NAMES_RESULT: ${{ needs.names.result }}\n";
/** The checkout as the workflows pin it, with its version comment, and without it. */
const CHECKOUT_PIN = pinned("actions/checkout");
const CHECKOUT = CHECKOUT_PIN.replace(/ # .*$/, "");
const NAMES_CHECKOUT =
  `        uses: ${CHECKOUT_PIN}\n        with:\n          ref: \${{ github.event.repository.default_branch }}\n          fetch-depth`;
const OUTSIDE_STEP =
  "      - name: The owner wrote the PR, or approved its head commit\n        run: node scripts/approvals/cli.ts outside-approval\n";
const OUTSIDE_ENV_END = "          HEAD_SHA: ${{ github.event.pull_request.head.sha }}\n\n  owner-ok:";

describe("the approval workflow", () => {
  it("has nothing for the guard to find", () => {
    expect(approvalsProblems(approvals)).toEqual([]);
  });

  it("runs on pull_request_target only, for the events that change what the checks read, for PRs into main", () => {
    const triggers = children(block(approvals, "on") ?? []);
    expect([...triggers.keys()]).toEqual(["pull_request_target"]);
    expect(listOf(triggers.get("pull_request_target") ?? [], "types")).toEqual(APPROVAL_EVENT_TYPES);
    expect(listOf(triggers.get("pull_request_target") ?? [], "branches")).toEqual(["main"]);
  });

  it("passes every check the event's head commit, and Names who started the run and whose rights it has", () => {
    const jobs = children(block(approvals, "jobs") ?? []);
    expect([...jobs.keys()]).toEqual(["names", "outside-approval", "owner-ok"]);
    for (const lines of jobs.values()) {
      expect(lines.map((line) => line.trim())).toContain("HEAD_SHA: ${{ github.event.pull_request.head.sha }}");
    }
    const names = (jobs.get("names") ?? []).map((line) => line.trim());
    expect(names).toContain("TRIGGERING_ACTOR: ${{ github.triggering_actor }}");
    // So that a run Dependabot started says why it has no list.
    expect(names).toContain("RUN_ACTOR: ${{ github.actor }} # whose rights the run has, which a re-run keeps");
  });
});

describe("the approval workflow guard", () => {
  it("fails a second trigger, such as a review, which runs the PR's own copy of the workflow", () => {
    const text = changed("    branches: [main]\n", "    branches: [main]\n  pull_request_review:\n    types: [submitted]\n");
    expect(approvalsProblems(text)).toEqual([
      "The workflow must run on pull_request_target only, which always runs the default branch's copy. It also runs on pull_request_review.",
    ]);
  });

  it("fails a missing event type and another branch", () => {
    const text = changed("edited, ready_for_review", "ready_for_review").replace("branches: [main]", "branches: [main, next]");
    expect(approvalsProblems(text)).toEqual([
      "pull_request_target must also run on edited.",
      "pull_request_target must run only for PRs into main.",
    ]);
  });

  it("fails a concurrency group per kind of event, and a run that is cancelled", () => {
    for (const text of [
      changed("approvals-${{ github.event.pull_request.number }}", "approvals-${{ github.event_name }}-${{ github.event.pull_request.number }}"),
      changed("cancel-in-progress: false", "cancel-in-progress: true"),
    ]) {
      expect(approvalsProblems(text)).toEqual([
        "The concurrency group must be one per PR, approvals-${{ github.event.pull_request.number }}, with cancel-in-progress: false.",
      ]);
    }
  });

  it("fails a checkout of the PR", () => {
    const text = changed(
      "ref: ${{ github.event.repository.default_branch }}\n          fetch-depth",
      "ref: ${{ github.event.pull_request.head.ref }}\n          fetch-depth",
    );
    expect(approvalsProblems(text)).toEqual(["Every checkout must check out the default branch, and nothing else.", PR_PART]);
  });

  it("fails a checkout of another repository, such as the author's fork, and any other input an action does not need", () => {
    for (const repository of [
      "${{ github.event.sender.login }}/${{ github.event.repository.name }}",
      "${{ github.actor }}/${{ github.event.repository.name }}",
      "${{ github.event['pull_request']['head']['repo']['full_name'] }}",
    ]) {
      const text = changed(NAMES_CHECKOUT, NAMES_CHECKOUT.replace("        with:\n", `        with:\n          repository: ${repository}\n`));
      expect(approvalsProblems(text)).toContain(
        "The step that uses actions/checkout may give it only ref, fetch-depth and persist-credentials. It also gives repository.",
      );
    }
    const two = changed("          persist-credentials: false\n", "          persist-credentials: false\n          path: other\n          token: x\n");
    expect(approvalsProblems(two)).toEqual([
      "The step that uses actions/checkout may give it only ref, fetch-depth and persist-credentials. It also gives path and token.",
    ]);
    const cache = changed("          package-manager-cache: false\n", "          package-manager-cache: false\n          cache: pnpm\n");
    expect(approvalsProblems(cache)).toEqual([
      "The step that uses actions/setup-node may give it only node-version-file and package-manager-cache. It also gives cache.",
    ]);
  });

  it("fails an input to checkout however the step is written: with first, or the action's name in other cases", () => {
    const step =
      "      - with:\n          repository: someone/nortfox\n" +
      `          ref: \${{ github.event.repository.default_branch }}\n        uses: ${CHECKOUT}\n`;
    for (const text of [
      changed("      - uses: actions/setup-node", `${step}      - uses: actions/setup-node`),
      changed(
        NAMES_CHECKOUT,
        NAMES_CHECKOUT.replace("actions/checkout", "Actions/Checkout").replace("        with:\n", "        with:\n          repository: x/y\n"),
      ),
    ]) {
      expect(approvalsProblems(text)).toEqual([
        "The step that uses actions/checkout may give it only ref, fetch-depth and persist-credentials. It also gives repository.",
      ]);
    }
  });

  it("fails any other action, an action not pinned to a commit, and a reusable workflow", () => {
    const only = "The workflow may use only actions/checkout and actions/setup-node, each pinned to a full commit SHA.";
    const sha = CHECKOUT.slice(-40);
    for (const uses of ["actions/checkout@v7.0.1", `someone/checkout-pr@${sha}`, `"${CHECKOUT}"`, `actions/checkout/sub@${sha}`]) {
      expect(approvalsProblems(changed(`        uses: ${CHECKOUT_PIN}\n`, `        uses: ${uses}\n`))).toEqual([`${only} It uses "${uses}".`]);
    }
    const reusable = changed("  owner-ok:\n", "  reuse:\n    uses: ./.github/workflows/other.yml\n  owner-ok:\n");
    expect(approvalsProblems(reusable)).toContain(`${only} It uses "./.github/workflows/other.yml".`);
  });

  it("fails each line the guard cannot read as one plain key with its value", () => {
    for (const text of [
      changed("    branches: [main]\n", '    branches: [main]\n  "pull_request_review":\n    types: [submitted]\n'),
      changed("    branches: [main]\n", "    branches: [main]\n  'pull_request_review':\n    types: [submitted]\n"),
      changed("    branches: [main]\n", "    branches: [main]\n  pull_request_review :\n    types: [submitted]\n"),
      // A quoted key, which the rule on checkouts does not see, reads the head commit from env.
      changed(NAMES_CHECKOUT, NAMES_CHECKOUT.replace("ref: ${{ github.event.repository.default_branch }}", '"ref": ${{ env.HEAD_SHA }}')),
      // A quoted text over two lines: its second line looks like a comment, which the guard does not read.
      changed(NAMES_RESULT, `${NAMES_RESULT}          LIST: "x\n          # \${{ secrets.PROTECTED_NAMES }}"\n`),
      changed(NAMES_RESULT, `${NAMES_RESULT}          LIST: |\n            # \${{ secrets.PROTECTED_NAMES }}\n`),
      changed(NAMES_RESULT, `${NAMES_RESULT}          LIST: >-\n            x\n`),
      changed(NAMES_RESULT, `${NAMES_RESULT}          LIST: 'x\n`),
      changed(NAMES_RESULT, `${NAMES_RESULT}          LIST:x\n`),
    ]) {
      expect(approvalsProblems(text)).toEqual([PLAIN_LINE]);
    }
    expect(approvalsProblems(changed("    branches: [main]\n", "    branches:\n      - main\n"))).toContain(PLAIN_LINE);
  });

  it("reads a quoted value that ends on its line", () => {
    for (const value of ['"x"', "'it''s'", '"x" # a note', "''"]) {
      expect(approvalsProblems(changed(NAMES_RESULT, `${NAMES_RESULT}          LIST: ${value}\n`))).toEqual([]);
    }
  });

  it("fails a { } or [ ] form, an index and a .* filter", () => {
    const after = changed(
      "      - name: Check the PR's files, paths, title, body, branch and commits\n",
      `      - uses: ${CHECKOUT}\n        with: { ref: "\${{ github.event.after }}", clean: false, persist-credentials: false }\n` +
        "      - name: Check the PR's files, paths, title, body, branch and commits\n",
    );
    expect(approvalsProblems(after)).toEqual([PR_PART, BRACKETS]);
    for (const value of [
      "{ repository: someone/nortfox }",
      "[a, b: c]",
      "[a, {b: c}]",
      "${{ github['event'].number }}",
      "${{ join(github.event.commits.*.id) }}",
    ]) {
      expect(approvalsProblems(changed(NAMES_RESULT, `${NAMES_RESULT}          OTHER: ${value}\n`))).toEqual([BRACKETS]);
    }
  });

  it("fails a character that YAML reads as a line break, also in a comment", () => {
    for (const lineBreak of ["\r", "\u0085", "\u2028", "\u2029"]) {
      const text = changed("    branches: [main]\n", `    branches: [main]\n  # a note${lineBreak}  pull_request_review:\n`);
      expect(approvalsProblems(text)).toEqual([LINE_BREAK]);
    }
  });

  it("reads the keys of a step that starts with run:, and leaves the text of a run: block alone", () => {
    const runFirst = changed(
      OUTSIDE_STEP,
      "      - run: node scripts/approvals/cli.ts outside-approval\n        name: The owner wrote the PR, or approved its head commit\n",
    );
    expect(approvalsProblems(runFirst)).toEqual([]);
    expect(approvalsProblems(runFirst.replace(OUTSIDE_ENV_END, `          "LIST": x\n${OUTSIDE_ENV_END}`))).toEqual([PLAIN_LINE]);
    const script = OUTSIDE_STEP.replace(
      "run: node scripts/approvals/cli.ts outside-approval\n",
      "run: |\n          echo \"{ref: x}\" 'a: [b]'\n          node scripts/approvals/cli.ts outside-approval\n",
    );
    expect(approvalsProblems(changed(OUTSIDE_STEP, script))).toEqual([]);
  });

  it("fails a check without the event's head commit", () => {
    const text = changed(
      "          HEAD_SHA: ${{ github.event.pull_request.head.sha }}\n          NAMES_RESULT",
      "          NAMES_RESULT",
    );
    expect(approvalsProblems(text)).toEqual([
      'The job owner-ok must pass "HEAD_SHA: ${{ github.event.pull_request.head.sha }}" to its check.',
    ]);
  });

  it("fails an expression inside a run: step, also in a block and in a shell comment", () => {
    for (const run of [
      "run: node scripts/names/cli.ts --pr --head ${{ github.event.pull_request.head.sha }}",
      "run: |\n          set -euo pipefail\n\n          # ${{ github.triggering_actor }}\n          node scripts/names/cli.ts --pr",
    ]) {
      expect(approvalsProblems(changed("run: node scripts/names/cli.ts --pr", run))).toContain(
        "A run: step holds an expression. Pass the value in through env instead.",
      );
    }
  });

  it("fails who started the run anywhere but in Names' env", () => {
    const text = changed("    name: Names\n", "    name: Names\n    if: github.triggering_actor == 'someone'\n");
    expect(approvalsProblems(text)).toEqual([
      'Who started the run may appear only in the line "TRIGGERING_ACTOR: ${{ github.triggering_actor }}".',
    ]);
  });

  it("fails a Names job without the list, without who started the run, or without the history", () => {
    const text = changed("          PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}\n", "")
      .replace("          TRIGGERING_ACTOR: ${{ github.triggering_actor }}\n", "")
      .replace("          fetch-depth: 0 # the whole history, to find where the PR branched off\n", "");
    expect(approvalsProblems(text)).toEqual([
      'The Names job must read the protected names list: "PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}".',
      'The Names job must know who started the run: "TRIGGERING_ACTOR: ${{ github.triggering_actor }}".',
      'The Names job must check out the whole history, to find where the PR branched off: "fetch-depth: 0".',
    ]);
  });

  const SECRETS_ONLY_IN_ONE_LINE = 'The workflow may name its secrets only in the line "PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}".';
  const ONLY_THE_CHECK_STEP =
    'In the Names job, only the env of the step that runs "run: node scripts/names/cli.ts --pr" may read the protected names list.';

  it("fails the list in another job, in its step or in its own env", () => {
    for (const text of [
      changed(NAMES_RESULT, `${NAMES_RESULT}          PROTECTED_NAMES: \${{ secrets.PROTECTED_NAMES }}\n`),
      changed("    needs: names\n", "    needs: names\n    env:\n      PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}\n"),
    ]) {
      expect(approvalsProblems(text)).toEqual(["Only the Names job may read the protected names list, and owner-ok reads it."]);
    }
  });

  it("fails the list in the workflow's own env, which every job gets", () => {
    const text = changed("  OWNER_LOGIN: Ninfendo\n", "  OWNER_LOGIN: Ninfendo\n  PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}\n");
    expect(approvalsProblems(text)).toEqual([
      "Only the Names job may read the protected names list, and the workflow reads it outside its jobs.",
    ]);
  });

  it("fails the list anywhere in the Names job but the env of the step that runs the check", () => {
    for (const text of [
      changed("    timeout-minutes: 15\n", "    timeout-minutes: 15\n    env:\n      PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}\n"),
      changed(
        "          package-manager-cache: false\n      - name: Check the PR's files",
        "          package-manager-cache: false\n        env:\n          PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}\n      - name: Check the PR's files",
      ),
      changed(
        "          persist-credentials: false\n      - uses: actions/setup-node",
        "          persist-credentials: false\n          PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}\n      - uses: actions/setup-node",
      ),
    ]) {
      expect(approvalsProblems(text)).toContain(ONLY_THE_CHECK_STEP);
    }
  });

  it("fails every other way to name a secret, in any case, also all of them at once", () => {
    for (const line of [
      "          LIST: ${{ secrets.PROTECTED_NAMES }}\n",
      "          PROTECTED_NAMES: ${{ SECRETS.protected_names }}\n",
      "          PROTECTED_NAMES: ${{ secrets['PROTECTED_NAMES'] }}\n",
      "          ALL: ${{ toJSON(secrets) }}\n",
      '          PROTECTED_NAMES: "${{ secrets.PROTECTED_NAMES }}"\n',
    ]) {
      expect(approvalsProblems(changed(NAMES_RESULT, `${NAMES_RESULT}${line}`))).toContain(SECRETS_ONLY_IN_ONE_LINE);
    }
    const inherit = changed("  owner-ok:\n", "  reuse:\n    uses: ./.github/workflows/other.yml\n    secrets: inherit\n  owner-ok:\n");
    expect(approvalsProblems(inherit)).toContain(SECRETS_ONLY_IN_ONE_LINE);
  });

  it("fails a whole object passed with toJSON", () => {
    expect(approvalsProblems(changed(NAMES_RESULT, `${NAMES_RESULT}          EVENT: \${{ toJSON(github.event) }}\n`))).toEqual([
      "The workflow passes no whole object with toJSON. Pass each value it needs on its own.",
    ]);
  });

  it("fails any part of the PR but its number, and the event's own head commits, in any case", () => {
    for (const value of [
      "github.head_ref",
      "github.base_ref",
      "github.event.pull_request.head.repo.full_name",
      "github.event.pull_request.base.sha",
      "github.event.PULL_REQUEST.Head.Sha",
      "github.event.pull_request.merge_commit_sha",
      "github.event.pull_request.title",
      "github.event.pull_request",
      "github.event.pull_request.numbers",
      "github.event.after",
      "github.event.Before",
    ]) {
      expect(approvalsProblems(changed(NAMES_RESULT, `${NAMES_RESULT}          BRANCH: \${{ ${value} }}\n`))).toEqual([PR_PART]);
    }
    // Read by index, the PR also fails the rule on brackets.
    for (const value of [
      "github['head_ref']",
      "github.event.pull_request['head']['ref']",
      "github.event['pull_request']['head']['ref']",
      'github.event["pull_request"]["head"]',
    ]) {
      expect(approvalsProblems(changed(NAMES_RESULT, `${NAMES_RESULT}          BRANCH: \${{ ${value} }}\n`))).toEqual([PR_PART, BRACKETS]);
    }
  });

  it("fails a YAML anchor, alias or merge key, which could copy the list into another job", () => {
    const anchored = changed("        env:\n          PROTECTED_NAMES", "        env: &names\n          PROTECTED_NAMES");
    for (const text of [anchored, anchored.replace(NAMES_RESULT, `${NAMES_RESULT}          <<: *names\n`)]) {
      expect(approvalsProblems(text)).toContain("The workflow uses a YAML anchor or alias. They copy lines without the guard seeing them.");
    }
    expect(approvalsProblems(changed("    needs: names\n", "    needs: names\n    env: *names\n"))).toEqual([
      "The workflow uses a YAML anchor or alias. They copy lines without the guard seeing them.",
    ]);
  });

  it("fails a backslash outside run:, which YAML can read as an escape", () => {
    const text = changed(NAMES_RESULT, `${NAMES_RESULT}          LIST: "\${{ \\x73ecrets.PROTECTED_NAMES }}"\n`);
    expect(approvalsProblems(text)).toEqual(["The workflow holds a backslash outside run:. YAML reads it as an escape in a quoted text."]);
  });

  it("fails a workflow that has none of what it needs", () => {
    expect(approvalsProblems("name: Approvals\n")).toEqual([
      "pull_request_target must also run on opened, synchronize, reopened, edited, ready_for_review, labeled, unlabeled.",
      "pull_request_target must run only for PRs into main.",
      "The concurrency group must be one per PR, approvals-${{ github.event.pull_request.number }}, with cancel-in-progress: false.",
      "Every checkout must check out the default branch, and nothing else.",
      'The Names job must read the protected names list: "PROTECTED_NAMES: ${{ secrets.PROTECTED_NAMES }}".',
      'The Names job must know who started the run: "TRIGGERING_ACTOR: ${{ github.triggering_actor }}".',
      'The Names job must check out the whole history, to find where the PR branched off: "fetch-depth: 0".',
    ]);
  });

  it("reads blocks, keys and lists, and finds nothing where nothing is", () => {
    expect(block("a: 1\n", "on")).toBeUndefined();
    expect(block("on:\n  push:\n# note\nb: 2\n", "on")).toEqual(["  push:", "# note"]);
    expect([...children(["  push:", "    branches: [main]", "", "# note"]).entries()]).toEqual([["push", ["    branches: [main]"]]]);
    expect(listOf(["    types: [a, b]"], "branches")).toEqual([]);
  });
});

describe("the pins of the workflows' actions", () => {
  const RULE =
    'Each action must be pinned to a full commit SHA, 40 characters of lower-case hex, with its version in a comment after it: "uses: <action>@<SHA> # v<version>".';
  const ONE_PIN = "Give every use of an action the same pin.";
  const UNREADABLE =
    "The pin check reads one line at a time, so it cannot tell whether this line holds a uses: key. " +
    'Outside run:, it takes no backslash, no key after "? ", no alias as a key, no character that YAML reads as a line break, ' +
    "and no { } or [ ] form but {} and a one-line list of plain words.";

  /** Both workflows, with the first `from` in one of them replaced; the text must be there. */
  function withChange(file: string, from: string, to: string): Map<string, string> {
    const text = WORKFLOWS.get(file) ?? "";
    expect(text).toContain(from);
    return new Map([...WORKFLOWS, [file, text.replace(from, to)]]);
  }

  /** Where the first line of a workflow that holds `find` is, as the problems say it: "ci.yml, line 51". */
  function where(file: string, find: string, text: string = WORKFLOWS.get(file) ?? ""): string {
    const at = text.split("\n").findIndex((line) => line.includes(find));
    expect(at).toBeGreaterThan(-1);
    return `${file}, line ${String(at + 1)}`;
  }

  /** The pin in a uses: value, "SHA # version". */
  const pinIn = (uses: string): string => uses.slice(uses.indexOf("@") + 1);

  it("pins every action of both workflows, zizmor's included, with one pin for each action", () => {
    const { pins, problems } = actionPins(WORKFLOWS);
    expect(problems).toEqual([]);
    expect([...pins.keys()].sort()).toEqual(["actions/checkout", "actions/setup-node", "pnpm/action-setup", "zizmorcore/zizmor-action"]);
    for (const pin of pins.values()) {
      expect(pin.sha).toMatch(/^[0-9a-f]{40}$/);
      expect(pin.version).toMatch(/^v\d+(?:\.\d+)*$/);
    }
  });

  it("fails a tag, a branch, a short or long SHA, a SHA in upper case, and a uses: line it cannot read, in either workflow", () => {
    const { sha, version } = pinOf("actions/checkout");
    const first = `- uses: ${CHECKOUT_PIN}`;
    for (const uses of [
      `actions/checkout@${version} # ${version}`,
      `actions/checkout@main # ${version}`,
      `actions/checkout@${sha.slice(0, 7)} # ${version}`,
      `actions/checkout@${sha}0 # ${version}`,
      `actions/checkout@${sha.toUpperCase()} # ${version}`,
      `"${CHECKOUT}" # ${version}`,
      "./.github/actions/checkout",
      "docker://alpine:3",
    ]) {
      for (const file of ["ci.yml", "approvals.yml"]) {
        // approvals.yml writes its checkouts after a name: key, ci.yml after "- ".
        const from = file === "ci.yml" ? first : `  uses: ${CHECKOUT_PIN}`;
        const to = file === "ci.yml" ? `- uses: ${uses}` : `  uses: ${uses}`;
        expect(actionPins(withChange(file, from, to)).problems).toEqual([`${where(file, from)}: "${to.trim()}". ${RULE}`]);
      }
    }
    // A quoted key, a space before the colon, two spaces after it, and a { } or [ ] form, also with the full pin.
    // Within quotes, " #" is text, so the line is read whole.
    for (const to of [
      `- "uses": ${CHECKOUT_PIN}`,
      `- 'uses': ${CHECKOUT_PIN}`,
      `- uses : ${CHECKOUT_PIN}`,
      `- uses:  ${CHECKOUT_PIN}`,
      "- { uses: actions/checkout@main }",
      "- {uses: actions/checkout@main}",
      `- {name: Check out, "uses": ${CHECKOUT}} # ${version}`,
      `- {name: Check out,uses: ${CHECKOUT}} # ${version}`,
      '- {name: "Check out #1", uses: actions/checkout@main}',
      "- {name: 'Check out #1', uses: actions/checkout@main}",
      "- [uses: actions/checkout@main]",
    ]) {
      expect(actionPins(withChange("ci.yml", first, to)).problems).toEqual([`${where("ci.yml", first)}: "${to}". ${RULE}`]);
    }
    // A uses: key at the start of a line.
    const atStart = withChange("ci.yml", "\njobs:\n", "\nuses: actions/checkout@main\njobs:\n");
    expect(actionPins(atStart).problems).toEqual([
      `${where("ci.yml", "uses: actions/checkout@main", atStart.get("ci.yml"))}: "uses: actions/checkout@main". ${RULE}`,
    ]);
  });

  it("fails a line where it cannot tell whether a uses: key is there, as it reads one line at a time", () => {
    const first = `- uses: ${CHECKOUT_PIN}`;
    // Each holds a uses: key that GitHub reads: by an escape, after "? ", by an alias, or in a { } form over more lines,
    // where a line in quotes starts with "#". The problem names the first line of each.
    for (const [to, line] of [
      ['- "u\\x73es": actions/checkout@main', '- "u\\x73es": actions/checkout@main'],
      ["- ? uses\n        : actions/checkout@main", "- ? uses"],
      ["- ?\n          uses\n        : actions/checkout@main", "- ?"],
      ["- *uses : actions/checkout@main", "- *uses : actions/checkout@main"],
      ['- {name: "Check out\n        #", uses: actions/checkout@main}', '- {name: "Check out'],
      ["- {name: Check out #1, uses: actions/checkout@main}", "- {name: Check out #1, uses: actions/checkout@main}"],
      ["- {name: Check out, with: {persist-credentials: false}}", "- {name: Check out, with: {persist-credentials: false}}"],
    ] as const) {
      expect(actionPins(withChange("ci.yml", first, to)).problems).toEqual([`${where("ci.yml", first)}: "${line}". ${UNREADABLE}`]);
    }
    // A key after "? " needs no "- " before it.
    const from = `  uses: ${CHECKOUT_PIN}`;
    expect(actionPins(withChange("approvals.yml", from, "  ? uses\n        : actions/checkout@main")).problems).toEqual([
      `${where("approvals.yml", from)}: "? uses". ${UNREADABLE}`,
    ]);
    // YAML reads a line break here, where the check reads none: in a comment, and in the text of a run: step.
    const comment = withChange("ci.yml", "    steps:\n", "    steps:\n      # Check out       - uses: actions/checkout@main\n");
    const script = withChange("ci.yml", "          count=0\n", "          count=0\r      - uses: actions/checkout@main\n");
    for (const [workflows, line] of [
      [comment, "# Check out       - uses: actions/checkout@main"],
      [script, "count=0\r      - uses: actions/checkout@main"],
    ] as const) {
      expect(actionPins(workflows).problems).toEqual([`${where("ci.yml", line, workflows.get("ci.yml"))}: "${line}". ${UNREADABLE}`]);
    }
  });

  it("fails a pin without its version comment, or with another comment", () => {
    const { version } = pinOf("actions/checkout");
    for (const uses of [CHECKOUT, `${CHECKOUT} # ${version.slice(1)}`, `${CHECKOUT} # latest`, `${CHECKOUT} #${version}`, `${CHECKOUT} # ${version} and more`]) {
      const from = `- uses: ${CHECKOUT_PIN}`;
      expect(actionPins(withChange("ci.yml", from, `- uses: ${uses}`)).problems).toEqual([
        `${where("ci.yml", from)}: "- uses: ${uses}". ${RULE}`,
      ]);
    }
  });

  it("fails zizmor's action when it is not pinned", () => {
    const from = `uses: ${pinned("zizmorcore/zizmor-action")}`;
    const to = `uses: zizmorcore/zizmor-action@${pinOf("zizmorcore/zizmor-action").version}`;
    expect(actionPins(withChange("ci.yml", from, to)).problems).toEqual([`${where("ci.yml", from)}: "${to}". ${RULE}`]);
  });

  it("fails two pins of one action, in one workflow and across both, also when only the version differs", () => {
    const node = pinned("actions/setup-node");
    const { sha, version } = pinOf("actions/setup-node");
    const firstAt = where("approvals.yml", node);
    for (const other of [`actions/setup-node@${otherSha(sha)} # ${version}`, `actions/setup-node@${sha} # ${version}.1`]) {
      // The browser job's setup-node, in ci.yml, and the outside approval's, the second use in approvals.yml.
      const browser = ci.indexOf("\n  browser:\n");
      const inBrowser = ci.slice(0, browser) + ci.slice(browser).replace(node, other);
      expect(actionPins(new Map([...WORKFLOWS, ["ci.yml", inBrowser]])).problems).toEqual([
        `${where("ci.yml", other, inBrowser)}: actions/setup-node is pinned to ${pinIn(other)} here, but to ${pinIn(node)} in ${firstAt}. ${ONE_PIN}`,
      ]);
      const second = approvals.indexOf(node) + 1;
      const inApprovals = approvals.slice(0, second) + approvals.slice(second).replace(node, other);
      expect(actionPins(new Map([...WORKFLOWS, ["approvals.yml", inApprovals]])).problems).toEqual([
        `${where("approvals.yml", other, inApprovals)}: actions/setup-node is pinned to ${pinIn(other)} here, but to ${pinIn(node)} in ${firstAt}. ${ONE_PIN}`,
      ]);
    }
  });

  it("takes a new pin that every use of an action has, as an update writes it, and reads an action's name in any case", () => {
    const node = pinned("actions/setup-node");
    const { sha, version } = pinOf("actions/setup-node");
    const update = `actions/setup-node@${otherSha(sha)} # ${version}.1`;
    const updated = new Map([...WORKFLOWS].map(([file, text]) => [file, text.replaceAll(node, update)]));
    expect(actionPins(updated).problems).toEqual([]);
    expect(pinned("actions/setup-node", updated)).toBe(update);
    // GitHub reads an action's name in any case, so a name in other cases is the same action, with the same pin.
    const cased = withChange("approvals.yml", node, node.replace("actions/setup-node", "Actions/Setup-Node"));
    expect(actionPins(cased)).toEqual(actionPins(WORKFLOWS));
  });

  it("reads no comment and nothing in a run: step, and finds nothing where nothing is", () => {
    const comment = withChange("ci.yml", "    steps:\n", "    steps:\n      # uses: actions/checkout@v7\n");
    const atStart = withChange("ci.yml", "\njobs:\n", "\n# uses: actions/checkout@v7\njobs:\n");
    const after = withChange("ci.yml", "      - name: Install\n", "      - name: Install # uses: actions/checkout@v7\n");
    // A quote inside a word opens no quoted text, and {} is a whole { } form, so the comment after each is cut.
    const word = withChange("ci.yml", "      - name: The web app's build\n", "      - name: The web app's build # uses: [actions/checkout@v7\n");
    const empty = withChange("ci.yml", "\npermissions: {}\n", "\npermissions: {} # uses: {actions/checkout@v7\n");
    const script = withChange("ci.yml", "          count=0\n", "          count=0\n          uses: actions/checkout@v7\n");
    const run = withChange("ci.yml", "        run: pnpm fixtures\n", "        run: echo uses: actions/checkout@v7\n");
    for (const workflows of [comment, atStart, after, word, empty, script, run]) {
      expect(actionPins(workflows)).toEqual(actionPins(WORKFLOWS));
    }
    expect(actionPins(new Map([["other.yml", "name: Other\n"]]))).toEqual({ pins: new Map(), problems: [] });
  });
});

// The CI workflow's "names (main)" job checks every commit that a push to main
// adds, and no newer run cancels a run on main.

describe("the CI workflow", () => {
  const STEP = "No protected name in a commit the push added";
  const CLI = fileURLToPath(new URL("../names/cli.ts", import.meta.url)).replaceAll("\\", "/");

  const indentOf = (line: string): number => line.length - line.trimStart().length;

  /** The line at `start` and the lines under it: those indented further, and blank lines among them. */
  function linesUnder(lines: readonly string[], start: number): string[] {
    const indent = indentOf(lines[start] ?? "");
    const end = lines.findIndex((line, index) => index > start && line.trim() !== "" && indentOf(line) <= indent);
    return lines.slice(start, end === -1 ? undefined : end);
  }

  /** The lines of the step with this name, from its "- name:" line. */
  function step(workflow: string, name: string): string[] {
    const lines = workflow.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
    if (start === -1) {
      throw new Error(`No step is named ${JSON.stringify(name)}.`);
    }
    return linesUnder(lines, start);
  }

  /** The script in a step's "run: |", as bash gets it. */
  function script(workflow: string, name: string): string {
    const lines = step(workflow, name);
    const run = lines.findIndex((line) => line.trim() === "run: |");
    if (run === -1) {
      throw new Error(`The step ${JSON.stringify(name)} has no "run: |".`);
    }
    const body = linesUnder(lines, run).slice(1);
    const indent = Math.min(...body.filter((line) => line.trim() !== "").map(indentOf));
    return body.map((line) => line.slice(indent)).join("\n");
  }

  /** bash. On Windows, the one that comes with git: a bare "bash" may be another one, such as WSL's. */
  function bash(): string {
    if (process.platform !== "win32") {
      return "bash";
    }
    const gitCore = spawnSync("git", ["--exec-path"], { encoding: "utf8" }).stdout.trim();
    return `${gitCore}/../../../bin/bash.exe`;
  }

  /**
   * A stand-in for the names check, for the tests of which texts the step
   * passes it: it notes each label and fails on a made-up word. It is quick,
   * where each run of the real check starts Node.
   */
  const STAND_IN = `stand_in() { printf '%s\\n' "$3" >> "$RUNNER_TEMP/labels"; ! grep -qiE '${FAKE_WORDS.join("|")}'; }\n`;

  interface StepRun {
    readonly code: number | null;
    readonly out: string;
    readonly err: string;
    /** The labels the stand-in was given, in order. */
    readonly labels: string[];
  }

  /** Runs the step's script in a repository, as CI runs it after a push. */
  function runStep(repo: TestRepo, before: string, after: string, check: "real" | "stand-in"): StepRun {
    const body = script(ci, STEP);
    const call = "node scripts/names/cli.ts --text --label";
    expect(body).toContain(call);
    expect(CLI).not.toContain("'");
    const runnable =
      check === "real"
        ? body.replaceAll("node scripts/names/cli.ts", `node '${CLI}'`)
        : STAND_IN + body.replaceAll(call, "stand_in --text --label");
    const temp = `${repo.dir.replaceAll("\\", "/")}/.git`;
    // The labels file is emptied first, so it is there even when the stand-in is never called.
    const result = spawnSync(bash(), ["-c", `: > "$RUNNER_TEMP/labels"\n${runnable}`], {
      cwd: repo.dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        PROTECTED_NAMES: FAKE_LIST,
        NORTFOX_PROTECTED_NAMES_FILE: undefined,
        RUNNER_TEMP: temp,
        BEFORE: before,
        AFTER: after,
      },
    });
    const labels = readFileSync(`${temp}/labels`, "utf8")
      .split("\n")
      .filter((line) => line !== "");
    return { code: result.status, out: result.stdout, err: result.stderr, labels };
  }

  /** The labels of the three texts of each commit, in the order given. */
  const labelsOf = (...commits: string[]): string[] =>
    commits.flatMap((commit) => {
      const short = `commit ${commit.slice(0, 7)}`;
      return [short, `${short} author`, `${short} committer`];
    });

  function withRepo(test: (repo: TestRepo, head: () => string) => void): void {
    const repo = createTestRepo();
    try {
      test(repo, () => repo.git("rev-parse", "HEAD").trim());
    } finally {
      repo.remove();
    }
  }

  function expectNoWord(text: string): void {
    for (const word of FAKE_WORDS) {
      expect(text.toLowerCase()).not.toContain(word);
    }
  }

  it("runs the database tests in the build job, against PostgreSQL as a service of the job, with no more permissions", () => {
    const lines = ci.split(/\r?\n/);
    const build = linesUnder(lines, lines.indexOf("  build:"));
    const text = build.join("\n");
    expect(text).toMatch(/^ {4}services:\n {6}postgres:\n {8}image: postgres:18-bookworm@sha256:[0-9a-f]{64}$/m);
    expect(text).toContain("\n        env:\n          POSTGRES_HOST_AUTH_METHOD: trust\n");
    expect(text).toContain('--health-cmd "pg_isready --username postgres --dbname postgres"');
    expect(step(ci, "Test with coverage").map((line) => line.trim())).toEqual([
      "- name: Test with coverage",
      "run: pnpm test:coverage",
      "env:",
      "NORTFOX_TEST_DATABASE_URL: postgres://postgres@localhost:5432/postgres",
    ]);
    const permissions = linesUnder(build, build.indexOf("    permissions:")).map((line) => line.trim());
    expect(permissions).toEqual(["permissions:", "contents: read # check out the code"]);
  });

  /**
   * The lines of a job of a CI workflow, from its key, trimmed and without
   * blank lines. Comment lines stay, unless `comments` is "drop".
   */
  function jobOf(workflow: string, name: string, comments: "keep" | "drop"): string[] {
    const lines = workflow.split(/\r?\n/);
    return linesUnder(lines, lines.indexOf(`  ${name}:`))
      .map((line) => line.trim())
      .filter((line) => line !== "" && (comments === "keep" || !line.startsWith("#")));
  }

  /**
   * The jobs that the tests below hold line by line, each with the comment
   * lines it keeps, and the lines it must have. Each action's pin, the one
   * part that an update changes, comes from the workflows.
   */
  type JobName = "backup" | "compose" | "browser";
  const JOBS: Record<JobName, { comments: "keep" | "drop"; lines: (workflows: ReadonlyMap<string, string>) => string[] }> = {
    backup: {
      comments: "keep",
      lines: (workflows) => [
        "backup:",
        "name: backup",
        "runs-on: ubuntu-24.04",
        "timeout-minutes: 20",
        "permissions:",
        "contents: read # check out the code",
        "steps:",
        `- uses: ${pinned("actions/checkout", workflows)}`,
        "with:",
        "persist-credentials: false",
        "- name: Point-in-time restore from both repositories",
        "run: bash deploy/backup-test/pitr.sh",
      ],
    },
    compose: {
      comments: "keep",
      lines: (workflows) => [
        "compose:",
        "name: compose",
        "runs-on: ubuntu-24.04",
        "timeout-minutes: 35",
        "permissions:",
        "contents: read # check out the code",
        "steps:",
        `- uses: ${pinned("actions/checkout", workflows)}`,
        "with:",
        "persist-credentials: false",
        `- uses: ${pinned("pnpm/action-setup", workflows)}`,
        `- uses: ${pinned("actions/setup-node", workflows)}`,
        "with:",
        "node-version-file: .nvmrc",
        "cache: pnpm",
        "- name: Install",
        "run: pnpm install --frozen-lockfile",
        "- name: Chromium's headless shell",
        "run: pnpm exec playwright install --with-deps --only-shell chromium",
        "- name: The stack through Caddy, and the browser suite against it",
        "run: bash deploy/compose-test/run.sh",
      ],
    },
    browser: {
      comments: "drop",
      lines: (workflows) => [
        "browser:",
        "name: browser",
        "runs-on: ubuntu-24.04",
        "timeout-minutes: 20",
        "permissions:",
        "contents: read # check out the code",
        "steps:",
        `- uses: ${pinned("actions/checkout", workflows)}`,
        "with:",
        "persist-credentials: false",
        `- uses: ${pinned("pnpm/action-setup", workflows)}`,
        `- uses: ${pinned("actions/setup-node", workflows)}`,
        "with:",
        "node-version-file: .nvmrc",
        "cache: pnpm",
        "- name: Install",
        "run: pnpm install --frozen-lockfile",
        "- name: Chromium's headless shell",
        "run: pnpm exec playwright install --with-deps --only-shell chromium",
        "- name: Test in the browser with coverage",
        "run: pnpm test:browser",
      ],
    },
  };

  /** ci.yml with the first `from` in the job `name` replaced; the text must be in that job. */
  function inJob(name: JobName, from: string, to: string): string {
    const start = ci.indexOf(`\n  ${name}:\n`) + 1;
    expect(start).toBeGreaterThan(0);
    const rest = ci.slice(start);
    // The job ends where the next job's key starts, after the job's own key.
    const body = rest.indexOf("\n") + 1;
    const next = rest.slice(body).search(/^ {2}[a-z-]+:$/m);
    expect(rest.slice(0, next === -1 ? undefined : body + next)).toContain(from);
    return ci.slice(0, start) + rest.replace(from, to);
  }

  it("runs the point-in-time restore test in a job of its own, with the checkout alone and no more permissions", () => {
    expect(jobOf(ci, "backup", JOBS.backup.comments)).toEqual(JOBS.backup.lines(WORKFLOWS));
  });

  it("checks the web app's build after the build, and that the client's generated files are up to date (plan 2.14, D27)", () => {
    expect(step(ci, "The web app's build").map((line) => line.trim())).toEqual(["- name: The web app's build", "run: node scripts/guards/web-dist-cli.ts"]);
    const lines = ci.split(/\r?\n/);
    const build = linesUnder(lines, lines.indexOf("  build:"))
      .map((line) => line.trim())
      .filter((line) => !line.startsWith("#"));
    expect(build.indexOf("- name: The web app's build")).toBe(build.indexOf("run: pnpm build") + 1);
    expect(build).toContain("git diff --exit-code -- packages/client/openapi.json packages/client/src/generated.ts packages/client/src/operation-map.ts packages/client/src/redirects.ts");
  });

  it("runs the compose test in a job of its own, with Node, the install and Chromium's headless shell alone and no more permissions", () => {
    expect(jobOf(ci, "compose", JOBS.compose.comments)).toEqual(JOBS.compose.lines(WORKFLOWS));
  });

  it("runs the browser tests in a job of its own, with Node, the install and Chromium's headless shell alone, and no more permissions", () => {
    expect(jobOf(ci, "browser", JOBS.browser.comments)).toEqual(JOBS.browser.lines(WORKFLOWS));
  });

  it("holds those jobs to their steps when an update gives an action a new pin in every use", () => {
    const node = pinned("actions/setup-node");
    const { sha, version } = pinOf("actions/setup-node");
    const update = `actions/setup-node@${otherSha(sha)} # ${version}.1`;
    const updated = new Map([...WORKFLOWS].map(([file, text]) => [file, text.replaceAll(node, update)]));
    const updatedCi = updated.get("ci.yml") ?? "";
    expect(actionPins(updated).problems).toEqual([]);
    for (const [name, job] of Object.entries(JOBS)) {
      expect(jobOf(updatedCi, name, job.comments)).toEqual(job.lines(updated));
    }
    // The compose and browser jobs use setup-node, so they now hold its new pin, and not the old one.
    for (const job of [JOBS.compose, JOBS.browser]) {
      expect(job.lines(updated)).toContain(`- uses: ${update}`);
      expect(job.lines(updated)).not.toContain(`- uses: ${node}`);
    }
  });

  it("fails another action, a pin of its own, another input, and a step more or less in those jobs", () => {
    const node = pinned("actions/setup-node");
    const { sha } = pinOf("actions/setup-node");
    for (const name of ["compose", "browser"] as const) {
      const job = JOBS[name];
      for (const probe of [
        inJob(name, `- uses: ${node}`, `- uses: ${node.replace("actions/setup-node", "someone/setup-node")}`),
        inJob(name, `- uses: ${pinned("actions/checkout")}`, `- uses: ${pinned("actions/checkout").replace("actions/", "someone/")}`),
        inJob(name, `- uses: ${node}`, `- uses: ${node.replace(sha, otherSha(sha))}`),
        inJob(name, "          cache: pnpm\n", "          cache: pnpm\n          cache-dependency-path: pnpm-lock.yaml\n"),
        inJob(name, "      - name: Install\n", "      - name: Something more\n        run: echo more\n      - name: Install\n"),
        inJob(name, "      - name: Chromium's headless shell\n        run: pnpm exec playwright install --with-deps --only-shell chromium\n", ""),
      ]) {
        const workflows = new Map([...WORKFLOWS, ["ci.yml", probe]]);
        expect(jobOf(probe, name, job.comments)).not.toEqual(job.lines(workflows));
      }
    }
  });

  it("makes CI OK need every other job that runs on a PR", () => {
    const lines = ci.split(/\r?\n/);
    const jobs = linesUnder(lines, lines.indexOf("jobs:"))
      .filter((line) => /^ {2}[a-z-]+:$/.test(line))
      .map((line) => line.trim().slice(0, -1));
    expect(jobs).toEqual(["build", "browser", "workflows", "backup", "compose", "ci-ok", "names-main"]);
    const ciOk = linesUnder(lines, lines.indexOf("  ci-ok:")).map((line) => line.trim());
    expect(ciOk).toContain("needs: [build, browser, workflows, backup, compose]");
    expect(ciOk).toContain("if: always()");
  });

  it("never cancels a run on main, and cancels an older run of the same PR", () => {
    expect(/^concurrency:\n((?: {2}.*\n)*)/m.exec(ci)?.[1]).toBe(
      "  group: ci-${{ github.event_name }}-${{ github.event.pull_request.number || github.run_id }}\n" +
        "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n",
    );
  });

  it("gives names (main) the whole history and the range of the push, never inside run:", () => {
    const lines = ci.split(/\r?\n/);
    const job = linesUnder(lines, lines.indexOf("  names-main:")).join("\n");
    expect(job).toContain("fetch-depth: 0");
    expect(job).toContain(`- name: ${STEP}`);
    const found = step(ci, STEP).join("\n");
    expect(found).toContain("if: ${{ !cancelled() }}");
    expect(found).toMatch(/^ {10}BEFORE: \$\{\{ github\.event\.before \}\}$/m);
    expect(found).toMatch(/^ {10}AFTER: \$\{\{ github\.sha \}\}$/m);
    expect(found).toMatch(/^ {10}PROTECTED_NAMES: \$\{\{ secrets\.PROTECTED_NAMES \}\}$/m);
    expect(script(ci, STEP)).not.toContain("${{");
  });

  it("checks every commit that the push added, and goes on after a find", () => {
    withRepo((repo, head) => {
      repo.commitAll("Start");
      const before = head();
      // Author and committer both carry a made-up word.
      repo.git("-c", `user.name=${FAKE_WORDS[1]}`, "commit", "--quiet", "--allow-empty", "-m", "Tidy");
      const named = head();
      repo.commitAll(`Add the ${FAKE_WORDS[0]} notes`);
      const after = head();

      // The newest commit is checked first, so the find in it must not stop the check.
      const found = runStep(repo, before, after, "real");
      expect(found.code).toBe(1);
      expect(found.err.split("\n").filter((line) => line.endsWith("holds a protected name."))).toEqual([
        `names: commit ${after.slice(0, 7)} holds a protected name.`,
        `names: commit ${named.slice(0, 7)} author holds a protected name.`,
        `names: commit ${named.slice(0, 7)} committer holds a protected name.`,
      ]);
      expect(found.out).toContain("names: checked 2 commits that the push added.");
      expectNoWord(found.out + found.err);
    });
  });

  it("checks the commits that a merge brings in", () => {
    withRepo((repo, head) => {
      repo.commitAll("Start");
      const before = head();
      repo.git("checkout", "--quiet", "-b", "side");
      repo.commitAll(`Add the ${FAKE_WORDS[0]} notes`);
      const side = head();
      repo.git("checkout", "--quiet", "main");
      repo.git("merge", "--quiet", "--no-ff", "-m", "Merge side", "side");
      const merge = head();

      const found = runStep(repo, before, merge, "stand-in");
      expect(found.code).toBe(1);
      expect([...found.labels].sort()).toEqual(labelsOf(merge, side).sort());
      expect(found.out).toContain("names: checked 2 commits that the push added.");
    });
  });

  it("checks the pushed commit alone when the push made the branch", () => {
    withRepo((repo, head) => {
      repo.commitAll(`Add the ${FAKE_WORDS[0]} notes`);
      repo.commitAll("Finish");
      const after = head();

      const clean = runStep(repo, "0".repeat(40), after, "stand-in");
      expect(clean).toMatchObject({ code: 0, err: "", labels: labelsOf(after) });
      expect(clean.out).toContain("names: checked 1 commits that the push added.");
    });
  });

  it("fails when it cannot tell which commits the push added", () => {
    withRepo((repo, head) => {
      repo.commitAll("Start");
      for (const before of ["1".repeat(40), "main", ""]) {
        const missing = runStep(repo, before, head(), "stand-in");
        expect(missing).toMatchObject({ code: 1, labels: [] });
        expect(missing.err).toContain("names: the commit before the push is not in the clone");
      }
      for (const after of ["HEAD", ""]) {
        const notAnId = runStep(repo, "0".repeat(40), after, "stand-in");
        expect(notAnId).toMatchObject({ code: 1, labels: [] });
        expect(notAnId.err).toContain("names: the pushed commit is not a commit id.");
      }
    });
  });

  it("finds the steps it looks for, and fails on those it does not", () => {
    const workflow =
      "jobs:\n  a:\n    steps:\n      - name: One\n        run: |\n          echo one\n\n          echo two\n      - name: Two\n        run: echo two\n";
    expect(script(workflow, "One")).toBe("echo one\n\necho two");
    expect(() => script(workflow, "Two")).toThrow('The step "Two" has no "run: |".');
    expect(() => step(workflow, "Three")).toThrow('No step is named "Three".');
  });
});

// The test against BankID's test environment (slice 2f, part 4; issue
// section 11; PL6): a workflow of its own, on a schedule and on demand, that
// reads only contents, pins each action as ci.yml does and the zip's SHA-256,
// checks that hash before it opens the zip, fetches over https alone, uses no
// secret, and that no required check needs. The pins come from ci.yml, so a
// move of a pin there moves it here too. Outside run: it keeps to the plain
// YAML of the approval workflow, so a quoted key or a space before a colon
// hides no trigger, scope or job. Its run: steps are read whole, the one-line
// ones too: one fetch, one unzip, and every checkout without credentials.

describe("the BankID test workflow", () => {
  const bankIdTest = readFileSync(new URL("../../.github/workflows/bankid-test.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const ciText = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");

  /** The workflow with one text replaced; the replaced text must be there. */
  function withChange(from: string, to: string): string {
    expect(bankIdTest).toContain(from);
    return bankIdTest.replace(from, to);
  }

  /** The use of `action` in ci.yml, "name@SHA # version", as the BankID workflow must give it too. */
  function ciUse(action: string): string {
    const use = new RegExp(`uses: (${action.replace("/", "\\/")}@[0-9a-f]{40} # v[0-9.]+)$`, "m").exec(ciText)?.[1];
    if (use === undefined) {
      throw new Error(`ci.yml does not use ${action}.`);
    }
    return use;
  }

  it("the BankID test workflow runs on a schedule and on demand, reads only contents, pins its actions and the zip's hash, uses no secret, and no required check needs it", () => {
    expect(bankIdTestProblems(bankIdTest, ciText)).toEqual([]);
    expect([...children(block(bankIdTest, "on") ?? []).keys()]).toEqual(["schedule", "workflow_dispatch"]);
    expect(bankIdTest).toContain('    - cron: "17 5 * * 1"\n');
    expect((block(bankIdTest, "permissions") ?? []).filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"))).toEqual(["  contents: read # check out the code"]);
    // The zip's hash, as the main session took it by hand from BankID's CDN on 2026-12-23.
    expect(bankIdTest).toContain("          ZIP_SHA256: 62f3b661edce5095a692c083456dc20d72b1422e7b6682e55704fd61619ad4c2\n");
    expect(bankIdTest).toContain(`          ZIP_URL: ${BANKID_TEST.zipUrl}\n`);
    for (const action of ["actions/checkout", "pnpm/action-setup", "actions/setup-node"]) {
      expect(bankIdTest).toContain(`uses: ${ciUse(action)}\n`);
    }
    expect(bankIdTest).not.toMatch(/\bsecrets\b/i);
    // CI OK needs every CI job, and none of this workflow.
    const needs = /^ {4}needs: \[([^\]]*)\]$/m.exec(ciText.slice(ciText.indexOf("\n  ci-ok:\n")))?.[1]?.split(",").map((need) => need.trim());
    expect(needs).toEqual(["build", "browser", "workflows", "backup", "compose"]);
    expect(BANKID_TEST.requiredChecks).toEqual(["CI OK", "Names", "Owner OK", "Outside approval", "Review OK"]);
  });

  const TRIGGERS = (on: string): string => `The BankID test workflow runs on a schedule and on demand alone: schedule and workflow_dispatch. It runs on ${on}.`;
  const SCHEDULE = 'The BankID test workflow\'s schedule is one cron line a week, such as "17 5 * * 1": a minute, an hour, * *, and a day of the week.';
  const PERMISSIONS = "The BankID test workflow's permissions are contents: read, and nothing else: it checks out the code and writes nothing.";
  const JOB_PERMISSIONS = "No job of the BankID test workflow sets permissions: the workflow's contents: read holds for each.";
  const SECRETS = "The BankID test workflow uses no secret: it fetches BankID's public test certificate and holds its published passphrase.";
  const PIN = (use: string): string =>
    `The BankID test workflow uses "${use}". Each action is pinned to a full commit SHA with its version in a comment, as ci.yml pins the same action.`;
  const CREDENTIALS = "Each checkout of the BankID test workflow keeps no credentials: persist-credentials: false.";
  const SHELL = "No step of the BankID test workflow sets its shell, and it has no defaults: each run: step runs in bash, whose lines the guard reads.";
  const ANCHOR = "The workflow uses a YAML anchor or alias. They copy lines without the guard seeing them.";
  const BACKSLASH = "The workflow holds a backslash outside run:. YAML reads it as an escape in a quoted text.";
  const EXPRESSION = "A run: step of the BankID test workflow holds an expression. Pass the value in through env instead.";
  const FETCH =
    `The BankID test workflow fetches once, before the hash check: the zip, with curl --fail --proto =https --proto-redir =https --tlsv1.2 from ZIP_URL, ${BANKID_TEST.zipUrl}. ` +
    "No other line of its run: steps names a tool that fetches.";
  const HASH = "The BankID test workflow pins the zip's SHA-256 in ZIP_SHA256, 64 hexadecimal digits, and checks it with sha256sum --check --strict before it opens the zip.";
  const UNZIP =
    `The BankID test workflow takes ${BANKID_TEST.p12} alone out of the zip, into $RUNNER_TEMP, after the hash check. ` +
    "No other line of its run: steps names a tool that opens an archive.";
  const PASSPHRASE = `The BankID test workflow holds BankID's published test passphrase in TEST_PASSPHRASE, with a note above it that names its source, ${BANKID_TEST.passphraseSource}.`;
  const RUN = "The BankID test workflow's last step runs pnpm test:bankid-live with NORTFOX_BANKID_ENVIRONMENT test and NORTFOX_TEST_INSTALL 1.";
  /** The checkout pinned to another SHA than the workflows give it. */
  const OTHER_CHECKOUT = `actions/checkout@${otherSha(pinOf("actions/checkout").sha)} # ${pinOf("actions/checkout").version}`;
  const JOB = (found: string): string =>
    `The BankID test workflow has one job, bankid-test-environment, named so, which is none of the required checks: CI OK, Names, Owner OK, Outside approval and Review OK. It has ${found}.`;

  it.each([
    ["a push trigger", "  workflow_dispatch:\n", "  workflow_dispatch:\n  push:\n    branches: [main]\n", TRIGGERS("schedule, workflow_dispatch and push")],
    ["a pull_request trigger", "  workflow_dispatch:\n", "  workflow_dispatch:\n  pull_request:\n", TRIGGERS("schedule, workflow_dispatch and pull_request")],
    ["no demand", "  workflow_dispatch:\n", "", TRIGGERS("schedule")],
    ["no schedule", '  schedule:\n    - cron: "17 5 * * 1"\n', "", TRIGGERS("workflow_dispatch")],
    ["a schedule of every minute", '    - cron: "17 5 * * 1"\n', '    - cron: "* * * * *"\n', SCHEDULE],
    ["a schedule of every day", '    - cron: "17 5 * * 1"\n', '    - cron: "17 5 * * *"\n', SCHEDULE],
    ["two schedules", '    - cron: "17 5 * * 1"\n', '    - cron: "17 5 * * 1"\n    - cron: "17 5 * * 4"\n', SCHEDULE],
    ["a write scope", "  contents: read # check out the code\n", "  contents: write\n", PERMISSIONS],
    ["a second scope", "  contents: read # check out the code\n", "  contents: read # check out the code\n  id-token: write\n", PERMISSIONS],
    ["no permissions", "permissions:\n  contents: read # check out the code\n", "", PERMISSIONS],
    ["a job's own permissions", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    permissions:\n      contents: read\n", JOB_PERMISSIONS],
    ["a secret in an env", "          TEST_PASSPHRASE: qwerty123\n", "          TEST_PASSPHRASE: ${{ secrets.BANKID_PASSPHRASE }}\n", SECRETS],
    ["the secrets of the caller", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    secrets: inherit\n", SECRETS],
    ["a checkout at a tag", pinned("actions/checkout"), `actions/checkout@${pinOf("actions/checkout").version}`, PIN(`actions/checkout@${pinOf("actions/checkout").version}`)],
    [
      "a checkout pinned to another SHA than ci.yml's",
      pinned("actions/checkout"),
      OTHER_CHECKOUT,
      PIN(OTHER_CHECKOUT),
    ],
    ["a pin without its version", pinned("pnpm/action-setup"), pinned("pnpm/action-setup").replace(/ # .*$/, ""), PIN(pinned("pnpm/action-setup").replace(/ # .*$/, ""))],
    ["an action that ci.yml does not use", "      - name: Install\n", "      - uses: someone/fetch-bankid@0123456789012345678901234567890123456789 # v1.0.0\n      - name: Install\n", PIN("someone/fetch-bankid@0123456789012345678901234567890123456789 # v1.0.0")],
    ["a checkout that keeps its credentials", "          persist-credentials: false\n", "          persist-credentials: true\n", CREDENTIALS],
    ["an expression in a run: step", '"$ZIP_URL"\n', '"${{ env.ZIP_URL }}"\n', EXPRESSION],
    ["a fetch over http too", " --proto =https --proto-redir =https", " --proto-redir =https", FETCH],
    ["a redirect to http", " --proto-redir =https", "", FETCH],
    ["a fetch over an older TLS", " --tlsv1.2", "", FETCH],
    ["a fetch that takes an error page", "curl --fail ", "curl ", FETCH],
    ["another zip", "          ZIP_URL: https://cdn.bankid.com/tools/FPTestcert5_20240703.zip\n", "          ZIP_URL: https://cdn.example.com/FPTestcert5_20240703.zip\n", FETCH],
    ["no hash check", '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n', "", HASH],
    ["a hash of another form", "62f3b661edce5095a692c083456dc20d72b1422e7b6682e55704fd61619ad4c2", "62f3b661edce5095", HASH],
    [
      "the zip opened before its hash is checked",
      '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n          unzip -q "$zip" FPTestcert5_20240610.p12 -d "$RUNNER_TEMP"\n',
      '          unzip -q "$zip" FPTestcert5_20240610.p12 -d "$RUNNER_TEMP"\n          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n',
      UNZIP,
    ],
    ["every file of the zip", 'unzip -q "$zip" FPTestcert5_20240610.p12 -d "$RUNNER_TEMP"', 'unzip -q "$zip" -d "$RUNNER_TEMP"', UNZIP],
    ["the legacy file", 'unzip -q "$zip" FPTestcert5_20240610.p12 -d "$RUNNER_TEMP"', 'unzip -q "$zip" FPTestcert5_20240610-legacy.pfx.pfx -d "$RUNNER_TEMP"', UNZIP],
    ["the files in the workspace", 'unzip -q "$zip" FPTestcert5_20240610.p12 -d "$RUNNER_TEMP"', 'unzip -q "$zip" FPTestcert5_20240610.p12 -d .', UNZIP],
    ["the passphrase without its source", "          # (https://developers.bankid.com/test-portal/test-information). It\n", "          # It\n", PASSPHRASE],
    ["no test", "        run: pnpm test:bankid-live\n", "        run: pnpm test\n", RUN],
    ["the test against production", "          NORTFOX_BANKID_ENVIRONMENT: test\n", "          NORTFOX_BANKID_ENVIRONMENT: production\n", RUN],
    ["a job named as a required check", "    name: bankid-test-environment\n", "    name: CI OK\n", JOB("bankid-test-environment, named CI OK")],
    ["a second job", "jobs:\n", "jobs:\n  other:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo other\n", JOB("other and bankid-test-environment")],
    // Keys that YAML, and GitHub, read as the plain key, which a reader of one line at a time would miss.
    ["a quoted push trigger", "  workflow_dispatch:\n", '  workflow_dispatch:\n  "push":\n    branches: [main]\n', PLAIN_LINE],
    ["a trigger with a space before its colon", "  workflow_dispatch:\n", "  workflow_dispatch:\n  push :\n", PLAIN_LINE],
    ["a quoted pull_request trigger", "  workflow_dispatch:\n", "  workflow_dispatch:\n  'pull_request':\n", PLAIN_LINE],
    ["a job's own quoted permissions", "    timeout-minutes: 15\n", '    timeout-minutes: 15\n    "permissions":\n      contents: write\n', PLAIN_LINE],
    ["a job's own quoted write-all", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    'permissions': write-all\n", PLAIN_LINE],
    ["a quoted second job named as a required check", "jobs:\n", 'jobs:\n  "ci-ok":\n    name: CI OK\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo ok\n', PLAIN_LINE],
    ["a { } form", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    env: {ZIP_URL: http://example.com/x.zip}\n", BRACKETS],
    ["an anchor", '  TURBO_TELEMETRY_DISABLED: "1"\n', '  TURBO_TELEMETRY_DISABLED: &one "1"\n', ANCHOR],
    ["a backslash", "name: BankID test environment\n", 'name: "BankID\\x20test environment"\n', BACKSLASH],
    ["a line break that YAML reads", "# its own, once a week", "# its own,\u2028once a week", LINE_BREAK],
    // Every run: value is read, the one-line ones too.
    ["a one-line curl over http", "      - name: Install\n", '      - run: curl --output "$RUNNER_TEMP/x" http://example.com/x\n      - name: Install\n', FETCH],
    ["a quoted one-line curl", "      - name: Install\n", "      - run: 'curl --fail --output x http://example.com/x'\n      - name: Install\n", FETCH],
    [
      "a second curl after the hash check",
      '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n',
      '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n          curl --fail --location --output "$RUNNER_TEMP/more.zip" http://cdn.example.com/more.zip\n',
      FETCH,
    ],
    [
      "the zip fetched again over the checked file",
      '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n',
      '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n          curl --fail --silent --show-error --location --proto =https --proto-redir =https --tlsv1.2 --output "$zip" "$ZIP_URL"\n',
      FETCH,
    ],
    [
      "the fetch after the hash check",
      '          curl --fail --silent --show-error --location --proto =https --proto-redir =https --tlsv1.2 --output "$zip" "$ZIP_URL"\n          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n',
      '          echo "${ZIP_SHA256}  $zip" | sha256sum --check --strict\n          curl --fail --silent --show-error --location --proto =https --proto-redir =https --tlsv1.2 --output "$zip" "$ZIP_URL"\n',
      FETCH,
    ],
    ["a wget", '          unzip -q "$zip"', '          wget -q -O "$RUNNER_TEMP/more.zip" http://cdn.example.com/more.zip\n          unzip -q "$zip"', FETCH],
    ["a one-line wget", "      - name: Install\n", "      - run: wget -q http://example.com/x\n      - name: Install\n", FETCH],
    ["a fetch through bash's /dev/tcp", '          unzip -q "$zip"', '          exec 3<>/dev/tcp/example.com/80\n          unzip -q "$zip"', FETCH],
    ["a second ZIP_URL", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    env:\n      ZIP_URL: https://cdn.bankid.com/tools/FPTestcert5_20240703.zip\n", FETCH],
    ["a second ZIP_SHA256", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    env:\n      ZIP_SHA256: 62f3b661edce5095a692c083456dc20d72b1422e7b6682e55704fd61619ad4c2\n", HASH],
    [
      "a one-line unzip of every file",
      "      - name: Start, collect and cancel",
      '      - run: unzip -q "$RUNNER_TEMP/bankid-test-certificate.zip" -d "$RUNNER_TEMP"\n      - name: Start, collect and cancel',
      UNZIP,
    ],
    ["another tool that opens the zip", '          printf ', '          bsdtar -xf "$zip" -C "$RUNNER_TEMP"\n          printf ', UNZIP],
    ["a step that sets its shell", "        run: pnpm install --frozen-lockfile\n", "        run: pnpm install --frozen-lockfile\n        shell: python {0}\n", SHELL],
    ["a shell for every step", "    timeout-minutes: 15\n", "    timeout-minutes: 15\n    defaults:\n      run:\n        shell: python {0}\n", SHELL],
    // Every checkout keeps no credentials, not the first alone.
    [
      "a second checkout that keeps its credentials",
      "      - name: Install\n",
      `      - uses: ${pinned("actions/checkout")}\n        with:\n          persist-credentials: true\n      - name: Install\n`,
      CREDENTIALS,
    ],
    ["a second checkout with no with:", "      - name: Install\n", `      - uses: ${pinned("actions/checkout")}\n      - name: Install\n`, CREDENTIALS],
    [
      "a second checkout whose with: gives other inputs",
      "      - name: Install\n",
      `      - uses: ${pinned("actions/checkout")}\n        with:\n          fetch-depth: 1\n      - name: Install\n`,
      CREDENTIALS,
    ],
  ])("fails %s", (_case, from, to, problem) => {
    expect(bankIdTestProblems(withChange(from, to), ciText)).toContain(problem);
  });

  it("gives each action the pin that ci.yml and approvals.yml give it, as the pin check of the three workflows reads them", () => {
    const all = new Map([...WORKFLOWS, ["bankid-test.yml", bankIdTest]]);
    expect(actionPins(all).problems).toEqual([]);
    expect(actionPins(all).pins).toEqual(actionPins(WORKFLOWS).pins);
    // A pin of its own here is a second pin of the action across the workflows.
    const other = withChange(pinned("actions/checkout"), OTHER_CHECKOUT);
    expect(actionPins(new Map([...WORKFLOWS, ["bankid-test.yml", other]])).problems).toHaveLength(1);
  });

  it("fails a CI OK that needs the BankID test, which then would hold every PR to an outside service", () => {
    const needing = ciText.replace("needs: [build, browser, workflows, backup, compose]", "needs: [build, browser, workflows, backup, compose, bankid-test-environment]");
    expect(needing).not.toBe(ciText);
    expect(bankIdTestProblems(bankIdTest, needing)).toEqual(["No required check needs the BankID test: CI OK's needs must not name bankid-test-environment."]);
  });

  it("finds nothing more than each problem once, and reads a file with Windows line ends", () => {
    expect(bankIdTestProblems(bankIdTest.replaceAll("\n", "\r\n"), ciText)).toEqual([]);
    expect(new Set(bankIdTestProblems("name: Empty\n", ciText)).size).toBe(bankIdTestProblems("name: Empty\n", ciText).length);
  });
});
