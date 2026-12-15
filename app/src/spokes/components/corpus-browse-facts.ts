import type { CorpusHoldings } from '@lawfare/ragtime-client'

/**
 * The browse header's facts line, from a spoke's real holdings: the headline count
 * (the first entry of `counts`, the same one the hub shows, here in full) and, when
 * the spoke's coverage string carries a year range, "covering 1934 to today".
 *
 * Nothing is invented. A coverage string with no range in it ("All 53 titles ·
 * release point 119-93"), or one that ends in the future, gives no years, and the line is just the count; a count of
 * zero is what a spoke's failure fallback reports, so it gives no line at all.
 */
export function browseFacts(
  holdings: CorpusHoldings,
): { count: string; coverage: string | null } | null {
  const headline = Object.entries(holdings.counts)[0]
  if (!headline) return null
  const [label, value] = headline
  if (!Number.isFinite(value) || value <= 0) return null
  return {
    count: `${value.toLocaleString('en-US')} ${humanLabel(label)}`,
    coverage: coverageYears(holdings.coverage),
  }
}

/** `docketEntries` → "docket entries", `shown_in_full` → "shown in full". */
export function humanLabel(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
}

/** "1934 → present" → "covering 1934 to today"; "1620 → 1991" → "covering 1620 to 1991". */
export function coverageYears(coverage: string | undefined): string | null {
  if (!coverage) return null
  const m = coverage.match(/\b(\d{4})(?:-\d{2}){0,2}\s*→\s*(present|\d{4})/i)
  if (!m) return null
  const [, from, to] = m
  // A range ending past this year is bad source data (a catalogue's "2099"), not
  // coverage; say nothing rather than repeat it.
  if (to.toLowerCase() !== 'present' && Number(to) > new Date().getFullYear()) return null
  return to.toLowerCase() === 'present' ? `covering ${from} to today` : `covering ${from} to ${to}`
}
