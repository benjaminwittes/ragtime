import { describe, expect, it } from 'vitest'
import type { HubKeywordResponse } from '@lawfare/ragtime-client'
import {
  hubMissedCorpora,
  hubRetryGroups,
  hubWithoutLitigation,
  withHubRetry,
  withLitigationPending,
} from './hub-retry'

const found = { count: 3, results: [{ id: '1', title: 'A', context: null, date: null }] }
const late = { count: 0, results: [], error: 'did not finish', timed_out: true }
const queued = { count: 0, results: [], error: 'not searched', not_searched_for_time: true }
const first: HubKeywordResponse = {
  query: 'q',
  per_corpus: { litigation: late, olc: found, fbi: queued, usc: { count: 0, results: [] } },
}

describe('a corpus that missed Search’s time limit is asked again', () => {
  it('picks the corpora that ran out of time or never started', () => {
    expect(hubMissedCorpora(first)).toEqual(['litigation', 'fbi'])
  })

  it('leaves a failed search and a source that is down alone', () => {
    expect(
      hubMissedCorpora({
        query: 'q',
        per_corpus: {
          olc: { count: 0, results: [], error: 'bad query' },
          litigation: { ...late, source_unavailable: true },
        },
      }),
    ).toEqual([])
  })

  it('asks for litigation by itself and the rest together', () => {
    expect(hubRetryGroups(['litigation', 'fbi', 'eac'])).toEqual([['fbi', 'eac'], ['litigation']])
    expect(hubRetryGroups(['litigation'])).toEqual([['litigation']])
    expect(hubRetryGroups([])).toEqual([])
  })

  it('replaces only the corpora it asked for', () => {
    const out = withHubRetry(first, { query: 'q', per_corpus: { litigation: found, olc: late } }, ['litigation'])
    expect(out.per_corpus.litigation).toBe(found)
    expect(out.per_corpus.olc).toBe(found)
    expect(out.per_corpus.fbi).toBe(queued)
    expect(first.per_corpus.litigation).toBe(late)
  })
})

describe('litigation is asked for separately', () => {
  it('is left out of the shared request', () => {
    expect(hubWithoutLitigation(['usc', 'litigation', 'olc'])).toEqual(['usc', 'olc'])
  })

  it('keeps its place among the sections while it is out', () => {
    const out = withLitigationPending({ query: 'q', per_corpus: { olc: found, usc: late } }, ['usc', 'litigation', 'olc'])
    expect(Object.keys(out.per_corpus)).toEqual(['usc', 'litigation', 'olc'])
    expect(out.per_corpus.litigation).toEqual({ count: 0, results: [] })
    expect(out.per_corpus.usc).toBe(late)
  })
})
