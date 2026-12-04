/**
 * Pointing at something on the page and saying what is wrong with it.
 *
 * This began as the Explorer's own widget (`explorer/model/point.ts`) and was dark there:
 * it drew only where a build named an address, and no build did. It is the whole app's
 * now, opened from the site bar, because the reader with something to report is as likely
 * to be looking at a results list as at a conversation.
 *
 * A note is not a message to the model and it does not join a conversation — a reader
 * telling us the trail is confusing is not a turn, and answering it with an answer would
 * be the wrong shape entirely. It goes to the people building this.
 *
 * Two places can receive one, and they read different shapes (`config.ts` says which this
 * build uses):
 *
 *   - **The worker's report route** (`POST /problem-reports`), the default. It was written
 *     for the connector's `report_problem` tool, so it speaks in `summary` / `observed` /
 *     `expected`; {@link reportFor} puts a reader's note into those words. It needs no
 *     credential, bounds itself per address, and answers a repeat with the report already
 *     on file.
 *   - **A capture route named at build time** (`VITE_POINT_URL`), which reads the note as
 *     it is. Recordbench's copy of this file is the same seam from a different framework
 *     (`frontend/src/lib/point.ts` there), and the wire contract they share is that
 *     route's own.
 */

import { tagHeaders, workerUrl } from '@lawfare/ragtime-client'

const QUOTE_LIMIT = 280
const PATH_DEPTH = 5
const SUMMARY_LIMIT = 200
const SUMMARY_LEAD = 'Site feedback: '
/** The report route caps `detail` at 8000 characters; stay under it so the cut is ours. */
const DETAIL_LIMIT = 7500

/**
 * The standard a note has to meet before it is sent (`assessNote`). A note somebody can
 * act on says what went wrong and what right would have looked like, and it can be
 * replayed: either the page attached the interaction it is about, or the reader gave the
 * question or search they tried. Below these, a note is refused here, in words, with the
 * reader's text kept; the worker's report route holds the same line for a client that
 * skips this one.
 */
export const MIN_BODY_WITH_CONTEXT = 10
export const MIN_BODY_WITHOUT_CONTEXT = 30
export const MIN_EXPECTED = 3
export const MIN_EXAMPLE = 3

/** The words. Components interpolate them and type none of their own. */
export const POINT = {
  open: 'Feedback',
  title: 'Send feedback',
  close: 'Close',
  pick: 'Point at something',
  picking: 'Click the thing you mean, or press Escape',
  clear: 'Forget that element',
  placeholder: 'What went wrong, or what is missing?',
  expected: 'What did you expect instead?',
  example: 'The question or search you tried',
  attached: 'Attached from this page:',
  reply: 'Email, if you want a reply (optional)',
  sentAs: 'Sent as',
  signInFirst: 'Sign in to send feedback, so we can answer you.',
  signInWhy: 'Your note is kept with the address of your account, so we can write back.',
  signInUnavailable: 'Sign-in is not available right now. Please try again later.',
  send: 'Send',
  sending: 'Sending…',
  sent: 'Thank you. Your note was sent.',
  again: 'Send another',
  empty: 'Please write a few words first.',
  thin: 'Please say a little more: what you did, and what came back.',
  noExpected: 'Please say what you expected instead, so we know what right looks like.',
  noExample: 'Please give the question or search you tried, so we can run it again.',
  tooMany: 'Too many notes right now. Please try again in a few minutes.',
  unreachable: 'That could not be sent. Please try again.',
  nature: 'This goes to the people building RAGtime, not to the AI.',
  carries:
    'Sent with your note: the address of this page, what you pointed at, your latest search or question on this page and what it showed, and the site version.',
  aboutPage: 'About this page',
} as const

/**
 * A compact, best-effort CSS path: the nearest id, else each level tagged with
 * `:nth-of-type` where its siblings share a tag, five levels at most. An anchor that
 * stops resolving leaves a note about the page, which is what the feedback spine's own
 * model says an anchor does when it degrades.
 */
export function cssPath(el: Element): string {
  const parts: string[] = []
  let node: Element | null = el
  while (node !== null && node.nodeType === 1 && parts.length < PATH_DEPTH) {
    const id = node.id ? escapeId(node.id) : null
    if (id !== null) {
      parts.unshift(`#${id}`)
      break
    }
    let part = node.tagName.toLowerCase()
    const parent: Element | null = node.parentElement
    if (parent !== null) {
      const tag = node.tagName
      const sameTag = Array.from(parent.children).filter((child) => child.tagName === tag)
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`
    }
    parts.unshift(part)
    node = parent
  }
  return parts.join(' > ')
}

function escapeId(id: string): string | null {
  const escape = (globalThis as { CSS?: { escape?: (value: string) => string } }).CSS?.escape
  if (typeof escape === 'function') return escape(id)
  return /^[A-Za-z][\w-]*$/.test(id) ? id : null
}

/** What an element says, trimmed to what is worth storing beside the selector. */
export function quoteOf(el: Element): string {
  return (el.textContent ?? '').trim().slice(0, QUOTE_LIMIT)
}

/**
 * Which surface is talking. A capture route keeps one channel per surface and refuses a
 * name it does not know, so this is a closed pair rather than the route's own path: the
 * Explorer, which is the name that route already serves, and everything else.
 */
export function surfaceFor(pathname: string): string {
  return pathname === '/explorer' || pathname.startsWith('/explorer/') ? 'explorer' : 'ragtime'
}

/**
 * Query parameters that are a credential rather than a place. A magic-link sign-in comes
 * back to the app carrying one of these, and a note filed from that page would otherwise
 * hand it to whoever reads the note.
 */
const NOT_A_PLACE = ['code', 'token', 'token_hash', 'access_token', 'refresh_token', 'apikey', 'password']

/**
 * The address a note is about: the path and the query, and never the fragment. The query
 * stays because it is usually the search itself — `?q=habeas` is the difference between
 * "the results are wrong" and a report somebody can reproduce — and the fragment goes
 * because that is where a sign-in redirect puts its tokens. `feedback` goes too: it is
 * how the panel was opened, not where the reader is.
 */
export function pageAddress(pathname: string, search: string): string {
  const params = new URLSearchParams(search)
  for (const key of NOT_A_PLACE) params.delete(key)
  params.delete('feedback')
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}

/** One note, as a capture route reads it, plus what the report route also carries. */
export type PointNote = {
  surface: string
  body: string
  route: string
  selector: string
  quote: string
  email: string
  /** What the reader expected instead. */
  expected?: string
  /** The question or search the reader tried, asked for when the page attached none. */
  example?: string
  /** The page's latest interaction, as report lines (`context.ts`, `contextLines`). */
  context?: string[]
  /** Facts about the sending page: site build, window size, time. One a line. */
  environment?: string[]
}

export function noteFor(input: {
  surface: string
  body: string
  route: string
  selector: string | null
  quote: string | null
  email?: string | null
  expected?: string | null
  example?: string | null
  context?: string[] | null
  environment?: string[] | null
}): PointNote {
  const note: PointNote = {
    surface: input.surface,
    body: input.body.trim(),
    route: input.route,
    selector: input.selector ?? '',
    quote: input.quote ?? '',
    email: (input.email ?? '').trim(),
  }
  const expected = (input.expected ?? '').trim()
  const example = (input.example ?? '').trim()
  if (expected) note.expected = expected
  if (example) note.example = example
  if (input.context?.length) note.context = input.context
  if (input.environment?.length) note.environment = input.environment
  return note
}

/** Why a note is not ready to send, or null when it is. */
export type NoteShort = 'empty' | 'thin' | 'no_expected' | 'no_example'

/**
 * Hold a note to the standard (`MIN_*` above). `attached` is whether the page can replay
 * it on its own: an interaction noted on this page, a search in the address, or an
 * element pointed at. With that, a short sentence is enough; without it, the reader is
 * asked for the example the note is about and a little more of the story.
 */
export function assessNote(draft: {
  body: string
  expected: string
  example: string
  attached: boolean
}): NoteShort | null {
  const body = draft.body.trim()
  if (!body) return 'empty'
  if (body.length < (draft.attached ? MIN_BODY_WITH_CONTEXT : MIN_BODY_WITHOUT_CONTEXT)) return 'thin'
  if (draft.expected.trim().length < MIN_EXPECTED) return 'no_expected'
  if (!draft.attached && draft.example.trim().length < MIN_EXAMPLE) return 'no_example'
  return null
}

/** The sentence for a note that is not ready. */
export function shortSaid(short: NoteShort): string {
  if (short === 'empty') return POINT.empty
  if (short === 'thin') return POINT.thin
  return short === 'no_expected' ? POINT.noExpected : POINT.noExample
}

/** Whether an address carries a search of its own: `?q=` is a query a triager can run. */
export function addressHasSearch(route: string): boolean {
  const query = route.split('?')[1]
  return !!query && !!new URLSearchParams(query).get('q')?.trim()
}

/** The commit this site was built from, short, or nothing for a local build. */
export function siteBuild(): string {
  return typeof __RT_BUILD__ === 'string' ? __RT_BUILD__ : ''
}

/** What the sending page says about itself: build, window, time. Nothing about the reader. */
export function environmentLines(input: { build: string; width: number; height: number; now: Date }): string[] {
  const lines: string[] = []
  if (input.build) lines.push(`Site build: ${input.build}`)
  if (input.width > 0 && input.height > 0) lines.push(`Window: ${input.width}x${input.height}`)
  lines.push(`Sent at: ${input.now.toISOString()}`)
  return lines
}

/** One note, as the worker's report route reads it. */
export type PointReport = {
  summary: string
  observed: string
  expected: string
  detail: string
  client: { name: string; version?: string }
}

/**
 * The same note in the report route's words: `observed` is what the reader wrote,
 * `expected` what they said right would look like. Everything about *where* and *what
 * the page showed* goes in `detail`, one fact a line, so a triager can replay it: the
 * page, what was pointed at, the example the reader gave, the page's latest interaction
 * (`context.ts`), then the site build and the time. The site build also rides as
 * `client.version`, the route's own field for it.
 *
 * `expected` used to be a fixed sentence saying nobody was asked, and a note with no
 * question, no answer and no build in it could not be reproduced. A note now has to say
 * what was expected (`assessNote`), and this only falls back to that sentence for a
 * caller that skipped the check.
 */
export function reportFor(note: PointNote): PointReport {
  const firstLine = note.body.split('\n')[0].replace(/\s+/g, ' ').trim()
  const where = [`Page: ${note.route}`, `Surface: ${note.surface}`]
  if (note.selector) where.push(`Pointed at: ${note.selector}`)
  if (note.quote) where.push(`It says: ${note.quote}`)
  if (note.example) where.push(`Example: ${note.example}`)
  if (note.email) where.push(`Reply to: ${note.email}`)
  for (const line of note.context ?? []) where.push(line)
  for (const line of note.environment ?? []) where.push(line)
  const build = (note.environment ?? []).find((l) => l.startsWith('Site build: '))?.slice('Site build: '.length)
  return {
    summary: (SUMMARY_LEAD + firstLine).slice(0, SUMMARY_LIMIT),
    observed: note.body,
    expected: note.expected || 'Not stated (sent from the site feedback form).',
    detail: where.join('\n').slice(0, DETAIL_LIMIT),
    client: build ? { name: 'ragtime-web', version: build } : { name: 'ragtime-web' },
  }
}

/**
 * The note as a named capture route reads it: its own six keys, as before, with what
 * the reader expected and the example folded into the words so that route loses neither.
 */
function noteWire(note: PointNote) {
  const extra: string[] = []
  if (note.expected) extra.push(`Expected: ${note.expected}`)
  if (note.example) extra.push(`Example: ${note.example}`)
  return {
    surface: note.surface,
    body: extra.length ? `${note.body}\n\n${extra.join('\n')}` : note.body,
    route: note.route,
    selector: note.selector,
    quote: note.quote,
    email: note.email,
  }
}

/** Which shape an address reads. */
export type PointWire = 'report' | 'note'

/** What came of one send. Four answers, and the panel says all four. */
export type PointOutcome = 'sent' | 'empty' | 'too_many' | 'unreachable'

/**
 * A send's result: an outcome, or the report route's own sentence when it refused the
 * note as below its standard (400, `code: "invalid"`). That sentence is written for the
 * person who sent it, so the panel shows it as it is.
 */
export type PointResult = PointOutcome | { refused: string }

/**
 * Post one note and say only what happened. Every failure that is not "too many" is one
 * failure: a reader cannot act on the difference between a refused origin, a dead network
 * and a 500, and a page explaining the difference would be apologising for its deployment.
 *
 * A repeat is a success. The report route answers the same words twice in a day with 200
 * and the report already on file, and a reader who pressed Send twice has been heard.
 */
export async function sendNote(
  endpoint: string,
  note: PointNote,
  wire: PointWire = 'note',
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  sessionToken: string | null = null,
): Promise<PointResult> {
  if (!note.body) return 'empty'
  try {
    // The tags go only to the worker: the console joins a report to the interaction it
    // came from by `x-rt-interaction`, and an external capture route (`VITE_POINT_URL`)
    // has not allowed the headers and would refuse the preflight. The reader's session
    // goes the same way and for a stronger reason: it is a credential, and only the worker
    // that issued it may see it. The worker verifies it and puts the account on the report,
    // which is how a note gets answered (ten days of anonymous feedback could not be).
    const toWorker = endpoint.startsWith(workerUrl())
    const headers: Record<string, string> = { ...(toWorker ? tagHeaders() : {}), 'content-type': 'application/json' }
    if (toWorker && sessionToken) headers.authorization = `Bearer ${sessionToken}`
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(wire === 'report' ? reportFor(note) : noteWire(note)),
    })
    if (response.ok) return 'sent'
    if (response.status === 429) return 'too_many'
    if (response.status === 400 && wire === 'report') {
      const refused = await refusalOf(response)
      if (refused) return { refused }
    }
    return 'unreachable'
  } catch {
    return 'unreachable'
  }
}

/** The report route's sentence for a note it held below its standard, or null. */
async function refusalOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { message?: unknown; code?: unknown } }
    const message = body?.error?.message
    if (body?.error?.code !== 'invalid' || typeof message !== 'string' || !message.trim()) return null
    return message.replace(/^Problem report:\s*/, '').trim()
  } catch {
    return null
  }
}

/** The sentence for an outcome that is not success. */
export function outcomeSaid(outcome: Exclude<PointOutcome, 'sent'>): string {
  if (outcome === 'empty') return POINT.empty
  return outcome === 'too_many' ? POINT.tooMany : POINT.unreachable
}

/**
 * Whether this page was opened by a link that asks for the panel: `?feedback` with any
 * value but `0`. It is how a link in a message ("tell us here") lands a reader with the
 * panel already open instead of with directions to a button.
 */
export function feedbackRequested(search: string): boolean {
  const value = new URLSearchParams(search).get('feedback')
  return value !== null && value !== '0'
}
