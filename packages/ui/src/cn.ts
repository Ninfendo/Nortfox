// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's lib/utils.ts (MIT), packages/ui/vendor/shadcn/SOURCE.md.

import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * The class names of a component: clsx joins them and drops what is not
 * one, and tailwind-merge lets the last of two Tailwind classes that clash
 * win (D26). The style hooks, such as cn-button, are no Tailwind classes, so
 * all of them stay.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * A Base UI part's props, with className as plain text, which cn() takes.
 * Base UI also takes a function of the part's state, which NortFox's
 * components do not pass on.
 */
export type WithClassName<P> = Omit<P, "className"> & { readonly className?: string | undefined };
