import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import { AppLink } from '@/components/AppLink'
import { Feedback } from '@/feedback/Feedback'
import { AccessSettings } from '@/llm/AccessSettings'
import { ABOUT_PATH } from '@/docs/AboutPage'
import { MY_COLLECTIONS_PATH } from '@/my-collections/availability'
import { useMyCollections } from '@/my-collections/use-my-collections'
import { cn } from '@/lib/utils'

/**
 * The site's one bar.
 *
 * Mounted once, in `App`, above the route switch — so it does not unmount when the
 * reader moves between the hub, the Explorer and a spoke. It replaces three bars that
 * used to claim the top of the screen: `SiteMasthead` (rendered inside each route, and
 * so remounted on every navigation), the hub's own near-duplicate `HubHeader`, and the
 * Search/Explorer pill under the hub's hero. On the Explorer and on every spoke it sat
 * directly above a second header band; that is the doubling this collapses.
 *
 * Left is the site: the wordmark home, the tagline, and the Explorer. The slash belongs
 * to the tagline rather than to the wordmark, so it hides with it — without the tagline
 * a stranded slash would read as "RAGtime / Explorer", a rule drawn between the brand
 * and a link instead of between the tagline and the link after it.
 *
 * Right is global: the docs overlay, feedback, AI access, and whose project this is. The
 * docs and access controls used to be rendered again by every page that wanted them; they
 * are state about the reader rather than about the page, so they live here once — and
 * feedback joined them for the same reason (`feedback/Feedback.tsx`).
 *
 * Between the two is the slot — {@link SiteBarActions} — which is how a route puts its
 * own controls in this bar without the bar knowing anything about them.
 *
 * It also publishes its own height as `--site-bar-h` on the document element, which is
 * how the hub sizes its first screen ("the viewport, less the bar"). Measured rather than
 * assumed, because this row's height is not one number: it is taller from `sm` (`py-3`),
 * and it *wraps* when a route puts controls in the slot at a narrow width — which is
 * exactly the case a per-breakpoint constant would get wrong, and the case where being
 * wrong costs the reader a scrollbar on a screen that was supposed to be one screen.
 */
export function SiteBar({
  onExplorer,
  onAbout = false,
  band = false,
}: {
  onExplorer: boolean
  onAbout?: boolean
  /** On the home page the bar wears the band the search sits on (`hub/hub.css`). */
  band?: boolean
}) {
  const setSlot = useContext(SlotRefContext)
  const bar = useRef<HTMLElement>(null)
  const collections = useMyCollections()

  useEffect(() => {
    const el = bar.current
    if (!el) return
    const publish = () => {
      document.documentElement.style.setProperty(
        '--site-bar-h',
        `${el.getBoundingClientRect().height}px`,
      )
    }
    publish()
    // A ResizeObserver rather than a window resize listener: the row's height
    // changes when its *contents* change — a spoke putting a long title in the
    // slot, the Explorer's two buttons arriving with a conversation — and no
    // window event fires for that. The property is left standing on unmount;
    // this bar is mounted above the router and never unmounts, and a page with
    // no bar has nothing to size against anyway.
    const ro = new ResizeObserver(publish)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <header
      ref={bar}
      className={cn('rt-hdr', band ? 'rt-hdr-band' : 'rt-hdr-paper')}
      style={{ viewTransitionName: 'site-bar' }}
    >
      {/* The bar of Mary Ford and Samara's home-page mock-up (2026-12, staging): the
          fluted mark and a two-line Jost lockup at the left; About, Recordbench,
          Feedback, the AI button and "a project of Lawfare" at the right. The Docs
          overlay and AI access left the bar for the site footer
          (`components/SiteFooter.tsx`); the route slot stays, between the two. */}
      <div className="group/bar mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-10 sm:py-[14px]">
        <AppLink to="/" aria-label="RAGtime, home" className="rt-lockup">
          <svg
            className="rt-lockup-mark"
            width="13"
            viewBox="0 0 13 22"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <g fill="currentColor">
              <rect x="0" y="0" width="2.6" height="22" />
              <rect x="5" y="0" width="2.6" height="22" />
              <rect x="10" y="0" width="2.6" height="22" />
            </g>
          </svg>
          <span className="flex flex-col items-start">
            <span className="rt-lockup-word">RAGtime</span>
            <em className="rt-lockup-tag hidden sm:block">research across government</em>
          </span>
        </AppLink>
        <div
          ref={setSlot}
          data-bar-slot
          style={{ viewTransitionName: 'bar-slot' }}
          className="flex min-w-0 flex-1 items-center gap-2 has-[button]:min-w-fit"
        />
        <nav className="rt-hnav" aria-label="Site">
          <AppLink to={ABOUT_PATH} aria-current={onAbout ? 'page' : undefined} className="rt-navl">
            About
          </AppLink>
          <a href={RECORDBENCH_URL} target="_blank" rel="noopener noreferrer" className="rt-navl">
            Recordbench
          </a>
          <span className="rt-fbk">
            <Feedback />
          </span>
          {collections.available && (
            <AppLink to={MY_COLLECTIONS_PATH} className="rt-navl hidden lg:inline">
              My collections
            </AppLink>
          )}
          {/* AI access lives in the footer, which the Explorer does not draw; the
              Explorer's own copy points "the bar above" at it, so it stays here there. */}
          {onExplorer && (
            <span className="rt-fbk">
              <AccessSettings />
            </span>
          )}
          <AppLink
            to="/explorer"
            aria-current={onExplorer ? 'page' : undefined}
            data-tour="explorer"
            className="rt-pill"
            title="Ask RAGtime's AI, in the Explorer"
          >
            <PianoKeys />
            Pianist
          </AppLink>
          <span className="hidden lg:inline">
            a project of{' '}
            <a
              href="https://www.lawfaremedia.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="rt-lawfare"
            >
              Lawfare
            </a>
          </span>
        </nav>
      </div>
    </header>
  )
}

/** Where the bar's Recordbench link goes: the bench's own front door. */
const RECORDBENCH_URL = 'https://recordbench.lawfaremedia.org'

/** The AI button's icon, from the mock-up: four keys, three of them sharps. */
function PianoKeys() {
  return (
    <svg className="rt-pill-ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        d="M2.2 5h4.4v13.2a1.3 1.3 0 0 1-1.3 1.3H3.5a1.3 1.3 0 0 1-1.3-1.3zM7.4 5h4.4v13.2a1.3 1.3 0 0 1-1.3 1.3H8.7a1.3 1.3 0 0 1-1.3-1.3zM12.6 5H17v13.2a1.3 1.3 0 0 1-1.3 1.3h-1.8a1.3 1.3 0 0 1-1.3-1.3zM17.8 5h4.4v13.2a1.3 1.3 0 0 1-1.3 1.3h-1.8a1.3 1.3 0 0 1-1.3-1.3z"
        fillOpacity=".34"
      />
      <rect x="5.55" y="5" width="2.9" height="8.6" rx=".8" />
      <rect x="10.75" y="5" width="2.9" height="8.6" rx=".8" />
      <rect x="15.95" y="5" width="2.9" height="8.6" rx=".8" />
    </svg>
  )
}

/**
 * Put something in the bar from a page that is not inside it.
 *
 * The bar is a sibling of the route, so a route cannot render into it by nesting. It
 * renders through a portal instead: the bar hands its slot element up to the provider,
 * and anything wrapped in `SiteBarActions` is rendered into that element while staying
 * where it is in the React tree — which is the whole point. The Explorer's trail toggle
 * and conversations picker are controls over conversation state that lives in
 * `ExplorerPage`; a spoke's title comes from the shell that knows which spoke it is.
 * Neither has to be lifted anywhere, and the bar stays ignorant of both.
 *
 * A portal rather than a context-held `ReactNode`: handing a node up would mean setting
 * state in an effect on every render (a new node each time, so a new render each time),
 * and the guard against that loop is more machinery than this.
 *
 * Renders nothing until the bar has mounted and reported its slot — one paint, and only
 * on first mount, since the bar never unmounts after that.
 */
export function SiteBarActions({ children }: { children: ReactNode }) {
  const slot = useContext(SlotContext)
  return slot ? createPortal(children, slot) : null
}

/**
 * Wraps the bar and the route together so the two ends of the slot can find each other.
 * `App` is the only caller.
 */
export function SiteBarSlotProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <SlotRefContext.Provider value={setSlot}>
      <SlotContext.Provider value={slot}>{children}</SlotContext.Provider>
    </SlotRefContext.Provider>
  )
}

/** The slot element, once the bar has mounted; read by `SiteBarActions`. */
const SlotContext = createContext<HTMLElement | null>(null)

/** The ref callback that reports it; read by the bar. */
const SlotRefContext = createContext<(el: HTMLElement | null) => void>(() => {})
