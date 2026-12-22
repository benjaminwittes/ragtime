import type { HubCorpusSlug, HubKeywordResponse } from '@lawfare/ragtime-client'

/**
 * Search gives all its corpora one time limit. A corpus that misses it comes
 * back empty, with an error that says to search it by itself. The page does
 * that for the reader, once.
 *
 * Only a missed limit is asked again. A corpus whose source is down, or whose
 * search failed, keeps its message.
 */
export function hubMissedCorpora(response: HubKeywordResponse): HubCorpusSlug[] {
  return (Object.keys(response.per_corpus) as HubCorpusSlug[]).filter((c) => {
    const b = response.per_corpus[c]
    return !!b?.error && !b.source_unavailable && !!(b.timed_out || b.not_searched_for_time)
  })
}

/**
 * The requests that ask the missed corpora again: litigation by itself and the
 * rest together, so two at most. Litigation is read live from CourtListener and
 * is the usual slow one; alone, it cannot hold the others up a second time. One
 * request per corpus would spend a reader's per-minute allowance.
 */
export function hubRetryGroups(missed: readonly HubCorpusSlug[]): HubCorpusSlug[][] {
  return [missed.filter((c) => c !== 'litigation'), missed.filter((c) => c === 'litigation')].filter(
    (g) => g.length > 0,
  )
}

/** The reply on screen with the asked-again corpora's new answers in place. */
export function withHubRetry(
  current: HubKeywordResponse,
  retry: HubKeywordResponse,
  asked: readonly HubCorpusSlug[],
): HubKeywordResponse {
  const per_corpus = { ...current.per_corpus }
  for (const slug of asked) {
    const block = retry.per_corpus[slug]
    if (block) per_corpus[slug] = block
  }
  return { ...current, per_corpus }
}
