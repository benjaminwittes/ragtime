import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import type { UscSectionDisplayRow } from '@lawfare/ragtime-client'

import { buildCsv } from './export-csv'
import { USC_COLUMNS, uscColumns } from './export-columns'
import { outsideText, placeLabel, sectionCountLine, textMatchIds } from './match-places'

const counts = (text: number, notes: number, source_credit: number) => ({ text, notes, source_credit })

describe('sectionCountLine', () => {
  it('counts the notes and the source credits apart from the text', () => {
    expect(sectionCountLine(counts(12, 5, 0))).toBe('12 sections, and 5 more in the notes only')
    expect(sectionCountLine(counts(1, 0, 3))).toBe('1 section, and 3 more in the source credit only')
    expect(sectionCountLine(counts(1200, 5, 2))).toBe(
      '1,200 sections, and 5 more in the notes only and 2 in the source credit only',
    )
  })

  it('says so when nothing matched in the text', () => {
    expect(sectionCountLine(counts(0, 2, 0))).toBe('No sections in the text, but 2 in the notes only')
  })

  it('leaves the plain count alone when every match is in the text, or the reply did not say', () => {
    expect(sectionCountLine(counts(12, 0, 0))).toBeNull()
    expect(sectionCountLine(undefined)).toBeNull()
    expect(outsideText(undefined)).toBeNull()
  })
})

describe('placeLabel', () => {
  it('labels a match outside the text and nothing else', () => {
    expect(placeLabel('notes')).toBe('In the notes')
    expect(placeLabel('source_credit')).toBe('In the source credit')
    expect(placeLabel('text')).toBeNull()
    expect(placeLabel(undefined)).toBeNull()
  })
})

describe('the scope of an AI question', () => {
  it('is the sections whose text matched', () => {
    expect(textMatchIds({ ids: [7, 9, 8, 3], match_counts: counts(2, 1, 1) })).toEqual([7, 9])
    expect(textMatchIds({ ids: [8, 3], match_counts: counts(0, 2, 0) })).toEqual([])
  })

  it('is every id when the reply does not count places', () => {
    expect(textMatchIds({ ids: [7, 9, 8] })).toEqual([7, 9, 8])
  })

  it('is set through that rule by the U.S. Code page, which lists every row it was sent', () => {
    const shell = readFileSync(
      fileURLToPath(new URL('../spokes/usc/UscSpokeShell.tsx', import.meta.url)),
      'utf8',
    )
    expect(shell).toContain('setFilterIds(textMatchIds(r))')
    expect(shell).not.toContain('setFilterIds(r.ids)')
    expect(shell).toContain('section_ids: filterIds')
    expect(shell).toContain('setRows(r.display_rows)')
    expect(shell).toContain('setCount(r.count)')
  })
})

describe('the CSV export', () => {
  const row: UscSectionDisplayRow = {
    id: 1, title_num: 8, title_name: 'ALIENS', citation: '8 U.S.C. § 1', heading: 'H',
    section_identifier: null, is_positive_law: false, status: null, text_length: 10,
  }

  it('says where each row matched', () => {
    const rows = [{ ...row, matched_in: 'text' as const }, { ...row, id: 2, matched_in: 'notes' as const }]
    const lines = buildCsv({ columns: uscColumns(rows), rows }).split('\n').slice(-3)
    expect(lines[0]).toMatch(/,id,matched_in$/)
    expect(lines[1]).toMatch(/,1,text$/)
    expect(lines[2]).toMatch(/,2,notes$/)
  })

  it('keeps its columns when the rows do not say', () => {
    expect(uscColumns([row])).toBe(USC_COLUMNS)
  })
})
