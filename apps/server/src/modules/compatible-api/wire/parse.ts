// SPDX-License-Identifier: AGPL-3.0-only

// The JSON reader of NortFox's own (#150; issue #14, The body 1; plan 2.10;
// decision 5), as the owner chose on 2026-12-05. A plain JSON parser turns
// every number into a float, which would change an amount or a rate. So
// this reader keeps each number as its own text, a JsonNumber, for a
// field's reader to read exactly (wire/decimal.ts), in one pass over the
// text. It gives what JSON.parse gives in every other way, and refuses what
// JSON.parse refuses, with a SyntaxError:
//
// - objects, arrays, strings, booleans and null, as JSON.parse makes them;
// - a key is an own data property of its object, defined as JSON.parse
//   defines it, so a key __proto__, constructor or toString is a plain key
//   and no prototype is touched; a key given twice keeps its last value, in
//   the place of the first;
// - JSON's four whitespace characters, and no other;
// - a string with each of JSON's escapes, \u in either case, and a lone
//   surrogate as one code unit, escaped or as it stands; a control
//   character inside a string is refused;
// - a number by JSON's grammar alone: no +, no leading zero, no bare point,
//   no NaN and no Infinity, kept as its exact slice of the text.
//
// It reads without recursion, as JSON.parse does: the arrays and objects
// that it is inside are kept on a list of its own, not on the stack, so it
// reads a value nested as deep as a body of 1 MiB can hold, half a million
// levels, and adds no limit of its own. The body's limit bounds the text
// (wire/read.ts). The reviver of JSON.parse that kept each number's text
// before #150 cost fifty plain parses or more for 1 MiB of numbers; this
// reader costs about four (wire/parse.test.ts). It makes each array when
// the array closes, at its own size, as JSON.parse does, so its arrays
// hold the memory that JSON.parse's hold; its objects hold somewhat more,
// as any object that JavaScript makes does (wire/parse.test.ts).
//
// It reads each key from its own text. Node's JSON.parse may not (Node
// 24.19, V8 13.6): once it has made an object whose key holds a backslash,
// it may give a later object the earlier key in that place, where the later
// key is written with an escape and is as long once read
// (wire/parse.test.ts).
//
// It has a second mode, parseJsonFloats, which gives each number as the
// float that JSON.parse makes of it, and is the same in every other way.
// /v1 and /mcp read a body whose text holds a backslash with it, for its
// keys (#164; parseJsonBytes in api/v1.ts; wire/parse.floats.test.ts).

/** A JSON number of a body, as its own text. */
export class JsonNumber {
  readonly text: string;

  constructor(text: string) {
    this.text = text;
  }
}

// The code units that the reader looks for.
const TAB = 0x09;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const QUOTE = 0x22;
const PLUS = 0x2b;
const COMMA = 0x2c;
const MINUS = 0x2d;
const POINT = 0x2e;
const ZERO = 0x30;
const ONE = 0x31;
const NINE = 0x39;
const COLON = 0x3a;
const UPPER_E = 0x45;
const OPEN_ARRAY = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_ARRAY = 0x5d;
const LOWER_A = 0x61;
const LOWER_E = 0x65;
const LOWER_F = 0x66;
const LOWER_N = 0x6e;
const LOWER_T = 0x74;
const LOWER_U = 0x75;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;

/** What each short escape stands for, by the code unit after its backslash. */
const SHORT_ESCAPES: readonly (string | undefined)[] = (() => {
  const escapes: (string | undefined)[] = [];
  for (const [unit, meaning] of Object.entries({ '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" })) {
    escapes[unit.charCodeAt(0)] = meaning;
  }
  return escapes;
})();

/** Whether `unit` is a decimal digit; NaN, past the end of the text, is not. */
function isDigit(unit: number): boolean {
  return unit >= ZERO && unit <= NINE;
}

/** A hex digit's value, or -1 for a unit that is none. */
function hexValue(unit: number): number {
  if (isDigit(unit)) {
    return unit - ZERO;
  }
  // A letter in either case, as lower case.
  const lower = unit | 0x20;
  return lower >= LOWER_A && lower <= LOWER_F ? lower - LOWER_A + 10 : -1;
}

/**
 * Sets `key` on `fields` as JSON.parse does, as an own data property that
 * can be written, listed and deleted. A key that Object.prototype holds,
 * such as __proto__, is defined, so it never reaches the prototype's setter;
 * any other is set plainly, which is the same for a key that no prototype
 * holds, and faster.
 */
function put(fields: Record<string, unknown>, key: string, value: unknown): void {
  if (Object.hasOwn(Object.prototype, key)) {
    Object.defineProperty(fields, key, { value, writable: true, enumerable: true, configurable: true });
  } else {
    fields[key] = value;
  }
}

/**
 * An array or an object that the reader is inside: for an array, where its
 * items start on the reader's list of items; for an object, its fields and
 * the key whose value comes next.
 */
type Open = { readonly start: number; readonly fields: undefined; key: string } | { readonly start: -1; readonly fields: Record<string, unknown>; key: string };

/** One read of one text. */
class Reader {
  private readonly text: string;
  /** Whether each number is the float that JSON.parse makes of it, rather than its own text. */
  private readonly floats: boolean;
  /** Where the reader is in the text. */
  private at = 0;

  constructor(text: string, floats: boolean) {
    this.text = text;
    this.floats = floats;
  }

  /** The text's one value; it throws a SyntaxError for text that is not JSON. */
  read(): unknown {
    const { text } = this;
    // The arrays and objects that the reader is inside, the innermost in `open`.
    const around: Open[] = [];
    let open: Open | undefined;
    // The items read so far of the arrays that the reader is inside, the
    // first `used` of `items`, each array's after those of the arrays
    // around it. An array is made when it closes, as a slice of this list,
    // so it has its own size, as JSON.parse makes it. An array that grew by
    // push would keep the room it grew into, 17 slots for its first item,
    // and a body of many small arrays would hold about three times the
    // memory of JSON.parse's value (wire/parse.test.ts). The list never
    // shrinks: a closed array's items are written over, so the list does
    // not give its room back and take it again for each array. What it
    // still holds past `used` is in the value too, and goes with the read.
    const items: unknown[] = [];
    let used = 0;
    for (;;) {
      // A value starts here: an array or an object opens, or a scalar is read whole.
      let value: unknown;
      const first = this.next();
      if (first === OPEN_ARRAY || first === OPEN_OBJECT) {
        this.at += 1;
        const empty = this.next() === (first === OPEN_ARRAY ? CLOSE_ARRAY : CLOSE_OBJECT);
        if (empty) {
          this.at += 1;
          value = first === OPEN_ARRAY ? [] : {};
        } else {
          if (open !== undefined) {
            around.push(open);
          }
          open = first === OPEN_ARRAY ? { start: used, fields: undefined, key: "" } : { start: -1, fields: {}, key: this.key() };
          continue;
        }
      } else {
        value = this.scalar(first);
      }
      // The value ends here. It goes into the array or object around it,
      // which ends at its ] or }, or takes the next value after a comma.
      for (;;) {
        if (open === undefined) {
          this.next();
          if (this.at < text.length) {
            throw this.fail();
          }
          return value;
        }
        const after = this.next();
        if (open.fields === undefined) {
          items[used] = value;
          used += 1;
          if (after === COMMA) {
            this.at += 1;
            break;
          }
          if (after !== CLOSE_ARRAY) {
            throw this.fail();
          }
          value = items.slice(open.start, used);
          used = open.start;
        } else {
          put(open.fields, open.key, value);
          if (after === COMMA) {
            this.at += 1;
            open.key = this.key();
            break;
          }
          if (after !== CLOSE_OBJECT) {
            throw this.fail();
          }
          value = open.fields;
        }
        this.at += 1;
        open = around.pop();
      }
    }
  }

  /** The code unit after any whitespace, which the reader moves past; NaN at the end of the text. */
  private next(): number {
    const { text } = this;
    let { at } = this;
    let unit = text.charCodeAt(at);
    while (unit === SPACE || unit === LINE_FEED || unit === CARRIAGE_RETURN || unit === TAB) {
      at += 1;
      unit = text.charCodeAt(at);
    }
    this.at = at;
    return unit;
  }

  /** The error for text that is not JSON where the reader is. */
  private fail(at = this.at): SyntaxError {
    return new SyntaxError(`The text is not JSON at position ${String(at)}.`);
  }

  /** A string, true, false, null or a number, which starts with `first`. */
  private scalar(first: number): unknown {
    switch (first) {
      case QUOTE:
        return this.string();
      case LOWER_T:
        return this.word("true", true);
      case LOWER_F:
        return this.word("false", false);
      case LOWER_N:
        return this.word("null", null);
      default:
        return this.number();
    }
  }

  /** `value`, for the word that stands here. */
  private word(word: string, value: unknown): unknown {
    if (!this.text.startsWith(word, this.at)) {
      throw this.fail();
    }
    this.at += word.length;
    return value;
  }

  /** An object's key and the colon after it. */
  private key(): string {
    if (this.next() !== QUOTE) {
      throw this.fail();
    }
    const key = this.string();
    if (this.next() !== COLON) {
      throw this.fail();
    }
    this.at += 1;
    return key;
  }

  /** The string whose opening quote is here. Most have no escape, and are a slice of the text. */
  private string(): string {
    const { text } = this;
    const start = this.at + 1;
    for (let at = start; ; at += 1) {
      const unit = text.charCodeAt(at);
      if (unit === QUOTE) {
        this.at = at + 1;
        return text.slice(start, at);
      }
      if (unit === BACKSLASH) {
        return this.escaped(text.slice(start, at), at);
      }
      // A control character, or NaN at the end of the text.
      if (!(unit >= SPACE)) {
        throw this.fail(at);
      }
    }
  }

  /** The rest of a string from its first escape, at `at`, after the units `before`. */
  private escaped(before: string, at: number): string {
    const { text } = this;
    let read = before;
    let from = at;
    for (;;) {
      const unit = text.charCodeAt(at);
      if (unit === QUOTE) {
        this.at = at + 1;
        return read + text.slice(from, at);
      }
      if (unit === BACKSLASH) {
        read += text.slice(from, at);
        const kind = text.charCodeAt(at + 1);
        if (kind === LOWER_U) {
          // Four hex digits; a unit that is none makes the code negative.
          const code = (hexValue(text.charCodeAt(at + 2)) << 12) | (hexValue(text.charCodeAt(at + 3)) << 8) | (hexValue(text.charCodeAt(at + 4)) << 4) | hexValue(text.charCodeAt(at + 5));
          if (code < 0) {
            throw this.fail(at);
          }
          read += String.fromCharCode(code);
          at += 6;
        } else {
          const meaning = SHORT_ESCAPES[kind];
          if (meaning === undefined) {
            throw this.fail(at);
          }
          read += meaning;
          at += 2;
        }
        from = at;
        continue;
      }
      if (!(unit >= SPACE)) {
        throw this.fail(at);
      }
      at += 1;
    }
  }

  /** The number that starts here, by JSON's grammar: its own text, or the float that JSON.parse makes of it. */
  private number(): JsonNumber | number {
    const { text } = this;
    const start = this.at;
    let at = start;
    const negative = text.charCodeAt(at) === MINUS;
    if (negative) {
      at += 1;
    }
    // An integer part: 0 alone, or digits that start with 1 to 9.
    const lead = text.charCodeAt(at);
    if (lead === ZERO) {
      at += 1;
    } else if (lead >= ONE && lead <= NINE) {
      at = this.digits(at + 1);
    } else {
      throw this.fail(at);
    }
    const integer = at;
    if (text.charCodeAt(at) === POINT) {
      at = this.someDigits(at + 1);
    }
    const exponent = text.charCodeAt(at);
    if (exponent === LOWER_E || exponent === UPPER_E) {
      at += 1;
      const sign = text.charCodeAt(at);
      if (sign === PLUS || sign === MINUS) {
        at += 1;
      }
      at = this.someDigits(at);
    }
    this.at = at;
    if (!this.floats) {
      return new JsonNumber(text.slice(start, at));
    }
    // An integer of at most 15 digits is below 2^53, so its float is exact,
    // and is made digit by digit, with no slice; -0 is -0, as JSON.parse
    // makes it. Any other number is made as Number makes it, which is how
    // JSON.parse makes it too.
    const from = negative ? start + 1 : start;
    if (at === integer && at - from <= 15) {
      let value = 0;
      for (let digit = from; digit < at; digit += 1) {
        value = value * 10 + (text.charCodeAt(digit) - ZERO);
      }
      return negative ? -value : value;
    }
    return Number(text.slice(start, at));
  }

  /** Where the digits from `at` end. */
  private digits(from: number): number {
    let at = from;
    while (isDigit(this.text.charCodeAt(at))) {
      at += 1;
    }
    return at;
  }

  /** Where the digits from `at` end, of which there must be one at least. */
  private someDigits(from: number): number {
    if (!isDigit(this.text.charCodeAt(from))) {
      throw this.fail(from);
    }
    return this.digits(from + 1);
  }
}

/** `text` as JSON, as JSON.parse reads it but with each number as its own text; it throws a SyntaxError where JSON.parse would. */
export function parseJson(text: string): unknown {
  return new Reader(text, false).read();
}

/** `text` as JSON, as JSON.parse reads it, each number the float that JSON.parse makes of it, but each key from its own text; it throws a SyntaxError where JSON.parse would. */
export function parseJsonFloats(text: string): unknown {
  return new Reader(text, true).read();
}
