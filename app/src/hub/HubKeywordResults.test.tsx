/**
 * Search's results with and without the worker's notes index: the U.S. Code
 * card's labels and split count, and totals that count the text alone.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { HubKeywordCorpusBlock, HubKeywordResponse } from '@lawfare/ragtime-client'

import { HubKeywordResults } from './HubKeywordSearch'

const item = (id: string) => ({ id, title: `8 U.S.C. § ${id}`, context: 'Heading', date: null })
const render = (per_corpus: HubKeywordResponse['per_corpus']) =>
  renderToStaticMarkup(
    <HubKeywordResults response={{ query: 'q', per_corpus }} query="q" loading={false} onNavigate={() => {}} />,
  )
const olc: HubKeywordCorpusBlock = { count: 3, results: [{ id: 'x', title: 'An opinion', context: null, date: null }] }
const note = { ...item('1105a'), matched_in: 'notes' as const, excerpt: 'orders of deportation' }

describe('HubKeywordResults', () => {
  it('labels a note match and keeps the notes out of the totals', () => {
    const html = render({
      olc,
      usc: {
        count: 9, match_counts: { text: 4, notes: 5, source_credit: 0 },
        results: [{ ...item('1231'), matched_in: 'text' }, note],
      },
    })
    expect(html).toContain('7 responsive documents, and 5 more in U.S. Code notes only')
    expect(html).toContain('4 in the text, and 5 more in the notes only')
    expect(html).toMatch(/3 [^<·]+ · 4 [^<·]+</)
    expect(html.match(/data-testid="matched-outside-text"/g)).toHaveLength(1)
    expect(html.indexOf('In the notes')).toBeLessThan(html.indexOf('orders of deportation'))
    expect(html).toContain('+7 more in the workspace.')
  })

  it('does not call a search empty when only the notes matched', () => {
    const html = render({
      usc: { count: 1, match_counts: { text: 0, notes: 1, source_credit: 0 }, results: [note] },
    })
    expect(html).toContain('No matches in the text, but 1 in U.S. Code notes only')
    expect(html).toContain('None in the text, but 1 in the notes only')
    expect(html).toContain('In the notes')
  })

  it('says when the notes could not be searched', () => {
    expect(render({ usc: { count: 1, results: [item('1')], notes_not_searched: true } })).toContain(
      'The notes could not be searched just now.',
    )
  })

  it('reads as before when the reply carries none of the fields', () => {
    const html = render({ olc, usc: { count: 1, results: [item('1')] } })
    expect(html).toContain('>4 responsive documents</h2>')
    expect(html).toContain('>1 total</span>')
    expect(html).not.toMatch(/in the notes|in the text|notes only|could not be searched/i)
  })
})
