import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react'
import {
  corpusLongLabel,
  corpusShortLabel,
  links,
  runHubKeyword,
  type CorpusSlug,
  type HubCorpusSlug,
  type HubKeywordResponse,
} from '@lawfare/ragtime-client'
import { hubKeywordSpokes } from '@/spokes/registry'
import { HUB_SEARCH, hubWantsFallback, withHubFallbackFrom } from '@/lib/box-fallback'
import { downloadCsv, fileSlug } from '@/lib/export-csv'
import { openSave, saveMessage, type SaveItem, type SaveOutcome } from '@/lib/recordbench-save'
import { navigateTo, toHref } from '@/lib/routing'
import {
  flattenResponse,
  narrowRows,
  parseWorkspaceSearch,
  sourcesOf,
  workspaceHref,
  yearSpan,
  type WorkspaceRow,
} from './model'
import './workspace.css'

/**
 * "Inside a workspace" — screen 2 of the Lawfare mock-up (Mary Ford and Samara).
 *
 * One search box over the hub's cross-corpus keyword fan (`runHubKeyword`, the
 * same call the hub makes), the answer laid out in three panes: the results as
 * one list, a viewer for the selected one, and a narrowing pane built from the
 * corpora the answer actually holds, with their real totals and a year range.
 *
 * The URL is the state: `/workspace?q=…&corpora=a,b` (see `model.ts`). A search
 * from the box pushes a new entry, so Back walks back through earlier searches.
 */

/** Everything the hub searches; `?corpora=` may only narrow it. */
const ALL_CORPORA: HubCorpusSlug[] = hubKeywordSpokes.map((s) => s.slug as HubCorpusSlug)

const NAME_KEY = 'ragtime.workspace.name'

function readName(): string {
  try {
    return window.localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

function writeName(name: string) {
  try {
    if (name) window.localStorage.setItem(NAME_KEY, name)
    else window.localStorage.removeItem(NAME_KEY)
  } catch {
    // A blocked store only means the name is not remembered.
  }
}

function subscribeLocation(cb: () => void) {
  window.addEventListener('popstate', cb)
  return () => window.removeEventListener('popstate', cb)
}

function useLocationSearch(): string {
  return useSyncExternalStore(subscribeLocation, () => window.location.search)
}

function shortLabel(corpus: HubCorpusSlug): string {
  return corpusShortLabel(corpus as CorpusSlug)
}

function rowKey(r: WorkspaceRow): string {
  return `${r.corpus}/${r.id}`
}

/** The app's own page for a document — the spoke's detail sheet — or null. */
function documentPath(r: WorkspaceRow): string | null {
  try {
    return links.document({ slug: r.corpus, id: r.id })
  } catch {
    return null
  }
}

function plainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey
}

export function WorkspacePage() {
  const search = useLocationSearch()
  const params = useMemo(() => parseWorkspaceSearch(search, ALL_CORPORA), [search])
  const corporaKey = params.corpora?.join(',') ?? ''

  const [input, setInput] = useState(params.q)
  const [name, setName] = useState(readName)
  const [nameDraft, setNameDraft] = useState(name)

  // What the URL asks for, and what has come back. Loading is the gap between
  // the two, so the effect below only starts work and every state write lands
  // in a callback when the answer arrives.
  const [nonce, setNonce] = useState(0)
  const wanted = params.q ? `${nonce}|${corporaKey}|${params.q}` : ''
  const [answer, setAnswer] = useState<{
    key: string
    q: string
    response: HubKeywordResponse | null
    error: string | null
  }>({ key: '', q: '', response: null, error: null })
  const [fallbackFor, setFallbackFor] = useState<string | null>(null)
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set())
  const [years, setYears] = useState<[number, number] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [blocked, setBlocked] = useState(false)
  const seq = useRef(0)

  const current_ = answer.key === wanted ? answer : null
  const loading = wanted !== '' && current_ === null
  const response = current_?.response ?? null
  const error = current_?.error ?? null
  const answeredQ = current_?.q ?? ''
  const fallbackLoading = fallbackFor !== null && fallbackFor === wanted

  // The URL drives the search: on arrival, on a submit, and on Back/Forward.
  useEffect(() => {
    if (!wanted) return
    const mine = ++seq.current
    const q = params.q
    const fan = corporaKey ? (corporaKey.split(',') as HubCorpusSlug[]) : ALL_CORPORA
    const settle = (response: HubKeywordResponse | null, error: string | null) => {
      setAnswer({ key: wanted, q, response, error })
      setExcluded(new Set())
      setYears(null)
      setSelected(null)
    }
    runHubKeyword(q, fan).then(
      (first) => {
        if (mine !== seq.current) return
        settle(first, null)
        if (!hubWantsFallback(first)) return
        setFallbackFor(wanted)
        runHubKeyword(q, fan, HUB_SEARCH)
          .then((second) => {
            if (mine === seq.current) setAnswer({ key: wanted, q, response: withHubFallbackFrom(first, second), error: null })
          })
          // Best-effort: the keyword answer already stands.
          .catch(() => {})
          .finally(() => {
            if (mine === seq.current) setFallbackFor(null)
          })
      },
      (err: unknown) => {
        if (mine !== seq.current) return
        settle(null, err instanceof Error ? err.message : String(err))
      },
    )
  }, [wanted, params.q, corporaKey])

  // Keep the box in step when the URL changes under it (Back/Forward).
  const [lastQ, setLastQ] = useState(params.q)
  if (lastQ !== params.q) {
    setLastQ(params.q)
    setInput(params.q)
  }

  function submit() {
    const q = input.trim()
    if (!q) return
    const href = workspaceHref(q, params.corpora)
    if (href === workspaceHref(params.q, params.corpora)) setNonce((n) => n + 1)
    else navigateTo(href)
  }

  function commitName() {
    const n = nameDraft.trim().slice(0, 60)
    setName(n)
    setNameDraft(n)
    writeName(n)
  }

  const rows = useMemo(() => (response ? flattenResponse(response) : []), [response])
  const sources = useMemo(() => (response ? sourcesOf(response) : []), [response])
  const span = useMemo(() => yearSpan(rows), [rows])
  const visible = useMemo(() => narrowRows(rows, excluded, years), [rows, excluded, years])
  const current = visible.find((r) => rowKey(r) === selected) ?? visible[0] ?? null
  const range: [number, number] | null = span ? (years ?? span) : null
  const total = sources.reduce((n, s) => n + s.count, 0)
  const failed = response
    ? Object.entries(response.per_corpus).filter(([, b]) => b?.error).map(([c]) => c as HubCorpusSlug)
    : []

  function save(outcome: SaveOutcome, items: readonly SaveItem[], label: string | null) {
    const message = saveMessage(outcome, items, label)
    if (!message) return
    setBlocked(!openSave(message))
  }

  function toItems(list: readonly WorkspaceRow[]): SaveItem[] {
    return list.map((r) => ({ corpus: r.corpus, id: r.id, title: r.title }))
  }

  function downloadAll() {
    if (visible.length === 0) return
    downloadCsv<WorkspaceRow>(`ragtime-workspace-${fileSlug(name || answeredQ)}.csv`, {
      title: `RAGtime — workspace${name ? `: ${name}` : ''}`,
      meta: [
        { key: 'query', value: answeredQ },
        { key: 'sources', value: sources.filter((s) => !excluded.has(s.corpus)).map((s) => `${shortLabel(s.corpus)} (${s.count})`).join('; ') },
        { key: 'years', value: years ? `${years[0]}–${years[1]}` : null },
        { key: 'note', value: 'The rows shown in the workspace: the top matches from each source, not every match.' },
      ],
      columns: [
        { header: 'source', value: (r) => shortLabel(r.corpus) },
        { header: 'corpus', value: (r) => r.corpus },
        { header: 'id', value: (r) => r.id },
        { header: 'title', value: (r) => r.title },
        { header: 'context', value: (r) => r.context },
        { header: 'date', value: (r) => r.date },
        { header: 'match', value: (r) => (r.closest ? 'closest (hybrid)' : 'keyword') },
        { header: 'citation', value: (r) => `rt://${r.corpus}/${r.id}` },
        { header: 'url', value: (r) => { const p = documentPath(r); return p ? window.location.origin + toHref(p) : '' } },
      ],
      rows: visible,
    })
  }

  function toggleSource(corpus: string) {
    setExcluded((prev) => {
      const next = new Set(prev)
      if (next.has(corpus)) next.delete(corpus)
      else next.add(corpus)
      return next
    })
  }

  function setYear(which: 0 | 1, value: number) {
    if (!span) return
    const [a, b] = range ?? span
    const next: [number, number] = which === 0 ? [Math.min(value, b), b] : [a, Math.max(value, a)]
    setYears(next[0] === span[0] && next[1] === span[1] ? null : next)
  }

  const explorerHref = '/explorer' + (input.trim() ? `?q=${encodeURIComponent(input.trim())}` : '')
  const openPath = current ? documentPath(current) : null
  const spanWidth = span ? Math.max(1, span[1] - span[0]) : 1

  return (
    <main className="ws-page" data-testid="workspace">
      <div className="ws-top">
        <div className="ws-name">
          <label htmlFor="ws-name-in" className="ws-name-label">
            {name || 'Name your workspace'}
          </label>
          <span className="ws-name-wrap">
            <input
              id="ws-name-in"
              type="text"
              maxLength={60}
              autoComplete="off"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              onBlur={commitName}
            />
            <button
              type="button"
              className="ws-name-go"
              title="Press Enter or click"
              aria-label="Save workspace name"
              onMouseDown={(e) => {
                e.preventDefault()
                commitName()
              }}
            >
              →
            </button>
          </span>
        </div>
        <nav className="ws-toplinks">
          <a
            href={toHref(explorerHref)}
            className="ws-jask"
            onClick={(e) => {
              if (!plainClick(e)) return
              e.preventDefault()
              navigateTo(explorerHref)
            }}
          >
            <PianoKeys /> Work with Pianist
          </a>
          <a
            href={toHref('/')}
            className="ws-home"
            onClick={(e) => {
              if (!plainClick(e)) return
              e.preventDefault()
              navigateTo('/')
            }}
          >
            ← Home
          </a>
        </nav>
      </div>

      <h1 className="ws-h1">Search your workspace.</h1>
      <form
        className="ws-sbox"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <input
          type="search"
          aria-label="Search within this workspace"
          placeholder="Search within this workspace…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="ws-go" aria-label="Search" disabled={!input.trim() || loading}>
          →
        </button>
      </form>
      {params.corpora && (
        <p className="ws-scope">
          Searching {params.corpora.map((c) => shortLabel(c)).join(', ')}.{' '}
          <a
            href={toHref(workspaceHref(params.q))}
            onClick={(e) => {
              if (!plainClick(e)) return
              e.preventDefault()
              navigateTo(workspaceHref(params.q))
            }}
          >
            Search everything
          </a>
        </p>
      )}

      <div className="ws-grid" aria-busy={loading}>
        <section className="ws-results" aria-label="Results">
          <div className="ws-pane-h">
            Results
            {response && !loading && (
              <span className="ws-count">
                {visible.length} shown{total > 0 ? ` · ${total.toLocaleString()} total` : ''}
              </span>
            )}
          </div>
          <div className="ws-actions">
            <button
              type="button"
              disabled={visible.length === 0}
              onClick={() => save('list', toItems(visible), name || answeredQ)}
              title="Open Recordbench to save these documents into an investigation, as one folder"
            >
              + Add all to Recordbench
            </button>
            <button type="button" disabled={visible.length === 0} onClick={downloadAll} title="Download these results as CSV">
              ↓ Download all
            </button>
          </div>
          {blocked && (
            <p className="ws-note ws-warn" role="status">
              The browser blocked the new window. Allow pop-ups for this site and try again.
            </p>
          )}
          {loading && <p className="ws-note">Searching…</p>}
          {error && <p className="ws-note ws-warn">Search failed: {error}</p>}
          {!loading && !error && !response && <p className="ws-note">Type a search above to fill this workspace.</p>}
          {!loading && response && rows.length === 0 && (
            <p className="ws-note">{fallbackLoading ? 'No document holds every word. Looking for the closest matches…' : 'No matches.'}</p>
          )}
          {!loading && rows.length > 0 && visible.length === 0 && (
            <p className="ws-note">Nothing left after narrowing. Clear the filters to see the results again.</p>
          )}
          <ol className="ws-list">
            {!loading &&
              visible.map((r) => {
                const key = rowKey(r)
                const on = current != null && rowKey(current) === key
                return (
                  <li key={key}>
                    <button type="button" className={on ? 'ws-r sel' : 'ws-r'} aria-pressed={on} onClick={() => setSelected(key)}>
                      <span className="ws-tag">{shortLabel(r.corpus)}</span>
                      <span className="ws-t">{r.title}</span>
                      <span className="ws-m">
                        {[r.year, r.context, r.closest ? 'closest match' : null].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  </li>
                )
              })}
          </ol>
          {failed.length > 0 && !loading && (
            <p className="ws-note ws-warn">Not searched (the source failed): {failed.map(shortLabel).join(', ')}.</p>
          )}
        </section>

        <section className="ws-viewer" aria-label="Document viewer">
          <div className="ws-pane-h">Document viewer</div>
          {current ? (
            <>
              <div className="ws-vhead">
                <span className="ws-tag">{shortLabel(current.corpus)}</span>
                <b className="ws-vt">{current.title}</b>
              </div>
              <p className="ws-vmeta">
                {[corpusLongLabel(current.corpus as CorpusSlug), current.context, current.date].filter(Boolean).join(' · ')}
              </p>
              <p className="ws-vtext">
                {current.snippet ??
                  'Search returns each document’s title, source and date. Open the document to read it in full.'}
              </p>
              <div className="ws-vbtns">
                <button type="button" className="ws-ask" onClick={() => save('document', toItems([current]), null)}>
                  + Recordbench
                </button>
                {openPath && (
                  <a
                    className="ws-ask"
                    href={toHref(openPath)}
                    onClick={(e) => {
                      if (!plainClick(e)) return
                      e.preventDefault()
                      navigateTo(openPath)
                    }}
                  >
                    Open
                  </a>
                )}
              </div>
            </>
          ) : (
            <p className="ws-note">Select a result to read it here.</p>
          )}
        </section>

        <div className="ws-narcol">
          <section className="ws-narrow" aria-label="Narrow results">
            <div className="ws-narrow-h">
              <span>Narrow results</span>
              <button
                type="button"
                className="ws-clear"
                onClick={() => {
                  setExcluded(new Set())
                  setYears(null)
                }}
              >
                Clear
              </button>
            </div>
            {sources.length === 0 && <p className="ws-note">Sources appear here after a search.</p>}
            {sources.map((s) => {
              const on = !excluded.has(s.corpus)
              return (
                <label key={s.corpus} className="ws-row" title={corpusLongLabel(s.corpus as CorpusSlug)}>
                  <input type="checkbox" checked={on} onChange={() => toggleSource(s.corpus)} />
                  <span className={on ? 'ws-cb on' : 'ws-cb'} aria-hidden />
                  <span className="ws-nm">{shortLabel(s.corpus)}</span>
                  <span className="ws-ct" title={s.closest ? 'closest matches' : 'total matches'}>
                    {s.count.toLocaleString()}
                  </span>
                </label>
              )
            })}
            {span && range && (
              <>
                <div className="ws-yrh">
                  <span>Years</span>
                  <span className="ws-yrlbl">
                    {range[0]} – {range[1]}
                  </span>
                </div>
                <div className="ws-yr">
                  <div className="ws-yt" />
                  <div
                    className="ws-yf"
                    style={{
                      left: `${((range[0] - span[0]) / spanWidth) * 100}%`,
                      width: `${((range[1] - range[0]) / spanWidth) * 100}%`,
                    }}
                  />
                  <input
                    type="range"
                    min={span[0]}
                    max={span[1]}
                    value={range[0]}
                    aria-label="From year"
                    onChange={(e) => setYear(0, Number(e.target.value))}
                  />
                  <input
                    type="range"
                    min={span[0]}
                    max={span[1]}
                    value={range[1]}
                    aria-label="To year"
                    onChange={(e) => setYear(1, Number(e.target.value))}
                  />
                </div>
                <p className="ws-hint">Undated results stay in.</p>
              </>
            )}
          </section>
          <button
            type="button"
            className="ws-move"
            disabled={visible.length === 0}
            onClick={() => save('list', toItems(visible), name || answeredQ)}
          >
            Move workspace to Recordbench →
          </button>
        </div>
      </div>
    </main>
  )
}

/** The mock-up's piano-keys mark for Pianist. */
function PianoKeys() {
  return (
    <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden className="ws-keys">
      <rect x="0.5" y="0.5" width="13" height="11" fill="none" stroke="currentColor" />
      <rect x="3" y="0.5" width="1.6" height="7" fill="currentColor" />
      <rect x="6.2" y="0.5" width="1.6" height="7" fill="currentColor" />
      <rect x="9.4" y="0.5" width="1.6" height="7" fill="currentColor" />
    </svg>
  )
}
