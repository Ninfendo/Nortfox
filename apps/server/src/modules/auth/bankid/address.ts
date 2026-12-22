// SPDX-License-Identifier: AGPL-3.0-only

// The device address check of a BankID order for this device (slice 2f,
// issue section 2 item 7; plan F21; the owner's answer 1 of 2026-12-05).
// When BankID completes such an order, it tells the address it saw on the
// device that signed. The server compares it with the address the order
// started from, once, in memory, and keeps it nowhere:
//
// - only when the start address is public and of the same family as
//   BankID's: two IPv4 addresses whole, two IPv6 addresses by their first 64
//   bits, since a phone's IPv6 address changes within its /64;
// - a private start address, of the ranges below, is not compared, and
//   neither is one of the other family: the nonce and the browser then
//   decide alone, and the server reports the skip, with its reason and
//   without the addresses. Phones on IPv6 and installs that see private
//   addresses, such as an office network or a proxy that passes no address,
//   would otherwise fail every order for this device.
//
// Every other address counts as public, the documentation ranges too, so the
// tests can start orders from them. Each address is read in one written
// form: an IPv4-mapped address as IPv4, and IPv6 as eight groups of four
// lower-case hexadecimal digits, without a zone. The sealed start address is
// kept in that form too, so a socket's zone never reaches it.

import { BlockList, isIPv4, isIPv6 } from "node:net";

/** What the device address check found: the same address, another one, or no comparison and why. */
export type AddressCheck = { readonly outcome: "same" } | { readonly outcome: "differ" } | { readonly outcome: "skip"; readonly reason: "private" | "family" };

/** The private ranges of the owner's answer 1 (plan F21): a start address in one of them is not compared. */
const PRIVATE_RANGES: readonly { readonly network: string; readonly prefix: number; readonly family: "ipv4" | "ipv6" }[] = [
  { network: "0.0.0.0", prefix: 8, family: "ipv4" },
  { network: "10.0.0.0", prefix: 8, family: "ipv4" },
  { network: "100.64.0.0", prefix: 10, family: "ipv4" },
  { network: "127.0.0.0", prefix: 8, family: "ipv4" },
  { network: "169.254.0.0", prefix: 16, family: "ipv4" },
  { network: "172.16.0.0", prefix: 12, family: "ipv4" },
  { network: "192.168.0.0", prefix: 16, family: "ipv4" },
  { network: "::", prefix: 128, family: "ipv6" },
  { network: "::1", prefix: 128, family: "ipv6" },
  { network: "fc00::", prefix: 7, family: "ipv6" },
  { network: "fe80::", prefix: 10, family: "ipv6" },
];

const PRIVATE = new BlockList();
for (const { network, prefix, family } of PRIVATE_RANGES) {
  PRIVATE.addSubnet(network, prefix, family);
}

/** The first 80 bits of an IPv4-mapped IPv6 address, zero, and the next 16, ffff, as five and one groups of the full form. */
const IPV4_MAPPED = "0000:0000:0000:0000:0000:ffff:";

/** An IPv6 address without its zone. */
function withoutZone(address: string): string {
  const zone = address.indexOf("%");
  return zone === -1 ? address : address.slice(0, zone);
}

/** The eight groups of an IPv6 address, each of four lower-case hexadecimal digits: an IPv4 address at its end gives the last two. */
function fullGroups(address: string): string[] {
  const split = (part: string): string[] =>
    part === ""
      ? []
      : part.split(":").flatMap((group) => {
          if (!group.includes(".")) {
            return [group];
          }
          // isIPv6 took the address, so a group with a dot is an IPv4 address of four bytes.
          const [first, second, third, fourth] = group.split(".").map(Number) as [number, number, number, number];
          return [(first * 256 + second).toString(16), (third * 256 + fourth).toString(16)];
        });
  const [head = "", tail] = address.toLowerCase().split("::");
  const left = split(head);
  const right = tail === undefined ? [] : split(tail);
  const groups = tail === undefined ? left : [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];
  return groups.map((group) => group.padStart(4, "0"));
}

/**
 * An address in the one written form that the check compares and the start
 * address is sealed in: IPv4 as it is; an IPv4-mapped IPv6 address as IPv4;
 * any other IPv6 address as eight groups of four lower-case hexadecimal
 * digits, without its zone. A text that is no address is the server's fault.
 */
export function normalisedAddress(address: string): string {
  if (isIPv4(address)) {
    return address;
  }
  const bare = withoutZone(address);
  if (!isIPv6(address) || !isIPv6(bare)) {
    throw new Error("The BankID device address check was given a text that is no IP address.");
  }
  const full = fullGroups(bare).join(":");
  if (!full.startsWith(IPV4_MAPPED)) {
    return full;
  }
  const value = Number.parseInt(full.slice(IPV4_MAPPED.length).replace(":", ""), 16);
  return [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join(".");
}

/** Whether an address, in any written form, is in one of the private ranges. */
export function isPrivateAddress(address: string): boolean {
  const plain = normalisedAddress(address);
  return PRIVATE.check(plain, isIPv4(plain) ? "ipv4" : "ipv6");
}

/** The part of a normalised address that the check compares: an IPv4 address whole, an IPv6 address's first 64 bits. */
function comparedPart(address: string): string {
  return isIPv4(address) ? address : address.split(":").slice(0, 4).join(":");
}

/**
 * The device address check of an order for this device: the address it
 * started from against the one BankID saw on the device. A private start
 * address, or one of the other family, is not compared.
 */
export function checkDeviceAddress(startAddress: string, deviceAddress: string): AddressCheck {
  const start = normalisedAddress(startAddress);
  const device = normalisedAddress(deviceAddress);
  if (isPrivateAddress(start)) {
    return { outcome: "skip", reason: "private" };
  }
  if (isIPv4(start) !== isIPv4(device)) {
    return { outcome: "skip", reason: "family" };
  }
  return comparedPart(start) === comparedPart(device) ? { outcome: "same" } : { outcome: "differ" };
}
