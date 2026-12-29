import { buildUscSourceUrl } from '@/lib/external-source-urls'
import type { MatchCounts, UscSectionDisplayRow } from '@lawfare/ragtime-client'

import { ResultWindow } from '../components/ResultWindow'
import { SearchedAs } from '../components/SearchedAs'
import { FallbackResults } from '../components/FallbackResults'
import { showsFallback, type BoxFallbackView } from '@/lib/box-fallback'
import { MatchedOutsideText } from '@/components/MatchedOutsideText'
import { NOTES_NOT_SEARCHED, placeLabel, sectionCountLine } from '@/lib/match-places'

/**
 * USC manual-filter results table.
 *
 * Columns: Citation · Heading · Title · Status. Positive-law shows as an
 * inline badge on the citation cell, per brief #3 §5 ("surface
 * is_positive_law status when relevant").
 *
 * Section-detail panel lands in a follow-up PR — for now, the row is
 * static (no click handler).
 */
export function UscResultsList({
  rows,
  count,
  matchCounts,
  notesNotSearched,
  loading,
  error,
  hasRun,
  searchedAs,
  fallback,
  searchedFor,
  executedSql,
  onOpenSection,
}: {
  rows: readonly UscSectionDisplayRow[] | undefined
  count: number | undefined
  /** How many matched in the text, the notes and the source credit. Absent
   *  when the worker searched the text alone. */
  matchCounts?: MatchCounts
  /** The notes should have been searched and could not be. */
  notesNotSearched?: boolean
  loading: boolean
  error: string | undefined
  hasRun: boolean
  /** The "Searched as" line (lib/searched-as.ts), shown under the count. */
  searchedAs?: string | null
  /** The search box's words, which name the folder a saved list goes into. */
  searchedFor?: string | null
  executedSql: string | undefined
  /** Click handler — opens the section detail sheet. */
  onOpenSection: (row: UscSectionDisplayRow) => void
  /** Hybrid search's results when keyword search found nothing. */
  fallback?: BoxFallbackView
}) {
  if (!hasRun && !loading) {
    return (
      <div className="px-6 py-12 text-center">
        <p className="text-sm text-muted-foreground">
          Filter by citation, full-text search, title, or heading to find
          USC sections.
        </p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="px-6 py-12 text-center">
        <p className="text-sm text-muted-foreground">Filtering…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="px-6 py-8 space-y-4">
        {executedSql && <ExecutedSqlDisclosure sql={executedSql} />}
        <p className="text-sm text-destructive">Filter failed: {error}</p>
      </div>
    )
  }

  if (!rows || rows.length === 0) {
    if (showsFallback(fallback)) {
      return (
        <>
          {notesNotSearched && <NotesNotSearched className="px-6 pt-4" />}
          <FallbackResults fallback={fallback} searchedAs={searchedAs} />
        </>
      )
    }
    return (
      <div className="px-6 py-8 space-y-4">
        {executedSql && <ExecutedSqlDisclosure sql={executedSql} />}
        <p className="text-center text-sm text-muted-foreground">
          No sections matched. Try broadening the filter.
        </p>
        {notesNotSearched && <NotesNotSearched className="text-center" />}
        <SearchedAs line={searchedAs} centered />
      </div>
    )
  }

  return (
    <div className="px-6 py-4">
      {executedSql && <ExecutedSqlDisclosure sql={executedSql} />}
      <ResultWindow searchedAs={searchedAs}
        save={{ item: (r) => ({ corpus: 'usc', id: r.id, title: [r.citation, r.heading].filter(Boolean).join(' ') }), name: searchedFor }} rows={rows} count={count} noun="sections"
        countLine={sectionCountLine(matchCounts)} note={notesNotSearched ? NOTES_NOT_SEARCHED : null}>
        {(visible) => (
          <UscSectionRowsTable rows={visible} onOpenSection={onOpenSection} />
        )}
      </ResultWindow>
    </div>
  )
}

function NotesNotSearched({ className }: { className: string }) {
  return <p className={'text-sm text-muted-foreground ' + className}>{NOTES_NOT_SEARCHED}</p>
}

/**
 * Just the table — columns + rows, no surrounding chrome. Reused by both
 * the manual-filter results list above and the AMA cited-sections panel
 * (PR 4v Note 1 — cited rows match filter rows exactly). USC has no
 * source_url field in the corpus; the ↗ to uscode.house.gov is deferred
 * to PR C (constructed-URL fanning).
 */
export function UscSectionRowsTable({
  rows,
  onOpenSection,
}: {
  rows: readonly UscSectionDisplayRow[]
  onOpenSection: (row: UscSectionDisplayRow) => void
}) {
  return (
    // Un-boxed to match components/ResultsList.tsx (7e75ba3): rules separate content,
    // boxes mean interactive.
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          <tr>
            <Th>Citation</Th>
            <Th>Heading</Th>
            <Th>Title</Th>
            <Th>Status</Th>
            <Th className="text-right" aria-label="External link" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpenSection(r)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpenSection(r)
                }
              }}
              aria-label={rowLabel(r)}
              aria-describedby={placeId(r)}
              className="cursor-pointer border-t border-lawfare-line hover:bg-muted/40 focus:bg-muted/60 focus:outline-none"
            >
              <Td>
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-xs font-medium text-foreground">
                    {r.citation ?? '—'}
                  </span>
                  {r.is_positive_law && <PositiveLawBadge />}
                </div>
              </Td>
              <Td className="text-xs text-foreground">
                {r.heading ?? '—'}
                <MatchedOutsideText id={placeId(r)} matchedIn={r.matched_in} excerpt={r.excerpt} />
              </Td>
              <Td className="text-xs">
                {r.title_num != null && (
                  <span className="font-mono text-muted-foreground">
                    {r.title_num}
                  </span>
                )}
                {r.title_name && (
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    · {prettyTitleName(r.title_name)}
                  </span>
                )}
              </Td>
              <Td>
                {r.status ? (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {r.status}
                  </span>
                ) : (
                  '—'
                )}
              </Td>
              <Td className="text-right">
                <SourceLink row={r} />
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * A row's name is all a screen reader says of it, so the name says when the
 * search matched outside the text, and `placeId` attaches the passage.
 */
function rowLabel(r: UscSectionDisplayRow): string {
  const open = `Open ${r.citation ?? 'section ' + r.id} in detail panel`
  const place = placeLabel(r.matched_in)
  return place ? `${open}. Found ${place.toLowerCase()}, not in the text` : open
}

function placeId(r: UscSectionDisplayRow): string | undefined {
  return placeLabel(r.matched_in) ? `usc-place-${r.id}` : undefined
}

/**
 * "↗" affordance to uscode.house.gov (PR 4x). Brief #1 §4b auditability:
 * every row that mentions a section carries a one-click path to the
 * canonical primary source. USC has no source_url field; URL is
 * constructed deterministically from (title_num, section_identifier).
 * `stopPropagation` keeps the row's open-in-detail handler from firing.
 */
function SourceLink({ row }: { row: UscSectionDisplayRow }) {
  const href = buildUscSourceUrl(row)
  if (!href) return <span className="text-muted-foreground/50">—</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title="Open this section on uscode.house.gov in a new tab"
      aria-label={`Open canonical source for ${row.citation ?? 'section ' + row.id} in a new tab`}
      className="inline-block text-primary hover:underline"
    >
      ↗
    </a>
  )
}

function PositiveLawBadge() {
  return (
    <span
      className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary"
      title="Positive law title — the codified text is itself the binding statute"
    >
      positive law
    </span>
  )
}

function ExecutedSqlDisclosure({ sql }: { sql: string }) {
  return (
    <details className="mb-3 border-t border-lawfare-line bg-muted/30">
      <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground hover:bg-muted/60">
        Executed SQL
      </summary>
      <div className="border-t border-lawfare-line p-3">
        <pre className="overflow-x-auto rounded bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground">
          {sql}
        </pre>
      </div>
    </details>
  )
}

function Th({
  children,
  className,
}: {
  children?: React.ReactNode
  className?: string
}) {
  return (
    <th
      className={
        'px-3 py-2 text-left font-medium ' + (className ?? '')
      }
    >
      {children}
    </th>
  )
}

function Td({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <td className={'px-3 py-2 align-top ' + (className ?? '')}>{children}</td>
  )
}

function prettyTitleName(name: string): string {
  return name
    .toLowerCase()
    .split(' ')
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}
