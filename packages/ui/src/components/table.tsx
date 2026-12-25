// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI table (MIT), apps/v4/registry/bases/base/ui/table.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import type { ComponentProps, ReactNode } from "react";
import { cn } from "../cn.ts";

// A table with its roles written out, so they hold when a narrow screen
// stacks the cells with CSS: display takes a table's roles away in some
// browsers. A <table>, a <th> and a <td> can load a file, through the old
// attribute background, which the browser guard refuses (plan 2.12). So
// these three take their props by name, and no others.

export interface TableProps {
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}

/** A table, in a box that scrolls sideways when it is wider. */
export function Table({ className, children }: TableProps) {
  return (
    <div data-slot="table-container" className="cn-table-container">
      <table data-slot="table" role="table" className={cn("cn-table", className)}>
        {children}
      </table>
    </div>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead data-slot="table-header" role="rowgroup" {...props} className={cn("cn-table-header", className)} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" role="rowgroup" {...props} className={cn("cn-table-body", className)} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return <tr data-slot="table-row" role="row" {...props} className={cn("cn-table-row has-aria-expanded:bg-muted/50", className)} />;
}

export interface TableHeadProps {
  /** For a cell's headers. */
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  /** What it heads: its column, when it is not given. */
  readonly scope?: "col" | "colgroup" | undefined;
  readonly colSpan?: number | undefined;
  readonly children?: ReactNode;
}

/** The head of a column. */
export function TableHead({ id, className, scope = "col", colSpan, children }: TableHeadProps) {
  return (
    <th data-slot="table-head" role="columnheader" id={id} scope={scope} colSpan={colSpan} className={cn("cn-table-head", className)}>
      {children}
    </th>
  );
}

export interface TableCellProps {
  readonly className?: string | undefined;
  readonly colSpan?: number | undefined;
  /** The ids of the heads that name it. */
  readonly headers?: string | undefined;
  readonly children?: ReactNode;
}

export function TableCell({ className, colSpan, headers, children }: TableCellProps) {
  return (
    <td data-slot="table-cell" role="cell" colSpan={colSpan} headers={headers} className={cn("cn-table-cell", className)}>
      {children}
    </td>
  );
}
