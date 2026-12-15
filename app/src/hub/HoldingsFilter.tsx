import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type CorpusSlug } from '@lawfare/ragtime-client'
import { hubKeywordSpokes, spokeGroups } from '@/spokes/registry'
import { HoldingsSummary } from './HoldingsSummary'

/**
 * The Filter in the home page's search box, from Mary Ford and Samara's mock-up
 * (2026-12, staging): a "Holdings" sheet listing the corpora in their hub groups,
 * each group with an "All <group>" box, each corpus with its real count.
 *
 * What it chooses is the fan: the corpora a search goes to. A corpus the hub
 * shows but Search leaves out (`hubKeywordSpokes`) is listed, greyed, so the
 * sheet is the whole of RAGtime's holdings and still never offers a choice the
 * search cannot honour. An empty selection means every searchable corpus,
 * which is also what "Clear all" returns to.
 */

const SEARCHABLE = new Set<CorpusSlug>(hubKeywordSpokes.map((s) => s.slug))

export function HoldingsFilter({
  selected,
  onSave,
  onClose,
}: {
  selected: ReadonlySet<CorpusSlug>
  onSave: (next: Set<CorpusSlug>) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Set<CorpusSlug>>(() => new Set(selected))
  const panel = useRef<HTMLDivElement>(null)

  // Mounted only while open, so each opening starts its draft from what is
  // saved, and Cancel throws the draft away with the component.
  useEffect(() => {
    panel.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (slug: CorpusSlug) =>
    setDraft((d) => {
      const n = new Set(d)
      if (n.has(slug)) n.delete(slug)
      else n.add(slug)
      return n
    })

  const toggleGroup = (slugs: CorpusSlug[]) =>
    setDraft((d) => {
      const n = new Set(d)
      const all = slugs.every((s) => n.has(s))
      for (const s of slugs) {
        if (all) n.delete(s)
        else n.add(s)
      }
      return n
    })

  // Portalled to the body: the band and the bar are stacking contexts of their own
  // (view-transition names), and a sheet inside one sits under the other.
  return createPortal(
    <div
      className="rt-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="rt-holdings-title"
        tabIndex={-1}
        className="rt-modal"
      >
        <div className="rt-modal-head">
          <div>
            <h3 id="rt-holdings-title">Holdings</h3>
            <p className="rt-modal-count">
              {draft.size === 0
                ? 'Nothing selected: a search goes to every searchable holding.'
                : `${draft.size} selected.`}
            </p>
            <button type="button" className="rt-btn-outline" onClick={() => setDraft(new Set())}>
              Clear all
            </button>
          </div>
          <button type="button" className="rt-x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="rt-modal-body">
          {spokeGroups.map((group) => {
            const slugs = group.spokes.map((s) => s.slug).filter((s) => SEARCHABLE.has(s))
            const on = slugs.filter((s) => draft.has(s)).length
            const single = group.spokes.length === 1
            return (
              <div key={group.heading} className="rt-hgroup">
                {!single && (
                  <label className="rt-hrow rt-hrow-all">
                    <input
                      type="checkbox"
                      disabled={slugs.length === 0}
                      checked={slugs.length > 0 && on === slugs.length}
                      ref={(el) => {
                        if (el) el.indeterminate = on > 0 && on < slugs.length
                      }}
                      onChange={() => toggleGroup(slugs)}
                    />
                    <span>{group.heading}</span>
                  </label>
                )}
                {group.spokes.map((spoke) => {
                  const searchable = SEARCHABLE.has(spoke.slug)
                  return (
                    <label
                      key={spoke.slug}
                      className={single ? 'rt-hrow rt-hrow-all' : 'rt-hrow rt-hrow-sub'}
                      title={searchable ? undefined : 'Not in the cross-holdings search yet; open it from its own page.'}
                    >
                      <input
                        type="checkbox"
                        disabled={!searchable}
                        checked={draft.has(spoke.slug)}
                        onChange={() => toggle(spoke.slug)}
                      />
                      <span className="rt-hname">
                        {spoke.title}
                        {!searchable && <i> (own page only)</i>}
                        <span className="rt-hcount">
                          <HoldingsSummary spoke={spoke} />
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            )
          })}
        </div>
        <div className="rt-modal-foot">
          <button type="button" className="rt-btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="rt-btn-solid"
            onClick={() => {
              onSave(draft)
              onClose()
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
