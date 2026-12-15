import { describe, expect, it } from 'vitest'
import type { HubKeywordResponse } from '@lawfare/ragtime-client'
import { flattenResponse, narrowRows, parseWorkspaceSearch, sourcesOf, workspaceHref, yearSpan } from './model'

const allowed = ['olc', 'usc', 'frus', 'eac']

describe('workspace URL contract', () => {
  it('reads q and a filtered corpora list', () => {
    expect(parseWorkspaceSearch('?q=war%20powers&corpora=olc,nope,usc,olc', allowed)).toEqual({
      q: 'war powers',
      corpora: ['olc', 'usc'],
    })
  })
  it('treats an empty or unknown corpora list as the whole fan', () => {
    expect(parseWorkspaceSearch('?q=x&corpora=nope', allowed).corpora).toBeNull()
    expect(parseWorkspaceSearch('?q=x', allowed).corpora).toBeNull()
  })
  it('round-trips through workspaceHref', () => {
    const href = workspaceHref(' habeas corpus ', ['olc', 'frus'])
    expect(href).toBe('/workspace?q=habeas%20corpus&corpora=olc,frus')
    expect(parseWorkspaceSearch(href.slice(href.indexOf('?')), allowed)).toEqual({
      q: 'habeas corpus',
      corpora: ['olc', 'frus'],
    })
    expect(workspaceHref('')).toBe('/workspace')
  })
})

const response = {
  query: 'x',
  per_corpus: {
    olc: {
      count: 12,
      results: [
        { id: '1', title: 'A', context: 'OLC', date: '1994-02-01' },
        { id: '2', title: 'B', context: null, date: '2009-05-05' },
      ],
    },
    usc: { count: 3, results: [{ id: '9', title: 'C', context: 'Title 50', date: null }] },
    frus: { count: 0, results: [], error: 'boom' },
    eac: { count: 0, results: [] },
  },
} as unknown as HubKeywordResponse

describe('workspace rows', () => {
  it('interleaves corpora by rank and skips failed ones', () => {
    expect(flattenResponse(response).map((r) => r.id)).toEqual(['1', '9', '2'])
  })
  it('lists sources with hits, largest first', () => {
    expect(sourcesOf(response)).toEqual([
      { corpus: 'olc', count: 12, closest: false },
      { corpus: 'usc', count: 3, closest: false },
    ])
  })
  it('narrows by source and year, keeping undated rows', () => {
    const rows = flattenResponse(response)
    expect(yearSpan(rows)).toEqual([1994, 2009])
    expect(narrowRows(rows, new Set(), [2000, 2026]).map((r) => r.id)).toEqual(['9', '2'])
    expect(narrowRows(rows, new Set(['usc']), null).map((r) => r.id)).toEqual(['1', '2'])
  })
})
