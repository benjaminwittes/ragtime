import type { CorpusSpoke } from '@lawfare/ragtime-client'
import { hubKeywordSpokes, spokes } from '@/spokes/registry'

/**
 * What the hub's Search reaches, set against what the hub shows.
 *
 * The foot of the first screen counts every card on the hub ("Fifteen corpora
 * in five groups"); the search fans out to fewer, because Sanctions and the
 * book catalogue sit out of it on purpose (see `hubKeywordSpokes`). A reader
 * who saw "Searching 13 corpora" under "Fifteen corpora" had no way to know
 * that, and read it as a miscount (watch report #85). So every count the
 * search shows says "of" the hub's whole, and the results name the cards
 * left out, both read from the registry so neither can drift from the fan.
 */
export interface HubFan {
  /** How many corpora a Search query goes to. */
  searched: number
  /** How many corpora the hub shows. */
  shown: number
  /** The hub's corpora that Search leaves out, in hub order. */
  left: readonly CorpusSpoke[]
}

export function hubFan(
  all: readonly CorpusSpoke[] = spokes,
  fan: readonly CorpusSpoke[] = hubKeywordSpokes,
): HubFan {
  const searched = new Set(fan.map((s) => s.slug))
  return {
    searched: fan.length,
    shown: all.length,
    left: all.filter((s) => !searched.has(s.slug)),
  }
}

/** "13 of 15 corpora", or "15 corpora" when the fan is the whole hub. */
export function fanCount({ searched, shown }: HubFan): string {
  return searched === shown ? `${shown} corpora` : `${searched} of ${shown} corpora`
}
