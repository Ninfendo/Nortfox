// SPDX-License-Identifier: AGPL-3.0-only

// The kind of a device: one browser and one platform of the contract's
// lists, from the browser's own description of itself, the User-Agent header
// (issue 247, points 7 to 9; docs/api.md, Signing in). The text goes no
// further than here: /v1 gives a handler the two codes alone (factsOf,
// api/v1.ts), so no table, event, log or answer holds it.
//
// - It reads the text's first 512 characters and looks for fixed words, with
//   no regular expression, so no text can make it slow. The first row of
//   each table that matches gives the code. The order matters: Edge, Opera
//   and Samsung Internet name Chrome and Safari too, and Chrome names Safari.
// - An iPad often calls itself a Mac. CriOS/, FxiOS/, EdgiOS/ and OPT/ are
//   words that only an iPhone and an iPad send, so a Mac with one of them is
//   an iPad. Safari, and an app's own browser, send the same text on both:
//   there the platform is mac, and the name that a person reads fits both.
// - A client can send any text. So it can choose a pair of the lists, and put
//   nothing else anywhere. Nothing is decided from the pair: it only names
//   the device to its person.
//
// The web app has a check of its own that tells an iPad from a Mac, to
// choose a way to open the BankID app. It serves another purpose, and may
// answer another way for the same browser.

import type { DeviceBrowser, DevicePlatform } from "@nortfox/contract";

/** The kind of a device: its browser and its platform, each a code of the contract's lists. */
export interface DeviceKind {
  readonly browser: DeviceBrowser;
  readonly platform: DevicePlatform;
}

/** The kind of a device whose browser says nothing of itself that NortFox knows. */
export const UNKNOWN_DEVICE: DeviceKind = { browser: "unknown", platform: "unknown" };

/** How much of the text is read: more than the browsers of the list send, and little enough to cost nothing. */
const READ = 512;

/** The words of the browsers of an iPhone and an iPad that are not Safari. */
const IOS_BROWSERS = ["CriOS/", "FxiOS/", "EdgiOS/", "OPT/"] as const;

/** The words of a row: the text holds one of them. Of a list inside the list it holds every word. */
type Words = readonly (string | readonly string[])[];

const BROWSERS: readonly (readonly [DeviceBrowser, Words])[] = [
  ["edge", ["Edg/", "EdgA/", "EdgiOS/"]],
  ["opera", ["OPR/", "OPT/"]],
  ["samsung", ["SamsungBrowser/"]],
  ["firefox", ["Firefox/", "FxiOS/"]],
  ["chrome", ["Chrome/", "CriOS/"]],
  ["safari", [["Version/", "Safari/"]]],
];

const PLATFORMS: readonly (readonly [DevicePlatform, Words])[] = [
  ["iphone", ["iPhone"]],
  ["ipad", ["iPad"]],
  ["android-phone", [["Android", "Mobile"]]],
  ["android-tablet", ["Android"]],
  ["ipad", IOS_BROWSERS.map((word) => ["Macintosh", word])],
  ["windows", ["Windows"]],
  ["chromeos", ["CrOS"]],
  ["mac", ["Macintosh"]],
  ["linux", ["Linux"]],
];

/** The code of the first row whose words the text holds, or unknown. */
function firstOf<Code extends string>(rows: readonly (readonly [Code, Words])[], text: string): Code | "unknown" {
  const found = rows.find(([, words]) => words.some((word) => (typeof word === "string" ? text.includes(word) : word.every((each) => text.includes(each)))));
  return found === undefined ? "unknown" : found[0];
}

/** The kind of the device whose browser sent `userAgent`, or no User-Agent header at all. */
export function deviceKindOf(userAgent: string | null): DeviceKind {
  const text = (userAgent ?? "").slice(0, READ);
  return { browser: firstOf(BROWSERS, text), platform: firstOf(PLATFORMS, text) };
}
