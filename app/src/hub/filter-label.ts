import { type CorpusSlug } from '@lawfare/ragtime-client'
import { hubKeywordSpokes } from '@/spokes/registry'

/** The Filter's label in the box: "Filter", one corpus's name, or "N holdings". */
export function filterLabel(selected: ReadonlySet<CorpusSlug>): string {
  if (selected.size === 0) return 'Filter'
  if (selected.size === 1) {
    const [slug] = selected
    return hubKeywordSpokes.find((s) => s.slug === slug)?.title ?? 'Filter'
  }
  return `${selected.size} holdings`
}
