import { useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { SaveToRecordbench } from '@/components/SaveToRecordbench'
import type { SaveItem } from '@/lib/recordbench-save'

import { SearchedAs } from './SearchedAs'

/**
 * How many rows enter the DOM at once, and how many each "Show more" adds.
 *
 * Why there is a cap at all, measured rather than assumed (2026-09-18): the
 * Worker caps `display_rows` at 10,000 and every results list rendered all of
 * them. A plain `secretary` search on USC returns `count` 25,495 with 10,000
 * rows attached, which is ~650,000px of table — the browser lays out and paints
 * every one of them before the reader sees the first. OLC is not even capped
 * server-side: `president` returns 1,375 of 1,375.
 *
 * 100 is about seven screens at the ~65px a row measures, which is more than a
 * reader scans before narrowing the filter. The whole fetched set stays
 * reachable two other ways that predate this cap: `Download CSV ↓` on the
 * export bar writes every fetched row, and narrowing the filter is the answer
 * the count line points at.
 */
export const ROW_PAGE = 100

/**
 * The count line, a windowed slice of rows, and the control that widens it.
 *
 * Wraps the result table rather than replacing it: `children` is a render prop
 * taking the visible slice, so each spoke keeps its own columns and its own
 * `XRowsTable`. That matters because those tables are shared with the AMA
 * cited-rows panels, which render a small complete set and must NOT be capped —
 * putting the window in the table would have capped them too.
 *
 * The caller passes `noun` already pluralised (congress computes it from the
 * active collection), and `count` as the Worker's total match count — which is
 * usually larger than `rows.length`, because the Worker truncates before we do.
 * All three numbers are different and the line says so when they differ:
 *
 *   25,495 sections · first 10,000 fetched · showing 100     (USC, both cuts)
 *   1,375 opinions · showing 100                             (OLC, our cut only)
 *   84 opinions                                              (nothing truncated)
 */
export function ResultWindow<T>({
  rows,
  count,
  noun,
  countIsFloor,
  countLine,
  searchedAs,
  note,
  save,
  children,
}: {
  rows: readonly T[]
  /** The Worker's total match count. Falls back to what it actually sent. */
  count: number | undefined
  /** Already pluralised for the total — "sections", "opinions", "cases". */
  noun: string
  /** The Worker stopped counting at `count` (books: a 10,000-id cap over
   *  10.5M rows). Rendered as "10,000+" — a floor printed bare reads like a
   *  total. */
  countIsFloor?: boolean
  /** Said in place of "N sections" when one number would mislead (the U.S.
   *  Code: matches in the notes are counted apart). `count` stays the total. */
  countLine?: string | null
  /** The "Searched as" line (`searchBoxLine`), or null when it has nothing
   *  to say. Litigation passes nothing: its box reports no reading. */
  searchedAs?: string | null
  /** A further line under the count, in the same styling (FRUS: the search
   *  ranked only the newest part of its matches, `rankPoolLine`). */
  note?: string | null
  /** "Save these to Recordbench" beside the count, handing over the rows on
   *  screen (`lib/recordbench-save.ts`). `item` names each row as the bench
   *  reads it; `name` is the search's words, which name the folder. Left out
   *  where the bench cannot save the corpus (litigation, the book catalogue). */
  save?: { item: (row: T) => SaveItem; name?: string | null }
  children: (visible: readonly T[]) => ReactNode
}) {
  const [limit, setLimit] = useState(ROW_PAGE)

  // Reset the window when a new result page arrives. This is React's
  // adjust-state-during-render pattern, deliberately not an effect: the same
  // reset written as `useEffect` would paint the old window's height for a
  // frame, and would trip `react-hooks/set-state-in-effect` — the rule already
  // suppressed once in ExplorerPage. Every call site passes a `useState` value,
  // so the identity is stable across re-renders and this cannot loop.
  const [seen, setSeen] = useState(rows)
  if (seen !== rows) {
    setSeen(rows)
    setLimit(ROW_PAGE)
  }

  const fetched = rows.length
  const total = count ?? fetched
  const shown = Math.min(limit, fetched)
  const visible = shown < fetched ? rows.slice(0, shown) : rows
  const remaining = fetched - shown

  return (
    <>
      {/* Polite, because the only thing that changes it in place is the
          reader's own press of Show more. */}
      <div className="mb-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
            {countLine ?? (
              <>
                {total.toLocaleString()}
                {countIsFloor && '+'} {noun}
              </>
            )}
            {countIsFloor && <> · more match than the catalogue will count</>}
            {fetched < total && <> · first {fetched.toLocaleString()} fetched</>}
            {shown < fetched && <> · showing {shown.toLocaleString()}</>}
          </p>
          {/* The rows on screen, not every row fetched: what the reader has seen is
              what they meant to keep, and Show more widens both together. */}
          {save && (
            <SaveToRecordbench
              outcome="list"
              items={visible.map(save.item)}
              name={save.name}
              label="Save these to Recordbench"
              className="shrink-0"
            />
          )}
        </div>
        {/* Under the count, as on Search's card: how the box's text was read. */}
        <SearchedAs line={searchedAs} />
        {note && (
          <p data-testid="result-note" className="mt-1 font-mono text-[11px] text-muted-foreground">
            {note}
          </p>
        )}
      </div>
      {children(visible)}
      {remaining > 0 && (
        // A rule above, never a box around: the control is separated from the
        // last row the same way one row is separated from the next. The button
        // itself keeps its four sides, which is what a control is allowed.
        <div className="mt-0 flex justify-center border-t border-lawfare-line pt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLimit((n) => n + ROW_PAGE)}
          >
            Show {Math.min(ROW_PAGE, remaining).toLocaleString()} more
          </Button>
        </div>
      )}
    </>
  )
}
