import type { MatchCounts, MatchedIn, UscFilterResult } from '@lawfare/ragtime-client'

/**
 * Where a U.S. Code search matched, in the reader's words.
 *
 * The worker's notes index reads the notes and source credits printed under a
 * section as well as its text. Its replies mark each row's place
 * (`matched_in`) and count each place (`match_counts`), the text's matches
 * first. A note is not the words of the statute, so the pages label a row
 * found outside the text and count it apart. A reply without the fields says
 * nothing here, and the page reads as it did before them.
 */

const PLACE_LABEL: Record<Exclude<MatchedIn, 'text'>, string> = {
  notes: 'In the notes',
  source_credit: 'In the source credit',
}

/** The label for a row found outside the section's text, or null. */
export function placeLabel(matchedIn: MatchedIn | undefined): string | null {
  return !matchedIn || matchedIn === 'text' ? null : PLACE_LABEL[matchedIn]
}

export const NOTES_NOT_SEARCHED = 'The notes could not be searched just now.'

/**
 * The matches outside the text, as the end of a count line: "5 more in the
 * notes only and 2 in the source credit only". `of` names the corpus where the
 * line covers several. Null when every match is in the text, or when the reply
 * did not say, and then the count stands as it always has.
 */
export function outsideText(counts: MatchCounts | undefined, of = 'the'): string | null {
  if (!counts) return null
  const more = counts.text > 0 ? ' more' : ''
  const parts: string[] = []
  if (counts.notes > 0) parts.push(`${counts.notes.toLocaleString()}${more} in ${of} notes only`)
  if (counts.source_credit > 0) {
    const n = counts.source_credit.toLocaleString()
    parts.push(`${n}${parts.length === 0 ? more : ''} in ${of} source credit only`)
  }
  return parts.length > 0 ? parts.join(' and ') : null
}

/** The U.S. Code page's count, "12 sections, and 5 more in the notes only", or
 *  null when the plain count says it all. */
export function sectionCountLine(counts: MatchCounts | undefined): string | null {
  const outside = outsideText(counts)
  if (!counts || !outside) return null
  if (counts.text === 0) return `No sections in the text, but ${outside}`
  return `${counts.text.toLocaleString()} section${counts.text === 1 ? '' : 's'}, and ${outside}`
}

/** The ids an AI question may be asked over: the sections whose own text
 *  matched. `ids` lists them first. */
export function textMatchIds(r: Pick<UscFilterResult, 'ids' | 'match_counts'>): number[] {
  return r.match_counts ? r.ids.slice(0, r.match_counts.text) : r.ids
}
