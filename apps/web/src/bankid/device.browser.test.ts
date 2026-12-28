// SPDX-License-Identifier: AGPL-3.0-only

// Whether the page runs on a phone or a tablet, or on a computer (issue
// #153, section 9, "Which way comes first"): by the user agent, by the
// fingers that the screen of a "Mac" takes, which tells an iPad, and by what
// a Chromium browser says of itself. What follows from it, the first way,
// the text and the link's form, is this-device.browser.test.tsx's.

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { USER_AGENTS, runOn } from "../../test/device.ts";
import { isPhoneOrTablet } from "./device.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** The browser says of itself that it is a phone's, or that it is not, or nothing (navigator.userAgentData). */
function saysMobile(mobile: boolean | undefined): void {
  Object.defineProperty(navigator, "userAgentData", { configurable: true, value: mobile === undefined ? undefined : { mobile } });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, "userAgentData");
  });
}

describe("a phone or a tablet", () => {
  it.each([
    ["an iPhone", "iPhone", 5],
    ["an iPad whose browser names it", "iPad", 5],
    ["an iPad whose browser gives a Mac's user agent", "mac", 5],
    ["an Android phone", "android", 5],
    ["an Android tablet", "androidTablet", 10],
    ["an Android phone that says nothing of its screen", "android", 0],
  ] as const)("is %s", (_what, device, touches) => {
    runOn(device, touches);
    expect(isPhoneOrTablet()).toBe(true);
  });

  it("is one whose browser says so of itself, whatever its user agent", () => {
    runOn("linux", 5);
    saysMobile(true);
    expect(isPhoneOrTablet()).toBe(true);
  });
});

describe("a computer", () => {
  it.each([
    ["a Mac", "mac", 0],
    ["a Mac with one point of touch, as some browsers say of a trackpad", "mac", 1],
    ["a Windows computer", "windows", 0],
    ["a Windows computer whose screen takes fingers", "windows", 10],
    ["a Linux computer", "linux", 0],
  ] as const)("is %s", (_what, device, touches) => {
    runOn(device, touches);
    expect(isPhoneOrTablet()).toBe(false);
  });

  it.each([false, undefined])("is one whose browser says %s of being a phone's", (mobile) => {
    runOn("windows");
    saysMobile(mobile);
    expect(isPhoneOrTablet()).toBe(false);
  });
});

it("is read anew at each call, so that the page's file may load before a test says what it runs on", () => {
  runOn("windows");
  expect(isPhoneOrTablet()).toBe(false);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(USER_AGENTS.iPhone);
  expect(isPhoneOrTablet()).toBe(true);
});
