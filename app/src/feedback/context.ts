/**
 * What the reader was looking at, kept so a feedback note can carry it without the reader
 * having to type it.
 *
 * A note that says "the results were off" with nothing else cannot be acted on: nobody
 * can tell which question was asked, what came back, or which build answered. The page
 * already knows all of that at the moment the reader opens the panel. So every surface
 * that finishes an interaction (a search, a plan, an AI answer, an Explorer turn) leaves
 * its latest one here, and the panel attaches it to the note (`point.ts`, `reportFor`).
 *
 * Two places write here:
 *
 *   - `postUsageLog` (`lib/usage-log.ts`), which every hub and spoke interaction already
 *     calls with its question, plan, answer and cited ids. It notes the record here before
 *     its own gate, so this works on the public build, where the usage log itself is off.
 *   - The Explorer (`explorer/hooks/useExplorer.ts`), with its latest turn.
 *
 * One interaction per page, and only for that page: a context is kept with the path it
 * was noted on, and a note sent from another path carries none of it. Nothing here
 * persists, and nothing identifies the reader. What is kept is what the reader typed into
 * the page and what the page showed them.
 */

import type { Turn } from '@/explorer/model/turn.ts'

const QUESTION_LIMIT = 600
const ANSWER_LIMIT = 800
const PLAN_LIMIT = 800
const RESULT_LIMIT = 25
const TOOL_LIMIT = 8
const TOOL_INPUT_LIMIT = 300

export type PageContext = {
  /** The logical pathname this was noted on. A note from any other path ignores it. */
  path: string
  /** The usage log's surface vocabulary: a spoke slug, `hub`, `explorer`. */
  surface: string
  /** What kind of interaction: `keyword`, `ama`, `semantic_search`, an Explorer phase. */
  mode: string
  /** What the reader asked or searched for, as they typed it. */
  question: string | null
  /** The start of the answer the page showed, where there was one. */
  answer: string | null
  /** The plan or filter the page ran, as compact JSON, where there was one. */
  plan: string | null
  /** Ids (or in-app links) of the results or sources shown, first ones only. */
  results: string[]
  /** The id the worker's telemetry joins this interaction's requests by (`x-rt-interaction`). */
  interaction: string | null
  /** Tool calls the answer made, `name {input}`, for the Explorer. */
  tools: string[]
  /** How the interaction ended, where the page knows (`end_turn`, `step_cap`, an error code). */
  outcome: string | null
  /** When it was noted (ISO). */
  at: string
}

let latest: PageContext | null = null
const listeners = new Set<() => void>()

/** Keep this as the page's latest interaction. */
export function noteContext(context: PageContext): void {
  latest = context
  for (const listen of listeners) listen()
}

/** Forget it (tests; a page that wants nothing attached). */
export function clearContext(): void {
  latest = null
  for (const listen of listeners) listen()
}

/** The latest interaction, whatever page it was on. For `useSyncExternalStore`. */
export function latestContext(): PageContext | null {
  return latest
}

export function subscribeContext(listen: () => void): () => void {
  listeners.add(listen)
  return () => listeners.delete(listen)
}

/** The latest interaction if it was on this path, else nothing. */
export function contextFor(path: string, context: PageContext | null = latest): PageContext | null {
  if (context === null) return null
  return samePath(context.path, path) ? context : null
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  return norm(a) === norm(b)
}

function cut(value: string, limit: number): string {
  const flat = value.trim()
  return flat.length > limit ? flat.slice(0, limit - 1) + '…' : flat
}

function text(value: unknown, limit: number): string | null {
  return typeof value === 'string' && value.trim() ? cut(value, limit) : null
}

function compactJson(value: unknown, limit: number): string | null {
  if (value === undefined || value === null) return null
  try {
    const json = JSON.stringify(value)
    return json && json !== '{}' && json !== '[]' ? cut(json, limit) : null
  } catch {
    return null
  }
}

/**
 * Result ids out of whatever shape a surface logs them in: a list of ids, a list of
 * rows with an id, or nothing. Only the first ones; the interaction id joins the rest.
 */
export function idsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (out.length >= RESULT_LIMIT) break
    if (typeof item === 'string' || typeof item === 'number') {
      out.push(String(item))
    } else if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>
      const id = row.id ?? row.doc_id ?? row.document_id ?? row.url ?? row.ref
      if (typeof id === 'string' || typeof id === 'number') out.push(String(id))
    }
  }
  return out
}

/** The usage-log record's fields this reads. Kept structural so the two modules do not import each other. */
export type InteractionRecord = {
  interaction_id: string
  surface: string
  mode: string
  question?: string | null
  plan?: unknown
  answer_markdown?: string | null
  cited_ids?: unknown
}

/** One hub or spoke interaction, from the record the page already builds for the usage log. */
export function contextFromRecord(record: InteractionRecord, path: string, now: Date = new Date()): PageContext {
  return {
    path,
    surface: record.surface,
    mode: record.mode,
    question: text(record.question, QUESTION_LIMIT),
    answer: text(record.answer_markdown, ANSWER_LIMIT),
    plan: compactJson(record.plan, PLAN_LIMIT),
    results: idsOf(record.cited_ids),
    interaction: record.interaction_id || null,
    tools: [],
    outcome: null,
    at: now.toISOString(),
  }
}

/**
 * The Explorer's latest turn. The question is the reader's last own words (a reply to a
 * clarifying question, or the ask before an accepted brief), the answer is what the turn
 * said or asked back, and the tools are the calls it made, which are the same tools the
 * connector serves and so can be run again as they are.
 */
export function contextFromTurns(turns: Turn[], cid: string, path: string, now: Date = new Date()): PageContext | null {
  const last = turns.length ? turns[turns.length - 1] : undefined
  if (!last) return null
  const asked = [...turns].reverse().find((t) => t.promptKind !== 'accept')
  const said = last.answer || last.buffer || last.question || last.error?.message || ''
  const tools: string[] = []
  for (const round of last.rounds) {
    for (const call of round.calls) {
      if (tools.length >= TOOL_LIMIT) break
      tools.push(`${call.name} ${cut(JSON.stringify(call.input ?? {}), TOOL_INPUT_LIMIT)}`)
    }
  }
  return {
    path,
    surface: 'explorer',
    mode: `turn ${last.index}, ${last.phase}`,
    question: text(asked?.prompt, QUESTION_LIMIT),
    answer: text(said, ANSWER_LIMIT),
    plan: last.brief ? compactJson(last.brief, PLAN_LIMIT) : null,
    results: last.handoffs.slice(0, RESULT_LIMIT).map((h) => h.url),
    interaction: cid,
    tools,
    outcome: last.running ? 'still running' : (last.error?.code ?? last.stop ?? null),
    at: now.toISOString(),
  }
}

/**
 * The context as report lines, one fact a line, in the order a triager replays it: what
 * was asked, how it ran, what came back.
 */
export function contextLines(context: PageContext): string[] {
  const lines = [`Interaction: ${context.surface} ${context.mode}`]
  if (context.question) lines.push(`Question: ${context.question}`)
  if (context.plan) lines.push(`Plan: ${context.plan}`)
  for (const tool of context.tools) lines.push(`Tool: ${tool}`)
  if (context.outcome) lines.push(`Outcome: ${context.outcome}`)
  if (context.results.length) lines.push(`Results shown: ${context.results.join(', ')}`)
  if (context.answer) lines.push(`Answer shown: ${context.answer.replace(/\s+/g, ' ')}`)
  if (context.interaction) lines.push(`Interaction id: ${context.interaction}`)
  lines.push(`Interaction at: ${context.at}`)
  return lines
}
