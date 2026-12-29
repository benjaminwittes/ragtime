/**
 * The U.S. Code list with and without the worker's notes index. Fixtures stand
 * in for the replies; nothing calls the worker.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { BoxFallback, UscSectionDisplayRow } from '@lawfare/ragtime-client'

import { UscResultsList } from './UscResultsList'

const row = (over: Partial<UscSectionDisplayRow>): UscSectionDisplayRow => ({
  id: 1,
  title_num: 8,
  title_name: 'ALIENS AND NATIONALITY',
  citation: '8 U.S.C. § 1231',
  heading: 'Detention and removal',
  section_identifier: '/us/usc/t8/s1231',
  is_positive_law: false,
  status: null,
  text_length: 100,
  ...over,
})

const render = (props: Partial<Parameters<typeof UscResultsList>[0]>) =>
  renderToStaticMarkup(
    <UscResultsList
      rows={[]} count={0} loading={false} error={undefined} hasRun
      executedSql={undefined} onOpenSection={() => {}} {...props}
    />,
  )

const NOTE = row({ id: 2, citation: '8 U.S.C. § 1105a', matched_in: 'notes', excerpt: 'orders of deportation and exclusion' })

describe('UscResultsList', () => {
  it('labels a row found in the notes, before its passage, and counts it apart', () => {
    const html = render({
      rows: [row({ matched_in: 'text' }), NOTE], count: 2,
      matchCounts: { text: 1, notes: 1, source_credit: 0 },
    })
    expect(html).toContain('1 section, and 1 more in the notes only')
    expect(html.match(/data-testid="matched-outside-text"/g)).toHaveLength(1)
    expect(html.indexOf('In the notes')).toBeLessThan(html.indexOf('orders of deportation and exclusion'))
  })

  it('names the place in what a screen reader says of the row', () => {
    const html = render({ rows: [row({ matched_in: 'text' }), NOTE], count: 2 })
    expect(html).toContain('aria-label="Open 8 U.S.C. § 1231 in detail panel"')
    expect(html).toContain('aria-label="Open 8 U.S.C. § 1105a in detail panel. Found in the notes, not in the text"')
    expect(html).toContain('aria-describedby="usc-place-2"')
    expect(html).toContain('id="usc-place-2"')
  })

  it('lists every row when only the notes matched, and labels one with no passage', () => {
    const html = render({
      rows: [NOTE, row({ id: 3, matched_in: 'source_credit' })], count: 2,
      matchCounts: { text: 0, notes: 1, source_credit: 1 },
    })
    expect(html).toContain('No sections in the text, but 1 in the notes only and 1 in the source credit only')
    expect(html).toContain('In the source credit')
    expect(html.match(/<tr role="button"/g)).toHaveLength(2)
  })

  it('says when the notes could not be searched, with rows and without', () => {
    const said = 'The notes could not be searched just now.'
    expect(render({ rows: [row({})], count: 1, notesNotSearched: true })).toContain(said)
    expect(render({ notesNotSearched: true })).toContain(said)
    const reply = {
      mode: 'hybrid' as const,
      because: 'no_keyword_match' as const,
      results: [{ id: '1', title: '8 U.S.C. § 1', date: null, snippet: 's', similarity: 0.5, max_similarity: 0.5 }],
    } as unknown as BoxFallback
    const closest = render({ notesNotSearched: true, fallback: { reply, onOpen: () => {} } })
    expect(closest).toContain(said)
    expect(closest).toContain('data-testid="box-fallback"')
  })

  it('says none of it when the reply carries none of the fields', () => {
    const html = render({ rows: [row({}), row({ id: 2 })], count: 2 })
    expect(html).toContain('>2 sections</p>')
    expect(html).not.toMatch(/notes|source credit|not in the text|aria-describedby|result-note/i)
  })
})
