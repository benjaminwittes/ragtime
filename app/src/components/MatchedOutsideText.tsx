import type { MatchedIn } from '@lawfare/ragtime-client'

import { placeLabel } from '@/lib/match-places'

/**
 * Under a U.S. Code result found outside the section's text: where it was
 * found, then the passage. The label is words, not colour alone, and comes
 * before the passage, so nobody reads or hears a note as the statute. Renders
 * nothing for a match in the text, or when the reply did not say. The minimum
 * width keeps the passage readable in a table column on a phone.
 */
export function MatchedOutsideText({
  matchedIn,
  excerpt,
  id,
}: {
  matchedIn: MatchedIn | undefined
  /** The worker cuts one for the first rows of each kind only. */
  excerpt: string | undefined
  /** For a row whose own name must point here (`aria-describedby`). */
  id?: string
}) {
  const label = placeLabel(matchedIn)
  if (!label) return null
  return (
    <p id={id} data-testid="matched-outside-text" className="mt-1 min-w-44 max-w-2xl text-xs leading-relaxed text-muted-foreground">
      <span
        title="Printed with the section, but not the words of the statute"
        className="mr-1 inline-block whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase leading-none tracking-wider text-amber-800 dark:text-amber-300"
      >
        {label}
      </span>{' '}
      {excerpt && <span>“…{excerpt}…”</span>}
    </p>
  )
}
