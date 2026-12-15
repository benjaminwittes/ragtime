/**
 * Pure helpers for the workspace screen (`WorkspacePage.tsx`): the URL contract,
 * flattening the hub's grouped keyword answer into one list, and the narrowing.
 * No window and no React, so `model.test.ts` can pin them.
 *
 * URL contract: `/workspace?q=<words>&corpora=<slug>,<slug>`. `q` is the search,
 * run on arrival. `corpora` is optional: a comma list of hub corpus slugs that
 * limits which corpora the search fans across. Unknown slugs are dropped; when
 * none survive (or the parameter is absent) the whole hub fan is searched.
 */
import type { HubCorpusSlug, HubKeywordResponse } from '@lawfare/ragtime-client'
import { hubFallbackRows } from '@/lib/box-fallback'

export const WORKSPACE_PATH = '/workspace'

export type WorkspaceParams = { q: string; corpora: HubCorpusSlug[] | null }

/** Read `?q=` and `?corpora=` from a location search string. */
export function parseWorkspaceSearch(
  search: string,
  allowed: readonly string[],
): WorkspaceParams {
  const p = new URLSearchParams(search)
  const q = (p.get('q') ?? '').trim()
  const raw = p.get('corpora')
  if (!raw) return { q, corpora: null }
  const ok = new Set(allowed)
  const seen = new Set<string>()
  const corpora: HubCorpusSlug[] = []
  for (const part of raw.split(',')) {
    const s = part.trim()
    if (!s || !ok.has(s) || seen.has(s)) continue
    seen.add(s)
    corpora.push(s as HubCorpusSlug)
  }
  return { q, corpora: corpora.length > 0 ? corpora : null }
}

/** The logical path for a workspace search (no base prefix; see lib/routing). */
export function workspaceHref(q: string, corpora?: readonly string[] | null): string {
  const parts: string[] = []
  const words = q.trim()
  if (words) parts.push('q=' + encodeURIComponent(words))
  if (corpora && corpora.length > 0) parts.push('corpora=' + corpora.map(encodeURIComponent).join(','))
  return WORKSPACE_PATH + (parts.length ? '?' + parts.join('&') : '')
}

/** One result row as the workspace shows it, whatever corpus it came from. */
export type WorkspaceRow = {
  corpus: HubCorpusSlug
  id: string
  title: string
  context: string | null
  date: string | null
  year: number | null
  /** Passage text, when the answer carried one (hybrid fallback rows do). */
  snippet: string | null
  /** Hybrid search's closest match rather than a keyword hit. */
  closest: boolean
}

/** A source in the narrowing pane: a corpus with its real total in this answer. */
export type WorkspaceSource = { corpus: HubCorpusSlug; count: number; closest: boolean }

export function yearOf(date: string | null | undefined): number | null {
  if (!date) return null
  const m = /^(\d{4})/.exec(date)
  return m ? Number(m[1]) : null
}

/**
 * Every corpus's rows in one list, interleaved by rank (each corpus's first,
 * then each one's second…) so the top of the list is not one corpus's answer.
 * A corpus that found nothing but carries hybrid search's closest matches
 * contributes those, marked `closest`.
 */
export function flattenResponse(response: HubKeywordResponse): WorkspaceRow[] {
  const lists: WorkspaceRow[][] = []
  for (const [slug, block] of Object.entries(response.per_corpus)) {
    if (!block || block.error) continue
    const corpus = slug as HubCorpusSlug
    const fallback = hubFallbackRows(block)
    if (fallback.length > 0) {
      lists.push(
        fallback.map((r) => ({
          corpus,
          id: String(r.id),
          title: r.title,
          context: r.context,
          date: r.date,
          year: yearOf(r.date),
          snippet: r.snippet ?? null,
          closest: true,
        })),
      )
    } else {
      lists.push(
        block.results.map((r) => ({
          corpus,
          id: String(r.id),
          title: r.title,
          context: r.context,
          date: r.date,
          year: yearOf(r.date),
          snippet: null,
          closest: false,
        })),
      )
    }
  }
  const out: WorkspaceRow[] = []
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest; i++) {
    for (const l of lists) if (l[i]) out.push(l[i]!)
  }
  return out
}

/** The corpora present in an answer, with their totals, largest first. */
export function sourcesOf(response: HubKeywordResponse): WorkspaceSource[] {
  const out: WorkspaceSource[] = []
  for (const [slug, block] of Object.entries(response.per_corpus)) {
    if (!block || block.error) continue
    if (block.count > 0) {
      out.push({ corpus: slug as HubCorpusSlug, count: block.count, closest: false })
      continue
    }
    const fallback = hubFallbackRows(block)
    if (fallback.length > 0) out.push({ corpus: slug as HubCorpusSlug, count: fallback.length, closest: true })
  }
  return out.sort((a, b) => b.count - a.count)
}

/** The span of years the rows carry, or null when none is dated. */
export function yearSpan(rows: readonly WorkspaceRow[]): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (const r of rows) {
    if (r.year == null) continue
    lo = Math.min(lo, r.year)
    hi = Math.max(hi, r.year)
  }
  return Number.isFinite(lo) ? [lo, hi] : null
}

/**
 * The rows the narrowing leaves. `excluded` holds the sources unticked; `years`
 * is the slider's range, or null for no year filter. An undated row is kept
 * whatever the years say: it has no date to fall outside them.
 */
export function narrowRows(
  rows: readonly WorkspaceRow[],
  excluded: ReadonlySet<string>,
  years: readonly [number, number] | null,
): WorkspaceRow[] {
  return rows.filter((r) => {
    if (excluded.has(r.corpus)) return false
    if (years && r.year != null && (r.year < years[0] || r.year > years[1])) return false
    return true
  })
}
