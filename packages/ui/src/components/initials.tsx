// SPDX-License-Identifier: AGPL-3.0-only
// The look adapted from shadcn/ui's Base UI avatar (MIT), apps/v4/registry/bases/base/ui/avatar.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { cn } from "../cn.ts";

/**
 * The initials of a name: the first letter of its first word and of its
 * last, in capitals, such as "EK" for "Elin Sten Kilvant". One word gives
 * one letter. A letter made of more than one code point, such as one with a
 * combining ring, stays whole.
 */
export function initialsOf(name: string): string {
  const words = name.normalize("NFC").trim().split(/\s+/u).filter((word) => word !== "");
  return words
    .filter((_word, index) => index === 0 || index === words.length - 1)
    .map((word) => firstLetter(word))
    .join("")
    .toLocaleUpperCase("sv");
}

/**
 * The first letter of a word, as a reader sees it: one grapheme, whatever
 * its code points. Every browser of the build's target has Intl.Segmenter:
 * Chrome and Edge 111, Safari 16.4 and Firefox 128 and later
 * (deploy/README.md, The browsers). The module still makes none as it
 * loads, so the page loads in a browser older than the target too, such as
 * Firefox 114 to 124, which Vite's default target took before #169. There
 * the letter is the first code point with the combining marks after it,
 * which is the grapheme of every letter that a name in Swedish or English
 * holds.
 */
function firstLetter(word: string): string {
  if (!("Segmenter" in Intl)) {
    return word.replace(/^(\P{M}\p{M}*).*$/su, "$1");
  }
  return Array.from(new Intl.Segmenter("sv", { granularity: "grapheme" }).segment(word), ({ segment }) => segment)
    .slice(0, 1)
    .join("");
}

/**
 * A person's or a company's initials in a circle, beside its name. The name
 * is on the screen already, so a screen reader skips the initials.
 */
export function Initials({ name, size = "default", className }: { readonly name: string; readonly size?: "default" | "sm" | "lg" | undefined; readonly className?: string | undefined }) {
  return (
    <span
      data-slot="avatar"
      data-size={size}
      aria-hidden
      className={cn(
        "cn-avatar group/avatar relative flex shrink-0 select-none after:absolute after:inset-0 after:border after:border-border after:mix-blend-darken dark:after:mix-blend-lighten",
        className,
      )}
    >
      <span data-slot="avatar-fallback" className="cn-avatar-fallback flex size-full items-center justify-center text-sm group-data-[size=sm]/avatar:text-xs">
        {initialsOf(name)}
      </span>
    </span>
  );
}
