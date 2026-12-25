// SPDX-License-Identifier: AGPL-3.0-only

// The first and the last name of a made-up person of the suite (issue #243).
// The specs name each person by the whole name, as the pages show it, and
// the operations that make a person take the two.

/** The first and the last name of a made-up person's whole name of exactly two words; any other name says nothing of where the last name starts. */
export function namesOf(name: string): { readonly firstName: string; readonly lastName: string } {
  const [firstName, lastName, ...rest] = name.split(" ");
  if (firstName === undefined || firstName === "" || lastName === undefined || lastName === "" || rest.length > 0) {
    throw new Error(`The suite gives its made-up people a first and a last name of one word each, not "${name}".`);
  }
  return { firstName, lastName };
}
