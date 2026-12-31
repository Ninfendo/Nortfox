// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The codes of a device's browser and platform (issue 247, points 7 to 9).
 * The server turns the browser's own description of itself into one of
 * each, and keeps nothing else of it. They name a device to its person, and
 * nothing is decided from them: a browser can lie about what it is.
 * access.known_devices takes the same two lists and no other value.
 */

/** The browsers that NortFox names, and unknown for any other. */
export const DEVICE_BROWSERS = ["edge", "opera", "samsung", "firefox", "chrome", "safari", "unknown"] as const;

export type DeviceBrowser = (typeof DEVICE_BROWSERS)[number];

/** The kinds of computer, phone and tablet that NortFox names, and unknown for any other. mac with safari or unknown can also be an iPad, which often calls itself a Mac. */
export const DEVICE_PLATFORMS = ["iphone", "ipad", "android-phone", "android-tablet", "windows", "chromeos", "mac", "linux", "unknown"] as const;

export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];
