// SPDX-License-Identifier: AGPL-3.0-only

import { FONT_FILES, pinProblems } from "./font-files.ts";
import { honouredFolderOf, judgeMarkers } from "./markers.ts";
import { pathHasName, pathReadings, scanField, scanFile, type Finding, type PathText } from "./scan.ts";
import type { Source } from "./sources.ts";
import type { ProtectedNames } from "./words.ts";

/**
 * One key per path as git stores it. Two paths may read the same as UTF-8,
 * but never the same as Latin-1, which every path above ASCII is also read as.
 */
const keyOf = (path: PathText): string => pathReadings(path).join("\0");

/**
 * Checks everything a source gathered. A source that holds every tracked
 * file also has the pinned list checked against it, so the list never goes
 * stale.
 *
 * Only a file in an honoured folder, a folder on the marker allowlist that
 * holds its marker, may hold the names that the list marks (scanFile). The
 * markers, the text fields and every other file are checked with every name.
 */
export function check(source: Source, { words, exempt }: ProtectedNames): Finding[] {
  const aliases = new Map(source.files.map((file) => [keyOf(file), file.alias]));
  const verdict = judgeMarkers(source.markers, source.allowlist, (marker) =>
    pathHasName(marker, words) ? (aliases.get(keyOf(marker)) ?? "a marker file") : marker.path,
  );
  const findings: Finding[] = [...verdict.findings];
  for (const file of source.files) {
    findings.push(
      ...scanFile(
        { ...file, honouredFolder: honouredFolderOf(file.path, verdict.honoured) },
        words,
        source.fontPins,
        exempt,
      ),
    );
  }
  if (source.wholeTree) {
    for (const { line, problem } of pinProblems(source.fontPins, source.files)) {
      findings.push({ place: `${FONT_FILES}:${String(line)}`, reason: problem });
    }
  }
  for (const { field, text, alsoReadAs = [] } of source.fields) {
    // Each place once, however many readings of the field find something there.
    const places = new Set<string>();
    for (const reading of [text, ...alsoReadAs]) {
      for (const finding of scanField(reading, words, field)) {
        if (!places.has(finding.place)) {
          places.add(finding.place);
          findings.push(finding);
        }
      }
    }
  }
  return findings;
}

const REASONS: Readonly<Record<Finding["reason"], string>> = {
  name: "holds a protected name",
  marker: "is a .protected-name-ok marker outside the marker allowlist",
  binary: "is a binary file of a type the names check cannot read yet",
  lfs: "uses Git LFS, whose files the names check cannot read",
  unreadable: "has contents the names check cannot get, such as a submodule",
  unpinned: `is a font file that ${FONT_FILES} does not pin by its path, size and SHA-256. The list is read from main, so a new font file needs a PR to the list first`,
  font: "is a font file the names check cannot read",
  gone: "pins a font file as present that is not in the repository",
  arrived: "marks a font file as awaited that is in the repository. Mark it present",
};

/**
 * The report. It names places only, never what was found there. Without
 * `showPlaces` it gives only how many places there are: for a PR from outside
 * the owner's account, a place would tell the author which line of their own
 * text matched, and so let anyone test guesses at the list.
 */
export function report(
  findings: readonly Finding[],
  checked: { files: number; fields: number },
  showPlaces = true,
): string[] {
  const counts = `${String(checked.files)} files and ${String(checked.fields)} texts`;
  if (findings.length === 0) {
    return [`names: checked ${counts}. Nothing found.`];
  }
  if (!showPlaces) {
    return [
      `names: checked ${counts}; ${String(findings.length)} to fix. For a PR from outside the owner's account the check does not say where. The owner finds the places with the list.`,
    ];
  }
  return [
    ...findings.map((finding) => `names: ${finding.place} ${REASONS[finding.reason]}.`),
    `names: checked ${counts}; ${String(findings.length)} to fix. The check never shows what it found. Reword the text at each place.`,
  ];
}
