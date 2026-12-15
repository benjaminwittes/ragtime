import { describe, expect, it } from 'vitest'

import { browseFacts, coverageYears, humanLabel } from './corpus-browse-facts'

describe('browse facts', () => {
  it('reads a year range out of the coverage string', () => {
    expect(coverageYears('1934 → present')).toBe('covering 1934 to today')
    expect(coverageYears('1620 → 1991')).toBe('covering 1620 to 1991')
    expect(coverageYears('Posted 2003-02-01 → 2026-10-01 · eac.gov snapshot')).toBe(
      'covering 2003 to 2026',
    )
  })

  it('gives no years when the coverage has no range', () => {
    expect(coverageYears('All 53 titles · release point 119-93')).toBeNull()
    expect(coverageYears('—')).toBeNull()
    expect(coverageYears('Published 1400 → 2099 · catalogue snapshot 2024')).toBeNull()
    expect(coverageYears(undefined)).toBeNull()
  })

  it('humanises count labels', () => {
    expect(humanLabel('docketEntries')).toBe('docket entries')
    expect(humanLabel('shown_in_full')).toBe('shown in full')
  })

  it('formats the headline count and drops a zero', () => {
    expect(
      browseFacts({ counts: { documents: 9200, link_only: 1 }, coverage: '1994 → present', lastUpdated: 'x' }),
    ).toEqual({ count: '9,200 documents', coverage: 'covering 1994 to today' })
    expect(browseFacts({ counts: { items: 0 }, coverage: '—', lastUpdated: '—' })).toBeNull()
    expect(browseFacts({ counts: {}, coverage: '—', lastUpdated: '—' })).toBeNull()
  })
})
