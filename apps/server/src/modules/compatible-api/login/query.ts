// SPDX-License-Identifier: AGPL-3.0-only

// The query of the authorization step (plan 2.13, D22), read as a form is
// (RFC 6749, 3.1 and appendix B), but every occurrence of a name is kept, an
// empty one too, and a value that is no text is told apart from every text.
// URLSearchParams tells neither: it reads a byte that is not UTF-8 as U+FFFD,
// so a program would get another state back than the one it sent, and the
// step could compare a value that nobody sent. The token step and the revoke
// endpoint read their form's bytes the same way (form.ts).

/** A value as it was sent: its text, or null when its bytes are not UTF-8 or hold U+0000, which PostgreSQL's text cannot hold. */
export type SentValue = string | null;

/** A query's parameters: each name, in its exact letters, with its values in the order they came. */
export type SentParameters = ReadonlyMap<string, readonly SentValue[]>;

/** Reads UTF-8, refuses any other bytes, and keeps a byte order mark as the character it is. */
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** One byte, written as % and two hexadecimal digits. A % before anything else is itself. */
const ESCAPE = /%([0-9A-Fa-f]{2})/g;

/** The text of a name or a value, whose every character is one byte: the URL's parser leaves only ASCII in a query, and a form's bytes come as latin1. */
function decoded(part: string): SentValue {
  const bytes = part.replaceAll("+", " ").replace(ESCAPE, (_escape, digits: string) => String.fromCharCode(Number.parseInt(digits, 16)));
  try {
    const text = UTF8.decode(Buffer.from(bytes, "latin1"));
    return text.includes("\u0000") ? null : text;
  } catch {
    return null;
  }
}

/** Each name and its value, in the order they came, of a query or a form whose every character is one byte. */
export function sentPairs(encoded: string): (readonly [name: SentValue, value: SentValue])[] {
  return encoded
    .split("&")
    .filter((part) => part !== "")
    .map((part) => {
      const [name = "", ...value] = part.split("=");
      return [decoded(name), decoded(value.join("="))];
    });
}

/** The parameters of a URL's query. A name that is no text is left out: no parameter has it. */
export function sentParameters(url: URL): SentParameters {
  const sent = new Map<string, SentValue[]>();
  for (const [name, value] of sentPairs(url.search.slice(1))) {
    if (name === null) {
      continue;
    }
    const values = sent.get(name);
    if (values === undefined) {
      sent.set(name, [value]);
    } else {
      values.push(value);
    }
  }
  return sent;
}
