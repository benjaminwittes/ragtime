import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CORPORA, type CorpusHoldings, type CorpusSpoke } from '@lawfare/ragtime-client'

import { workspaceHref } from '@/workspace/model'
import { AppLink } from '@/components/AppLink'
import { getHoldingsCached, readHoldingsSnapshot } from '@/lib/holdings-cache'
import { navigateTo, readCarryoverQuery } from '@/lib/routing'
import { spokeGroups } from '../registry'
import { browseFacts } from './corpus-browse-facts'
import './corpus-browse.css'

/**
 * The top of every corpus page: "Browse a collection" from the Lawfare mock-up.
 *
 * A sub-header row (the way back, and which group is being browsed, switchable), the
 * corpus's name large in the serif, its one-line description, its real holdings, a
 * search box scoped to this corpus, and a row of chips for the other corpora in the
 * same group. The spoke's own shell renders unchanged underneath.
 *
 * It wraps the shell rather than living inside each one, for one reason: the search box
 * has to run the spoke's *own* search, and every shell already knows how to do that from
 * a `?q=` it reads on mount (the hub → workspace carryover). So a search here writes
 * `?q=` and remounts the shell under a fresh key, and each corpus's search runs exactly
 * as it does when arriving from the hub — prefilled form, keyword and semantic panes and
 * all — with no second search path to keep in step.
 */
export function CorpusBrowse({ spoke, children }: { spoke: CorpusSpoke; children: ReactNode }) {
  const [runs, setRuns] = useState(0)

  function search(q: string) {
    navigateTo(`/corpus/${spoke.slug}?q=${encodeURIComponent(q)}`)
    setRuns((n) => n + 1)
  }

  return (
    <>
      {/* Keyed by corpus so a chip or the group switcher lands on a fresh header —
          its query, its holdings, its closed popover — not the last corpus's. */}
      <CorpusBrowseHeader key={spoke.slug} spoke={spoke} onSearch={search} />
      <Fragment key={runs}>{children}</Fragment>
    </>
  )
}

function groupOf(spoke: CorpusSpoke) {
  return spokeGroups.find((g) => g.spokes.some((s) => s.slug === spoke.slug))
}

/** The registry's short name ("EAC", "OLC"), capitalised: it is a label here. */
function shortName(slug: string, fallback: string): string {
  const name = CORPORA.find((c) => c.slug === slug)?.shortName ?? fallback
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** "All the law", "All elections": the heading, read as the end of a phrase. */
function allLabel(heading: string): string {
  return `All ${heading.charAt(0).toLowerCase()}${heading.slice(1)}`
}

function CorpusBrowseHeader({
  spoke,
  onSearch,
}: {
  spoke: CorpusSpoke
  onSearch: (q: string) => void
}) {
  const group = groupOf(spoke)
  const [holdings, setHoldings] = useState<CorpusHoldings | null>(() => readHoldingsSnapshot(spoke))
  const [query, setQuery] = useState(() => readCarryoverQuery() ?? '')

  useEffect(() => {
    let cancelled = false
    getHoldingsCached(spoke)
      .then((h) => {
        if (!cancelled) setHoldings(h)
      })
      .catch(() => {
        // Quiet: a failed fetch leaves any snapshot standing, and with none the facts
        // line is simply absent. Never a placeholder figure.
      })
    return () => {
      cancelled = true
    }
  }, [spoke])

  const facts = holdings ? browseFacts(holdings) : null

  function submit(e: FormEvent) {
    e.preventDefault()
    const q = query.trim()
    if (q) onSearch(q)
  }

  return (
    <section className="corpus-browse" aria-label={`Browse ${spoke.title}`}>
      <nav className="cb-nav" aria-label="Collections">
        <AppLink to="/" className="cb-back">
          ← All collections
        </AppLink>
        <span className="cb-lbl">Browsing</span>
        {group && <GroupSwitcher current={group.heading} />}
      </nav>

      <div className="cb-head">
        <div>
          <h1 className="cb-title">{spoke.title}</h1>
          {spoke.description && <p className="cb-desc">{spoke.description}</p>}
          {facts && (
            <p className="cb-facts">
              <b>{facts.count}</b>
              {facts.coverage && <>, {facts.coverage}</>}
            </p>
          )}
        </div>
        <form className="cb-search" role="search" onSubmit={submit}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search within ${shortName(spoke.slug, spoke.title)}…`}
            aria-label={`Search within ${spoke.title}`}
          />
          <button type="submit" aria-label="Search" disabled={!query.trim()}>
            →
          </button>
        </form>
      </div>

      {group && group.spokes.length > 1 && (
        <div className="cb-chips">
          {/* The whole group, as a workspace scoped to its corpora: type once, search them all. */}
          <AppLink to={workspaceHref('', group.spokes.map((s) => s.slug))} className="cb-chip">
            {allLabel(group.heading)}
          </AppLink>
          {group.spokes.map((s) => (
            <AppLink
              key={s.slug}
              to={`/corpus/${s.slug}`}
              className={s.slug === spoke.slug ? 'cb-chip on' : 'cb-chip'}
              aria-current={s.slug === spoke.slug ? 'page' : undefined}
            >
              {shortName(s.slug, s.title)}
            </AppLink>
          ))}
        </div>
      )}
    </section>
  )
}


/** "Agencies ▾": a popover of the groups; picking one opens its first corpus. */
function GroupSwitcher({ current }: { current: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="cb-switch" ref={ref}>
      <button
        type="button"
        className="cb-cur"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {current} <i aria-hidden>▼</i>
      </button>
      {open && (
        <div className="cb-pop">
          {spokeGroups.map((g) => {
            const first = g.spokes[0]
            if (!first) return null
            return (
              <AppLink
                key={g.heading}
                to={`/corpus/${first.slug}`}
                className={g.heading === current ? 'on' : undefined}
                onClickCapture={() => setOpen(false)}
              >
                {g.heading}
                <small>{g.spokes.length === 1 ? '1 corpus' : `${g.spokes.length} corpora`}</small>
              </AppLink>
            )
          })}
        </div>
      )}
    </div>
  )
}
