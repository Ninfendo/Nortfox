// SPDX-License-Identifier: AGPL-3.0-only

// The device address check of an order for this device (slice 2f, plan F21;
// the owner's answer 1 of 2026-12-05). BankID tells the address it saw on
// the device that signed. The server compares it with the order's start
// address only when the start address is public and of the same family:
// IPv4 whole, IPv6 by its first 64 bits. A private start address, or one of
// the other family, is not compared, and the check says why. Each address
// is read in one written form: an IPv4-mapped address as IPv4, and IPv6 in
// its full lower-case form, without a zone. The ranges below are this
// test's own copy of the plan's list, so a range that the module drops
// fails here. Every address is made up, of the documentation ranges and the
// private ones.

import { describe, expect, it } from "vitest";
import { checkDeviceAddress, isPrivateAddress, normalisedAddress } from "./address.ts";

/** Each private range of the plan's list, by its first and its last address, and an address just outside it on each side, where there is one. */
const PRIVATE_RANGES: readonly { readonly range: string; readonly first: string; readonly last: string; readonly outside: readonly string[] }[] = [
  { range: "0.0.0.0/8", first: "0.0.0.0", last: "0.255.255.255", outside: ["1.0.0.0"] },
  { range: "10.0.0.0/8", first: "10.0.0.0", last: "10.255.255.255", outside: ["9.255.255.255", "11.0.0.0"] },
  { range: "100.64.0.0/10", first: "100.64.0.0", last: "100.127.255.255", outside: ["100.63.255.255", "100.128.0.0"] },
  { range: "127.0.0.0/8", first: "127.0.0.0", last: "127.255.255.255", outside: ["126.255.255.255", "128.0.0.0"] },
  { range: "169.254.0.0/16", first: "169.254.0.0", last: "169.254.255.255", outside: ["169.253.255.255", "169.255.0.0"] },
  { range: "172.16.0.0/12", first: "172.16.0.0", last: "172.31.255.255", outside: ["172.15.255.255", "172.32.0.0"] },
  { range: "192.168.0.0/16", first: "192.168.0.0", last: "192.168.255.255", outside: ["192.167.255.255", "192.169.0.0"] },
  { range: "::/128", first: "::", last: "::", outside: [] },
  { range: "::1/128", first: "::1", last: "::1", outside: ["::2"] },
  { range: "fc00::/7", first: "fc00::", last: "fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", outside: ["fbff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "fe00::"] },
  { range: "fe80::/10", first: "fe80::", last: "febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff", outside: ["fe7f:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "fec0::"] },
];

/** The documentation ranges (RFC 5737, RFC 3849), which count as public, so the tests can start orders from them. */
const DOCUMENTATION = ["192.0.2.0", "192.0.2.255", "198.51.100.0", "198.51.100.255", "203.0.113.0", "203.0.113.255", "2001:db8::", "2001:db8:ffff:ffff:ffff:ffff:ffff:ffff"];

describe("an address as the device address check reads it", () => {
  it("normalises an IPv4-mapped address to IPv4, and IPv6 to its full lower-case form without a zone", () => {
    expect(normalisedAddress("203.0.113.7")).toBe("203.0.113.7");
    expect(normalisedAddress("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalisedAddress("::FFFF:203.0.113.7")).toBe("203.0.113.7");
    expect(normalisedAddress("0:0:0:0:0:ffff:cb00:7107")).toBe("203.0.113.7");
    expect(normalisedAddress("0000:0000:0000:0000:0000:FFFF:CB00:7107")).toBe("203.0.113.7");
    expect(normalisedAddress("2001:db8::1")).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(normalisedAddress("2001:DB8:0:0:0:0:0:1")).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(normalisedAddress("2001:0db8:0000:0000:0000:0000:0000:0001")).toBe("2001:0db8:0000:0000:0000:0000:0000:0001");
    expect(normalisedAddress("::")).toBe("0000:0000:0000:0000:0000:0000:0000:0000");
    expect(normalisedAddress("::1")).toBe("0000:0000:0000:0000:0000:0000:0000:0001");
    expect(normalisedAddress("2001:db8::")).toBe("2001:0db8:0000:0000:0000:0000:0000:0000");
    // An IPv4 address inside an IPv6 address that is not IPv4-mapped stays IPv6, as two groups.
    expect(normalisedAddress("64:ff9b::192.0.2.1")).toBe("0064:ff9b:0000:0000:0000:0000:c000:0201");
    // A socket's link-local address may carry its zone, which the address check and the sealed start address leave out.
    expect(normalisedAddress("fe80::1%eth0")).toBe("fe80:0000:0000:0000:0000:0000:0000:0001");
    expect(normalisedAddress("fe80::1%25")).toBe("fe80:0000:0000:0000:0000:0000:0000:0001");
    // The longest form fits the sealed start address, which holds at most 45 characters.
    expect(normalisedAddress("fe80::abcd:abcd:abcd:abcd%a-zone-name-that-is-rather-long").length).toBeLessThanOrEqual(45);
  });

  it("refuses a text that is no address", () => {
    for (const text of ["", "localhost", "203.0.113", "203.0.113.256", "203.000.113.7", "2001:db8::1::2", "2001:db8:g::1", " 203.0.113.7"]) {
      expect(() => normalisedAddress(text), text).toThrow("is no IP address");
    }
  });

  it.each(PRIVATE_RANGES)("counts $range as private, at its first and its last address, and IPv4-mapped too", ({ first, last }) => {
    expect(isPrivateAddress(first)).toBe(true);
    expect(isPrivateAddress(last)).toBe(true);
    if (!first.includes(":")) {
      expect(isPrivateAddress(`::ffff:${first}`)).toBe(true);
      expect(isPrivateAddress(`::ffff:${last}`)).toBe(true);
    }
  });

  it("counts the documentation ranges, and an address just outside each private range, as public", () => {
    for (const address of [...DOCUMENTATION, ...PRIVATE_RANGES.flatMap((range) => range.outside)]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
    expect(isPrivateAddress("::ffff:203.0.113.7")).toBe(false);
  });

  it("compares two IPv4 addresses whole, and two IPv6 addresses by their first 64 bits", () => {
    expect(checkDeviceAddress("203.0.113.7", "203.0.113.7")).toEqual({ outcome: "same" });
    expect(checkDeviceAddress("203.0.113.7", "::ffff:203.0.113.7")).toEqual({ outcome: "same" });
    expect(checkDeviceAddress("::ffff:203.0.113.7", "203.0.113.7")).toEqual({ outcome: "same" });
    expect(checkDeviceAddress("203.0.113.7", "198.51.100.9")).toEqual({ outcome: "differ" });
    expect(checkDeviceAddress("203.0.113.7", "203.0.113.8")).toEqual({ outcome: "differ" });
    // BankID may see a private address on the device: compared with a public start address of its family, it differs.
    expect(checkDeviceAddress("203.0.113.7", "10.0.0.5")).toEqual({ outcome: "differ" });
    expect(checkDeviceAddress("2001:db8:0:1::5", "2001:db8:0:1::9")).toEqual({ outcome: "same" });
    expect(checkDeviceAddress("2001:db8:0:1::5", "2001:0db8:0000:0001:ffff:ffff:ffff:ffff")).toEqual({ outcome: "same" });
    expect(checkDeviceAddress("2001:db8::1", "2001:0db8:0000:0000:0000:0000:0000:0001")).toEqual({ outcome: "same" });
    expect(checkDeviceAddress("2001:db8:0:1::5", "2001:db8:0:2::9")).toEqual({ outcome: "differ" });
    expect(checkDeviceAddress("2001:db8:0:1::5", "2001:db9:0:1::5")).toEqual({ outcome: "differ" });
  });

  it("skips a private start address, whatever BankID saw, and a start address of the other family, and says why", () => {
    expect(checkDeviceAddress("10.0.0.5", "198.51.100.9")).toEqual({ outcome: "skip", reason: "private" });
    expect(checkDeviceAddress("172.18.0.4", "198.51.100.9")).toEqual({ outcome: "skip", reason: "private" });
    expect(checkDeviceAddress("::ffff:192.168.1.20", "2001:db8::9")).toEqual({ outcome: "skip", reason: "private" });
    expect(checkDeviceAddress("fd00::5", "2001:db8::9")).toEqual({ outcome: "skip", reason: "private" });
    expect(checkDeviceAddress("fe80::1%eth0", "fe80::1")).toEqual({ outcome: "skip", reason: "private" });
    expect(checkDeviceAddress("2001:db8:0:1::5", "198.51.100.9")).toEqual({ outcome: "skip", reason: "family" });
    expect(checkDeviceAddress("203.0.113.7", "2001:db8::9")).toEqual({ outcome: "skip", reason: "family" });
    // An IPv4-mapped device address is IPv4: of the family of an IPv4 start address.
    expect(checkDeviceAddress("2001:db8:0:1::5", "::ffff:198.51.100.9")).toEqual({ outcome: "skip", reason: "family" });
  });
});
