// SPDX-License-Identifier: AGPL-3.0-only

// The browser's description of itself, its user agent, as one browser and
// one platform of the contract's lists (issue 247, points 7 to 9). The forms
// are the ones that browsers send, with made-up versions. Nothing of the
// text comes out: whatever a client sends, the pair is from the lists.

import { DEVICE_BROWSERS, DEVICE_PLATFORMS, type DeviceBrowser, type DevicePlatform } from "@nortfox/contract";
import { describe, expect, it } from "vitest";
import { deviceKindOf } from "./device-kind.ts";

const APPLE = "AppleWebKit/601.2.3 (KHTML, like Gecko)";
const GOOGLE = "AppleWebKit/501.2 (KHTML, like Gecko)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_12)";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64)";
const CHROMEOS = "Mozilla/5.0 (X11; CrOS x86_64 11111.1.1)";
const PHONE = "Mozilla/5.0 (Linux; Android 11; K)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 11_1 like Mac OS X)";
const IPAD = "Mozilla/5.0 (iPad; CPU OS 11_1 like Mac OS X)";

/** Each form, the browser and the platform that it is, and what it is. */
const FORMS: readonly (readonly [what: string, browser: DeviceBrowser, platform: DevicePlatform, userAgent: string])[] = [
  ["Chrome on Windows", "chrome", "windows", `${WINDOWS} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2`],
  ["Edge on Windows, which names Chrome and Safari too", "edge", "windows", `${WINDOWS} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2 Edg/101.0.0.0`],
  ["Opera on Windows, which names Chrome and Safari too", "opera", "windows", `${WINDOWS} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2 OPR/87.0.0.0`],
  ["Firefox on Windows", "firefox", "windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:101.0) Gecko/20100101 Firefox/101.0"],
  ["Safari on a Mac", "safari", "mac", `${MAC} ${APPLE} Version/11.1 Safari/601.2.3`],
  ["Chrome on a Mac", "chrome", "mac", `${MAC} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2`],
  ["Edge on a Mac", "edge", "mac", `${MAC} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2 Edg/101.0.0.0`],
  ["Opera on a Mac", "opera", "mac", `${MAC} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2 OPR/87.0.0.0`],
  ["Firefox on a Mac", "firefox", "mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.11; rv:101.0) Gecko/20100101 Firefox/101.0"],
  ["Chrome on Linux", "chrome", "linux", `${LINUX} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2`],
  ["Firefox on Linux", "firefox", "linux", "Mozilla/5.0 (X11; Linux x86_64; rv:101.0) Gecko/20100101 Firefox/101.0"],
  ["Chrome on ChromeOS", "chrome", "chromeos", `${CHROMEOS} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2`],
  ["Safari on an iPhone", "safari", "iphone", `${IPHONE} ${APPLE} Version/11.1 Mobile/11A111 Safari/601.1`],
  ["Chrome on an iPhone", "chrome", "iphone", `${IPHONE} ${APPLE} CriOS/101.0.1111.11 Mobile/11A111 Safari/601.1`],
  ["Firefox on an iPhone", "firefox", "iphone", `${IPHONE} ${APPLE} FxiOS/101.0 Mobile/11A111 Safari/601.1`],
  ["Edge on an iPhone, which names Version and Safari too", "edge", "iphone", `${IPHONE} ${APPLE} Version/11.0 EdgiOS/101.0.1111.11 Mobile/11A111 Safari/601.1`],
  ["Opera on an iPhone, which names Version and Safari too", "opera", "iphone", `${IPHONE} ${APPLE} Version/11.1 Mobile/11A111 Safari/601.1 OPT/3.1.1`],
  ["an app's own browser on an iPhone, which names no browser", "unknown", "iphone", `${IPHONE} ${APPLE} Mobile/11A111`],
  ["Safari on an iPad that says so", "safari", "ipad", `${IPAD} ${APPLE} Version/11.1 Mobile/11A111 Safari/601.1`],
  ["Chrome on an iPad that says so", "chrome", "ipad", `${IPAD} ${APPLE} CriOS/101.0.1111.11 Mobile/11A111 Safari/601.1`],
  ["Chrome on an Android phone", "chrome", "android-phone", `${PHONE} ${GOOGLE} Chrome/101.0.0.0 Mobile Safari/501.2`],
  ["Edge on an Android phone", "edge", "android-phone", `${PHONE} ${GOOGLE} Chrome/101.0.0.0 Mobile Safari/501.2 EdgA/101.0.0.0`],
  ["Opera on an Android phone", "opera", "android-phone", `${PHONE} ${GOOGLE} Chrome/101.0.0.0 Mobile Safari/501.2 OPR/71.0.0.0`],
  ["Samsung Internet on an Android phone", "samsung", "android-phone", `${PHONE} ${GOOGLE} SamsungBrowser/21.0 Chrome/101.0.0.0 Mobile Safari/501.2`],
  ["Firefox on an Android phone", "firefox", "android-phone", "Mozilla/5.0 (Android 11; Mobile; rv:101.0) Gecko/101.0 Firefox/101.0"],
  ["Chrome on an Android tablet", "chrome", "android-tablet", `${PHONE} ${GOOGLE} Chrome/101.0.0.0 Safari/501.2`],
  ["Samsung Internet on an Android tablet", "samsung", "android-tablet", `${PHONE} ${GOOGLE} SamsungBrowser/21.0 Chrome/101.0.0.0 Safari/501.2`],
  ["a program that is no browser", "unknown", "unknown", "example-program/1.0"],
];

describe("deviceKindOf", () => {
  it.each(FORMS)("%s is %s on %s", (_what, browser, platform, userAgent) => {
    expect(deviceKindOf(userAgent)).toEqual({ browser, platform });
  });

  it("knows every browser and every platform of the contract's lists by a form of its own", () => {
    expect(new Set(FORMS.map(([, browser]) => browser))).toEqual(new Set(DEVICE_BROWSERS));
    expect(new Set(FORMS.map(([, , platform]) => platform))).toEqual(new Set(DEVICE_PLATFORMS));
  });

  it.each([
    ["Chrome", "chrome", `${MAC} ${APPLE} CriOS/101.0.1111.11 Mobile/11A111 Safari/601.1`],
    ["Firefox", "firefox", `${MAC} ${APPLE} FxiOS/101.0 Mobile/11A111 Safari/601.1`],
    ["Edge", "edge", `${MAC} ${APPLE} Version/11.0 EdgiOS/101.0.1111.11 Mobile/11A111 Safari/601.1`],
    ["Opera", "opera", `${MAC} ${APPLE} Version/11.1 Mobile/11A111 Safari/601.1 OPT/3.1.1`],
  ])("tells an iPad that calls itself a Mac in %s, by a word that only an iPhone and an iPad send", (_name, browser, userAgent) => {
    expect(deviceKindOf(userAgent)).toEqual({ browser, platform: "ipad" });
  });

  it("cannot tell an iPad that calls itself a Mac in Safari, or in an app's own browser, from a Mac", () => {
    expect(deviceKindOf(`${MAC} ${APPLE} Version/11.1 Safari/601.2.3`)).toEqual({ browser: "safari", platform: "mac" });
    expect(deviceKindOf(`${MAC} ${APPLE}`)).toEqual({ browser: "unknown", platform: "mac" });
  });

  it.each([
    ["no description", null],
    ["an empty one", ""],
    ["one of blanks", "   "],
    ["one of 100,000 characters", "x".repeat(100_000)],
    ["markup", '<script>alert("Windows")</script>'.replace("Windows", "x")],
    ["control characters", "\u0000\u0007\u001b[31m\r\n"],
    ["half a character", "\ud83d"],
    ["a mark that turns the text around", "\u202egnol"],
  ])("gives unknown on unknown for %s", (_what, userAgent) => {
    expect(deviceKindOf(userAgent)).toEqual({ browser: "unknown", platform: "unknown" });
  });

  it("gives a pair of the lists, and nothing of the text, for a form with anything put in it", () => {
    for (const strange of ['<img src=x onerror="x">', "\u0000", "\ud83d", "\u202e", "x".repeat(100_000)]) {
      for (const [, , , userAgent] of FORMS) {
        for (const sent of [`${strange}${userAgent}`, `${userAgent}${strange}`, `${userAgent.slice(0, 40)}${strange}${userAgent.slice(40)}`]) {
          const kind = deviceKindOf(sent);
          expect(Object.keys(kind)).toEqual(["browser", "platform"]);
          expect(DEVICE_BROWSERS).toContain(kind.browser);
          expect(DEVICE_PLATFORMS).toContain(kind.platform);
        }
      }
    }
  });

  it("reads the first 512 characters and no more", () => {
    const words = `Windows ${GOOGLE} Chrome/101.0.0.0`;
    expect(deviceKindOf(`${" ".repeat(512 - words.length)}${words}`)).toEqual({ browser: "chrome", platform: "windows" });
    expect(deviceKindOf(`${" ".repeat(512)}${words}`)).toEqual({ browser: "unknown", platform: "unknown" });
  });

  it("compares the words case and all, as browsers write them", () => {
    expect(deviceKindOf("mozilla/5.0 (windows nt 10.0) chrome/101.0.0.0")).toEqual({ browser: "unknown", platform: "unknown" });
  });
});
