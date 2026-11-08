import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/common/libs/cn"

export type TableProps = ComponentProps<"table">

export const Table = ({ className, ...props }: TableProps) => (
  <table className={className} {...props} />
)

export type TableCaptionProps = ComponentProps<"caption">

export const TableCaption = ({ className, ...props }: TableCaptionProps) => (
  <caption className={cn("sr-only", className)} {...props} />
)

export type TableHeaderProps = ComponentProps<"thead">

export const TableHeader = ({ className, ...props }: TableHeaderProps) => (
  <thead className={className} {...props} />
)

export type TableBodyProps = ComponentProps<"tbody">

export const TableBody = ({ className, ...props }: TableBodyProps) => (
  <tbody className={className} {...props} />
)

export type TableRowProps = ComponentProps<"tr">

export const TableRow = ({ className, ...props }: TableRowProps) => (
  <tr className={className} {...props} />
)

export type TableHeadProps = ComponentProps<"th"> & {
  readonly sort?: "ascending" | "descending" | "none"
  readonly onSort?: () => void
  readonly sortLabel?: string
}

/** A sortable head is a `<button>` inside `<th>`, with `aria-sort` on the head. */
export const TableHead = ({
  className,
  children,
  sort,
  onSort,
  sortLabel,
  ...props
}: TableHeadProps) => (
  <th scope="col" aria-sort={sort} className={className} {...props}>
    {onSort === undefined ? (
      children
    ) : (
      <button
        type="button"
        aria-label={sortLabel}
        onClick={onSort}
        className="control inline-flex items-center gap-1 text-meta-strong text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        {children}
        <span aria-hidden="true">
          {sort === "ascending" ? "↑" : sort === "descending" ? "↓" : ""}
        </span>
      </button>
    )}
  </th>
)

export type TableCellProps = ComponentProps<"td"> & {
  readonly numeric?: boolean
  /** Visible only in the stacked (<520px) layout, before the value. */
  readonly label?: string
  readonly children?: ReactNode
}

export const TableCell = ({
  className,
  numeric = false,
  label,
  children,
  ...props
}: TableCellProps) => (
  <td className={cn(numeric ? "tabular-nums" : "", className)} {...props}>
    {label === undefined ? null : (
      <span aria-hidden="true" className="table-cell-label">
        {label}
      </span>
    )}
    {children}
  </td>
)
