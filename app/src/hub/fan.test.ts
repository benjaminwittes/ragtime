import { describe, expect, it } from 'vitest'
import type { CorpusSpoke } from '@lawfare/ragtime-client'
import { hubKeywordSpokes, spokes } from '@/spokes/registry'
import { fanCount, hubFan } from './fan'

const spoke = (slug: string): CorpusSpoke => ({ slug, title: slug }) as unknown as CorpusSpoke

describe('hubFan', () => {
  it('counts the fan against every card on the hub', () => {
    const fan = hubFan()
    expect(fan.shown).toBe(spokes.length)
    expect(fan.searched).toBe(hubKeywordSpokes.length)
    expect(fan.searched + fan.left.length).toBe(fan.shown)
  })

  it('names Sanctions and the book catalogue as the corpora Search leaves out', () => {
    expect(hubFan().left.map((s) => s.slug)).toEqual(
      spokes.filter((s) => s.slug === 'sanctions' || s.slug === 'books').map((s) => s.slug),
    )
  })

  it('keeps hub order in what it leaves out', () => {
    const all = ['a', 'b', 'c', 'd'].map(spoke)
    expect(hubFan(all, [all[1]!, all[3]!]).left.map((s) => s.slug)).toEqual(['a', 'c'])
  })
})

describe('fanCount', () => {
  it('says "of" when the fan is smaller than the hub', () => {
    expect(fanCount({ searched: 13, shown: 15, left: [] })).toBe('13 of 15 corpora')
  })

  it('drops "of" when Search reaches every corpus', () => {
    expect(fanCount({ searched: 15, shown: 15, left: [] })).toBe('15 corpora')
  })
})
