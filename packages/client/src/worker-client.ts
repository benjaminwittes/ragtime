/**
 * Worker client — typed wrappers for the Cloudflare Worker's /corpus/* endpoints.
 *
 * The Worker (ragtimeproxy) is the corpus query path's server-side surface;
 * /corpus/* endpoints query the corpus Supabase project. The free-tier read
 * endpoints are public + IP rate-limited; AI endpoints take the user's BYOK
 * (or, eventually, a Lawfare session JWT) in the request body.
 *
 * v1 wired endpoints:
 *  - POST /corpus/facets — corpus counts + court / judge / collection lists
 *  - POST /corpus/filter — manual filter execution against the cases table
 *  - POST /corpus/sql    — AI writes SQL from a natural-language prompt
 *  - POST /corpus/entries — docket entries for one case (case-detail panel)
 *
 * WORKER URL: `workerUrl()` from ./config.ts — set by `createClient({ baseUrl })`
 * or `configureWorkerClient`, production by default.
 *
 * Lifted from the public frontend's `app/src/lib/worker-client.ts`
 * (ragtime-dev#168) and, for a while, a twin of it — the two differed only in
 * those imports and this URL read. The frontend's copy is deleted; this is the
 * one, and the app imports it like any other consumer.
 */

import {
  type AuthArg,
  authBody,
  authCredentialBody,
  authHeaders,
} from './auth-arg.ts'
import type { CorpusSlug } from './corpus-types.ts'

import { workerFetch, workerUrl } from './config.ts'

/* ----------------------------------------------------------------------------
 * /corpus/hub/keyword (PR 4u) — free cross-corpus keyword search
 *
 * Brief #1's headline free surface. Five parallel FTS queries (one per
 * corpus) returning a top-K display set + total count per corpus. No
 * auth; IP-rate-limited.
 *
 * Per-corpus failures don't fail the whole request — the corpus's slot
 * carries an `error` string and other corpora's results still render.
 * ------------------------------------------------------------------------- */

/**
 * Corpora addressable on the hub surfaces. Superset of the spoke slugs:
 * "clemency" is a semantic corpus in its own right (chunks keyed on
 * pardon_id) but has no spoke of its own — it lives inside the Presidential
 * spoke, so hub handoffs for it route there.
 */
export type HubCorpusSlug = CorpusSlug | 'clemency'

/** Where a U.S. Code search matched. A note or a source credit is printed with
 *  a section and is not the words of the statute. */
export type MatchedIn = 'text' | 'notes' | 'source_credit'

/** How many sections matched in each place, each section counted once: `notes`
 *  and `source_credit` are the ones that matched there and not in the text. */
export type MatchCounts = Record<MatchedIn, number>

/** What a search row carries when the worker also read the notes. */
export type NotesSearchRow = {
  matched_in?: MatchedIn
  /** The passage that matched outside the text. The worker cuts one for the
   *  first rows of each kind only. */
  excerpt?: string
}

/** What a U.S. Code search reply carries when the worker's notes index is on.
 *  All absent when it is off. `count` and the rows then cover every place
 *  searched, the text's matches first. */
export type NotesSearchReply = {
  match_counts?: MatchCounts
  searched_in?: MatchedIn[]
  /** The notes index is on and did not answer: the text alone was searched. */
  notes_not_searched?: boolean
  /** The same account as a sentence, for API callers. */
  note?: string
}

export type HubKeywordResultItem = NotesSearchRow & {
  /** Corpus-native primary key, serialized as text so JS doesn't lose
   *  precision on bigint litigation cl_ids. The detail-sheet open path
   *  parses it back to a number. */
  id: string
  /** Display title — citation for USC/CFR, document title for OLC/FRUS,
   *  case name for litigation. Falls back to "(no title)" server-side. */
  title: string
  /** Secondary line — court code for litigation, source for OLC,
   *  place_name for FRUS, title_name for USC/CFR. Null when absent. */
  context: string | null
  /** YYYY-MM-DD where applicable. Null for USC (release-point only). */
  date: string | null
}

export type HubKeywordCorpusBlock = NotesSearchReply & {
  /** Total matching items across the corpus. May exceed results.length. */
  count: number
  /** Top-K display rows (K = 5 server-side). */
  results: HubKeywordResultItem[]
  /** Set when this corpus's query failed — other corpora still rendered. */
  error?: string
  /** Present only when the request asked for it (`runHubKeyword`'s
   *  `fallback`) and Search found nothing in any corpus it asked: hybrid
   *  search's results for the same words, beside this corpus's empty keyword
   *  answer, in the shape a corpus search box's fallback takes. Never on
   *  litigation, which has no meaning search. */
  fallback?: BoxFallback
}

export type HubKeywordResponse = {
  query: string
  /** How the worker read `query` under the keyword grammar (words required,
   *  "phrases", -exclusions, uppercase OR), in that grammar's own form:
   *  `"war powers" (aumf OR authorization) -iraq`. Empty when no required
   *  term survived. Absent from a worker that predates the grammar. */
  interpreted?: string
  per_corpus: Partial<Record<HubCorpusSlug, HubKeywordCorpusBlock>>
}

/**
 * What every corpus search-box reply carries besides its rows: how the worker
 * read the box's text (`fields.search`; `fields.q` on lawfare), the same
 * `interpreted` field HubKeywordResponse reports. Present only when the box
 * had text; "" when nothing was left to search. Absent from litigation's
 * /corpus/filter and from a worker that predates the field.
 */
export type SearchBoxReply = {
  interpreted?: string
  /** Present only when the request asked for it (`SearchBoxOptions.fallback`)
   *  and the keyword answer came back empty for a bare word search. The
   *  keyword answer is left as it was (`ids: []`, `count: 0`); these are the
   *  hybrid search's results for the same words, in the shape
   *  /corpus/semantic-search returns. */
  fallback?: BoxFallback
}

/** What a corpus page's search box may ask the filter route to fall back to
 *  when keyword search finds nothing. Only hybrid search today. */
export type BoxFallbackMode = 'hybrid'

/** The fallback beside an empty keyword answer. `error` (with empty
 *  `results`) means hybrid search was asked and gave no answer. */
export type BoxFallback = {
  mode: BoxFallbackMode
  because: 'no_keyword_match'
  results: SemanticSearchRow[]
  branches?: SemanticSearchResult['branches']
  error?: string
}

/** Options a corpus page's search box sends with its filter request. Other
 *  callers (the record gatherer, scripts) leave them off and keep the strict
 *  keyword answer. */
export type SearchBoxOptions = {
  /** Ask for hybrid search's results when no document holds every word. */
  fallback?: BoxFallbackMode
}

/** The filter request body: `{ fields }`, plus `fallback` only when asked. */
function searchBoxBody(fields: unknown, opts?: SearchBoxOptions): string {
  return JSON.stringify(opts?.fallback ? { fields, fallback: opts.fallback } : { fields })
}

export async function runHubKeyword(
  query: string,
  corpora?: readonly HubCorpusSlug[],
  opts?: SearchBoxOptions,
): Promise<HubKeywordResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/hub/keyword`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query,
      ...(corpora && corpora.length > 0 ? { corpora } : {}),
      ...(opts?.fallback ? { fallback: opts.fallback } : {}),
    }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/hub/keyword failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as HubKeywordResponse
}

/* ----------------------------------------------------------------------------
 * /corpus/hub/ama/{plan,execute} (features stream #3, step 3) — cross-corpus
 * semantic Hub AMA.
 *
 * The semantic counterpart to /corpus/hub/keyword. Because every corpus lives
 * in one embedding space, cosine similarity is comparable ACROSS corpora, so
 * the hub returns a single unified cross-corpus ranking (the keyword hub can
 * only group, never merge). Two-call free-base / paid-report split, mirroring
 * the spoke plan/execute:
 *
 *   plan    — FREE + IP-rate-limited. Embeds the question once, fans
 *             semantic_search across the embedded corpora, returns the unified
 *             ranking (+ per-corpus groups + routing counts) and a one-shot
 *             token. No model call.
 *   execute — AUTH-GATED + CHARGED. Synthesizes a cited, grouped-by-corpus
 *             report (research-librarian voice) over exactly the passages the
 *             plan surfaced; sources are filtered to the supplied set so the
 *             model can't cite anything the user didn't see.
 *
 * `output_mode` classifies the question shape server-side: "question" warrants
 * a synthesized report; "lookup" is a bare term that should show docs only.
 * ------------------------------------------------------------------------- */

/** One responsive document in the unified cross-corpus ranking. */
export type HubAmaResultItem = {
  corpus: HubCorpusSlug
  /** Corpus-native PK, serialized as text (bigint-safe). */
  id: string
  /** Cosine similarity in [0,1] — comparable across corpora. */
  similarity: number
  title: string
  context: string | null
  date: string | null
  /** Leading passage text (≤320 chars server-side). */
  snippet: string | null
}

/** Per-corpus group — the same items, bucketed by corpus for grouped display
 *  and the routing/handoff chips. `error` is set (with empty items) when that
 *  corpus's retrieval branch failed; other corpora still return. */
export type HubAmaGroup = {
  corpus: HubCorpusSlug
  count: number
  error: string | null
  items: HubAmaResultItem[]
}

export type HubAmaPlanResponse = {
  /** One-shot token the execute leg synthesizes over (KV TTL ~15 min). */
  token: string
  question: string
  /** "question" → a report is warranted; "lookup" → show docs only. */
  output_mode: 'question' | 'lookup'
  groups: HubAmaGroup[]
  /** The unified cross-corpus ranking (the free base layer). */
  results: HubAmaResultItem[]
  /** Count of responsive docs per corpus, for the handoff chips. */
  routing: Partial<Record<HubCorpusSlug, number>>
}

export type HubAmaSource = { corpus: HubCorpusSlug; id: string }

/** Which machinery the worker's query-type router dispatched to (brief #1 §3a). */
export type HubAmaBranch = 'synthesis' | 'count' | 'honesty'

/** Confidence-gated single-corpus routing hint — offered, never forced. */
export type HubAmaHandoff = { corpus: HubCorpusSlug; reason: string | null }

/**
 * One executed branch-B query: the dual-output invariant means an aggregate
 * answer always ships its queries, row counts, and the counted rows.
 */
export type HubAmaCountQuery = {
  label: string
  sql: string
  total_rows: number
  was_truncated: boolean
  error: string | null
  rows: Record<string, unknown>[]
}

export type HubAmaReport = {
  /** The cited answer, Markdown. */
  answer_markdown: string
  /** Every passage the model cited — filtered server-side to the plan set. */
  sources: HubAmaSource[]
  /** Gaps / caveats / contested points the model flagged. */
  candor_notes: string[]
  /** Router fields — absent from pre-router worker responses (optional for
   *  deploy-order safety; treat absence as 'synthesis' with no extras). */
  branch?: HubAmaBranch
  handoff?: HubAmaHandoff | null
  queries?: HubAmaCountQuery[] | null
  approach_summary?: string | null
  _cost_cents?: number
  _balance_cents?: number
}

/** Thrown by hubAmaExecute on a non-2xx; `code` carries the Worker's error
 *  code (e.g. "plan_expired" on a 410) so the UI can offer a re-run. */
export class HubAmaError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'HubAmaError'
    this.status = status
    this.code = code
  }
}

/** FREE: embed + cross-corpus retrieve. No auth. Optional `corpora` narrows
 *  the span (unknown/unembedded slugs are dropped server-side). */
export async function hubAmaPlan(
  question: string,
  corpora?: readonly HubCorpusSlug[],
): Promise<HubAmaPlanResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/hub/ama/plan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      question,
      ...(corpora && corpora.length > 0 ? { corpora } : {}),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new HubAmaError(
      body.error?.message ?? `/corpus/hub/ama/plan failed (${r.status})`,
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as HubAmaPlanResponse
}

/** CHARGED: synthesize the cited report over a plan token. The plan fixed the
 *  responsive set; only the token + auth credential travel here. */
export async function hubAmaExecute(
  token: string,
  auth: AuthArg,
): Promise<HubAmaReport> {
  const r = await workerFetch(`${workerUrl()}/corpus/hub/ama/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      token,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new HubAmaError(
      body.error?.message ?? `Report failed (${r.status})`,
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as HubAmaReport
}

/* ----------------------------------------------------------------------------
 * /corpus/facets
 * ------------------------------------------------------------------------- */

/** A curated litigation collection: a named list of dockets kept by the
 *  project (membership and per-case curated attributes), whose cases are
 *  read live from CourtListener. */
export type CollectionRef = {
  slug: string
  name: string
  description?: string | null
  case_count?: number
}

/** Litigation is served live from CourtListener (federate-api), so the facets
 *  are CourtListener's: the court list is its federal court table, and
 *  `case_count` its docket count over those courts — null when the count probe
 *  failed. `entry_count` and `last_synced` are null: there is no mirror and no
 *  sync. `judges` is empty — there is no judge pick-list upstream (the filter
 *  matches a judge by name, one or several). `collections` is the project's own curation;
 *  `collections_unavailable` is true when it could not be read. */
export type CorpusFacets = {
  case_count: number | null
  entry_count: number | null
  court_count: number
  /** YYYY-MM-DD, or null for a live corpus with nothing to sync. */
  last_synced: string | null
  /** Court codes for the courts checkbox list. */
  courts: string[]
  /** Judge names for a pick-list; empty when the corpus has none. */
  judges: string[]
  collections: CollectionRef[]
  collections_unavailable?: boolean
}

export async function fetchCorpusFacets(): Promise<CorpusFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) throw await corpusError(r, '/corpus/facets')
  return (await r.json()) as CorpusFacets
}

/* ----------------------------------------------------------------------------
 * /corpus/filter
 * ------------------------------------------------------------------------- */

/**
 * Filter fields the Worker accepts. Mirrors `buildFilterWhere` in
 * worker/index.js (filter contract derived from there). Empty / undefined
 * fields are dropped.
 */
export type FilterFields = {
  /** Full-text search over docket_entries.fts (websearch_to_tsquery). */
  search?: string
  /** ILIKE-substring match on cases.case_name. */
  name?: string
  /** Selected court codes. Ignored if allCourts is true. */
  courts?: string[]
  /** Shortcut: include all courts (skips the courts predicate entirely). */
  allCourts?: boolean
  /** The assigned judge, matched by name: one name, or a list of names any of which matches. */
  judge?: string | string[]
  /** One of cv / cr / mj / mc (civil / criminal / magistrate / misc). */
  caseType?: 'cv' | 'cr' | 'mj' | 'mc'
  /** Collection slug (from facets `collections`). The Worker resolves it to
   *  the collection's dockets and ANDs it with every other field; under
   *  "all courts" it searches every court a member was filed in. */
  collection?: string
  /** ILIKE on cause or nature_of_suit (either match counts). */
  cause?: string
  /** ISO YYYY-MM-DD lower bound on date_filed. */
  from?: string
  /** ISO YYYY-MM-DD upper bound on date_filed. */
  to?: string
}

/** Scope object for stacking filter on top of a prior page's id-set. v1 we
 *  send an empty scope — the stack runtime that uses scope.cl_ids /
 *  scope.scope_sql lands in a later PR. */
export type FilterScope = Record<string, unknown>

/** One row in `display_rows` — mirrors the Worker's SQL_DISPLAY_COLS. */
export type CaseDisplayRow = {
  cl_id: number
  docket_number: string | null
  case_name: string | null
  date_filed: string | null
  date_terminated: string | null
  judge: string | null
  cause: string | null
  nature_of_suit: string | null
  plaintiff: string | null
  defendant: string | null
  entry_count: number | null
  cl_url: string | null
  court: string | null
}

export type FilterResult = {
  /** Exactly the rows returned — never the whole match set. */
  cl_ids: number[]
  display_rows: CaseDisplayRow[]
  /** CourtListener's true total; exceeds `cl_ids.length` when more pages
   *  remain. */
  count: number
  /** Opaque cursor for the next rows: POST the same fields with `cursor`.
   *  Null (or absent) when the match set is exhausted. */
  next_cursor?: string | null
  /** Keyword-match snippets for the returned rows, keyed by cl_id. Present
   *  for keyword filters; saves the /corpus/snippets round trip. */
  snippets?: Record<string, string>
  /** How the rows were produced — for litigation, the replayable
   *  CourtListener request. Surfaced for the auditability principle (brief #6
   *  governing principles, §7b item 3). */
  generated_sql: string
  /** Null for litigation: there is no SQL scope to hand back. */
  executed_sql: string | null
}

export async function runManualFilter(
  fields: FilterFields,
  scope?: FilterScope,
  cursor?: string,
): Promise<FilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      fields,
      scope: scope ?? {},
      ...(cursor ? { cursor } : {}),
    }),
  })
  if (!r.ok) throw await corpusError(r, '/corpus/filter')
  return (await r.json()) as FilterResult
}

/* ----------------------------------------------------------------------------
 * /corpus/snippets — lazy per-page match highlights
 * ------------------------------------------------------------------------- */

/** Highlight delimiters the Worker wraps around matched terms in each snippet
 *  (Unicode Private-Use chars that never occur in docket text). The renderer
 *  splits on these to wrap matches in <mark>. Kept in sync with the Worker's
 *  SNIPPET_HL_START / SNIPPET_HL_STOP. */
export const SNIPPET_HL_START = '\uE000'
export const SNIPPET_HL_STOP = '\uE001'

/**
 * Fetch keyword-match snippets for a set of cases. Given the cl_ids the user is
 * currently looking at + the keyword that produced them, the Worker returns one
 * highlighted `ts_headline` fragment per case (where a snippet exists). Computed
 * lazily for the visible rows only — see the Worker's corpusSnippetsHandler for
 * why this isn't folded into /corpus/filter. Returns {} on any error (snippets
 * are a non-essential enhancement; a failure must never block the results).
 */
export async function fetchMatchSnippets(
  clIds: number[],
  search: string,
): Promise<Record<number, string>> {
  if (!search.trim() || clIds.length === 0) return {}
  try {
    const r = await workerFetch(`${workerUrl()}/corpus/snippets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cl_ids: clIds, search }),
    })
    if (!r.ok) return {}
    const data = (await r.json()) as { snippets?: Record<string, string> }
    const out: Record<number, string> = {}
    for (const [k, v] of Object.entries(data.snippets ?? {})) {
      if (typeof v === 'string' && v) out[Number(k)] = v
    }
    return out
  } catch {
    return {}
  }
}

/* ----------------------------------------------------------------------------
 * /corpus/sql — AI-writes-SQL ("claude_sql" mode)
 * ------------------------------------------------------------------------- */

export type SqlGenRequest = {
  /** Natural-language description of the filter the user wants. */
  prompt: string
  /** Same stacking scope shape as /corpus/filter. v1 we send an empty
   *  scope; the stack runtime (PR 4g) populates this with the prior page's
   *  cl_ids / scope_sql. */
  scope?: FilterScope
}

/**
 * /corpus/sql success response. The id-set + display_rows shape mirrors
 * /corpus/filter so the results list renderer doesn't care which mode
 * produced the page. Extra fields: the model-generated SQL and the model's
 * short `label` for the operation (used in breadcrumbs once the stack
 * runtime exists).
 *
 * `_cost_cents` and `_balance_cents` are only populated for the Lawfare-
 * paid auth path; BYOK calls leave them undefined/0.
 */
export type SqlGenResult = {
  generated_sql: string
  label: string
  cl_ids: number[]
  count: number
  display_rows: CaseDisplayRow[]
  _cost_cents?: number
  _balance_cents?: number
}

/**
 * /corpus/sql error envelope. The Worker surfaces `generated_sql` on
 * `query_failed` so the user can see what the model produced even when it
 * didn't execute.
 */
export type SqlGenError = {
  message: string
  code?: 'too_many_rows' | 'query_failed' | string
  /** Present on query_failed — the SQL that the model produced but couldn't
   *  be executed against the corpus. */
  generated_sql?: string
}

export class WorkerSqlError extends Error {
  code?: string
  generatedSql?: string
  status: number
  constructor(err: SqlGenError, status: number) {
    super(err.message)
    this.name = 'WorkerSqlError'
    this.code = err.code
    this.generatedSql = err.generated_sql
    this.status = status
  }
}

/**
 * The Worker's "this query looks expensive" response (HTTP 200, not an error).
 * The model already produced (and charged for) the SQL; the user is offered a
 * "run anyway" path that executes at the 90s ceiling. `reason` distinguishes a
 * proactive guard hit (`estimated_heavy`, carries `estimate`) from a runtime
 * 60s timeout (`timed_out`). Confirm by calling confirmClaudeSql(token).
 */
export type SqlGenConfirmNeeded = {
  needs_confirmation: true
  reason: 'estimated_heavy' | 'timed_out' | string
  token: string
  generated_sql: string
  label: string
  estimate?: { cost: number }
  _cost_cents?: number
  _balance_cents?: number
}

export function isSqlConfirmNeeded(
  r: SqlGenResult | SqlGenConfirmNeeded,
): r is SqlGenConfirmNeeded {
  return (r as SqlGenConfirmNeeded).needs_confirmation === true
}

export async function runClaudeSql(
  req: SqlGenRequest,
  auth: AuthArg,
): Promise<SqlGenResult | SqlGenConfirmNeeded> {
  const r = await workerFetch(`${workerUrl()}/corpus/sql`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      prompt: req.prompt,
      scope: req.scope ?? {},
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: SqlGenError
    }
    const err = body.error ?? {
      message: `Request failed (${r.status} ${r.statusText})`,
    }
    throw new WorkerSqlError(err, r.status)
  }
  return (await r.json()) as SqlGenResult | SqlGenConfirmNeeded
}

/**
 * "Run anyway" confirmation for a query the guard flagged heavy. Re-posts the
 * stored token; the Worker runs it at the 90s ceiling under the heavy-query cap
 * (no LLM call, so no further charge). A `heavy_busy` (503) means the system is
 * saturated with large searches — surfaced as a normal WorkerSqlError.
 */
export async function confirmClaudeSql(
  token: string,
  auth: AuthArg,
): Promise<SqlGenResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/sql`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({ ...authBody(auth), confirm_token: token }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as { error?: SqlGenError }
    const err = body.error ?? {
      message: `Request failed (${r.status} ${r.statusText})`,
    }
    throw new WorkerSqlError(err, r.status)
  }
  return (await r.json()) as SqlGenResult
}

/* ----------------------------------------------------------------------------
 * /corpus/analyze — one-shot analytical narrative ("claude_analysis" mode)
 * ------------------------------------------------------------------------- */

/** Server-side hard cap on cases per /corpus/analyze. Each case costs one
 *  CourtListener docket-entries call, so the cap is sized to the service
 *  key's hourly budget. Mirrors LITIGATION_ANALYSIS_CAP in worker/index.js. */
export const ANALYSIS_HARD_CAP = 150

/** Per-case annotations the model may emit alongside the narrative. All
 *  fields are optional — the model includes only what fits the prompt
 *  (e.g., "rank by severity" produces `rank`; "describe patterns" may
 *  produce nothing). */
export type AnalysisAnnotation = {
  rank?: number
  score?: number
  category?: string
  label?: string
}

export type AnalysisResult = {
  /** Narrative markdown. Case references use the `[Case Name](#case-<cl_id>)`
   *  syntax so the result page can wire intra-page anchors. */
  markdown: string
  /** Per-case annotations, keyed by cl_id. The model may omit annotations
   *  for descriptive prompts that don't ask for ranking/categorizing. */
  annotations: Record<number, AnalysisAnnotation>
  /** Display rows the Worker fetched for the analysis context. The shell
   *  uses these to render the case list beneath the narrative (cases are
   *  NOT narrowed by analyze — every input case appears in the result). */
  cases: CaseDisplayRow[]
  _cost_cents?: number
  _balance_cents?: number
}

export class WorkerAnalysisError extends Error {
  code?: string
  status: number
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'WorkerAnalysisError'
    this.status = status
    this.code = code
  }
}

export async function runClaudeAnalysis(
  prompt: string,
  clIds: readonly number[],
  auth: AuthArg,
): Promise<AnalysisResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/analyze`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      prompt,
      cl_ids: clIds,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAnalysisError(
      body.error?.message ?? `Request failed (${r.status})`,
      r.status,
      body.error?.code,
    )
  }
  const raw = (await r.json()) as {
    markdown: string
    annotations?: Record<string, AnalysisAnnotation>
    cases: CaseDisplayRow[]
    _cost_cents?: number
    _balance_cents?: number
  }
  // The Worker emits annotations keyed by cl_id as a string-keyed object
  // (JSON convention). Normalize to number keys for ergonomic lookup.
  const annotations: Record<number, AnalysisAnnotation> = {}
  for (const [k, v] of Object.entries(raw.annotations ?? {})) {
    annotations[Number(k)] = v
  }
  return {
    markdown: raw.markdown,
    annotations,
    cases: raw.cases,
    _cost_cents: raw._cost_cents,
    _balance_cents: raw._balance_cents,
  }
}

/* ----------------------------------------------------------------------------
 * /corpus/usc/* — USC (United States Code) spoke
 *
 * First non-litigation corpus. Different schema (sections, not cases),
 * different ID column (`id` instead of `cl_id`), different facets (title +
 * positive-law + status + citation lookup instead of court + judge + date
 * range). v1 alpha is manual filter only.
 * ------------------------------------------------------------------------- */

export type UscTitle = {
  /** Title number (1-54; 54 is reserved). */
  num: number
  /** Title name in ALL CAPS — matches the published USC. */
  name: string
}

export type UscFacets = {
  section_count: number
  release_point: string
  titles: UscTitle[]
  /** Distinct `status` values (e.g. 'active', 'repealed', etc). */
  statuses: string[]
}

export async function fetchUscFacets(): Promise<UscFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/usc/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/usc/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as UscFacets
}

/** Display row for the USC manual-filter results table. Mirrors the
 *  Worker's USC_DISPLAY_COLS. */
export type UscSectionDisplayRow = NotesSearchRow & {
  id: number
  title_num: number | null
  title_name: string | null
  citation: string | null
  heading: string | null
  section_identifier: string | null
  is_positive_law: boolean | null
  status: string | null
  text_length: number | null
}

/** Filter fields accepted by /corpus/usc/filter. Mirrors buildUscFilterWhere
 *  in worker/index.js. Empty/undefined fields are dropped server-side. */
export type UscFilterFields = {
  /** FTS over usc_sections.fts (websearch_to_tsquery). */
  search?: string
  /** Exact match on title_num. */
  title?: number
  /** Exact match on canonical citation, e.g. "8 U.S.C. § 1225". */
  citation?: string
  /** ILIKE substring on heading. */
  heading?: string
  /** Filter to positive-law (true) / non-positive (false) / either (undefined). */
  positiveLaw?: boolean
  /** Exact match on status. */
  status?: string
}

export type UscFilterResult = SearchBoxReply & NotesSearchReply & {
  ids: number[]
  display_rows: UscSectionDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runUscFilter(
  fields: UscFilterFields,
  opts?: SearchBoxOptions,
): Promise<UscFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/usc/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/usc/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as UscFilterResult
}

/**
 * Full single-section detail used by the USC section panel. Includes the
 * statutory `text_content` plus the full hierarchy chain (subtitle,
 * chapter, subchapter, part) that the panel renders as a breadcrumb. The
 * list endpoint omits `text_content` to keep the table payload small;
 * this round-trip happens only when the user actually opens a section.
 */
export type UscSectionDetail = {
  id: number
  title_num: number | null
  title_name: string | null
  subtitle: string | null
  chapter: string | null
  subchapter: string | null
  part: string | null
  structure_path: string | null
  section_identifier: string | null
  section_num: string | null
  citation: string | null
  heading: string | null
  text_content: string | null
  text_length: number | null
  source_credit: string | null
  notes: string | null
  status: string | null
  is_positive_law: boolean | null
  release_point: string | null
}

export async function fetchUscSection(id: number): Promise<UscSectionDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/usc/section`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/usc/section failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { section: UscSectionDetail }
  return body.section
}

/* ----------------------------------------------------------------------------
 * USC AI modes (PR 4s) — three flagships (legality / authority / topical)
 * served via one claude_ama mode + summarize-one-section action on the
 * section detail. v1 ships single-corpus AI; cross-corpus joins (USC↔CFR/
 * OLC/litigation) per brief #3 §6 are deferred pending pipeline work.
 * ------------------------------------------------------------------------- */

export type UscAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type UscAmaSynthesis = {
  answer_markdown: string
  section_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

export type UscAmaScope = {
  section_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runUscPlan(
  question: string,
  scope: UscAmaScope,
  auth: AuthArg,
): Promise<UscAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/usc/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `USC plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as UscAmaPlan
}

export async function runUscExecute(
  token: string,
  auth: AuthArg,
): Promise<UscAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/usc/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `USC execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as UscAmaSynthesis
}

export type UscSectionSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizeUscSection(
  id: number,
  auth: AuthArg,
): Promise<UscSectionSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/usc/summarize-section`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `USC summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as UscSectionSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/cfr/* — CFR (Code of Federal Regulations) spoke
 *
 * Second non-litigation, second non-USC corpus. Schema parallels USC closely
 * but with regulation-specific concepts: `reserved` placeholder sections (no
 * positive-law idea), per-section `up_to_date_as_of` + `latest_amended_on`
 * date currency, and a shallower hierarchy (chapter → part → subpart →
 * section, no subtitle).
 * ------------------------------------------------------------------------- */

export type CfrTitle = {
  num: number
  name: string
}

export type CfrFacets = {
  section_count: number
  /** Latest `up_to_date_as_of` across the corpus (YYYY-MM-DD). */
  up_to_date_as_of: string
  /** Count of `reserved` placeholder sections — surfaced so the UI can
   *  show "227,554 (incl. 6,949 reserved)" in the holdings band. */
  reserved_count: number
  titles: CfrTitle[]
}

export async function fetchCfrFacets(): Promise<CfrFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/cfr/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/cfr/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CfrFacets
}

export type CfrSectionDisplayRow = {
  id: number
  title_num: number | null
  title_name: string | null
  citation: string | null
  heading: string | null
  section_identifier: string | null
  reserved: boolean | null
  source: string | null
  text_length: number | null
  up_to_date_as_of: string | null
}

export type CfrFilterFields = {
  search?: string
  title?: number
  /** Canonical citation, e.g. "45 CFR § 164.502". */
  citation?: string
  /** Heading substring (ILIKE %heading%). */
  heading?: string
  /** Exact match on the `part` field (e.g. "164"). */
  part?: string
  /** undefined = include both; true = reserved only; false = exclude reserved. */
  reserved?: boolean
}

export type CfrFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: CfrSectionDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runCfrFilter(
  fields: CfrFilterFields,
  opts?: SearchBoxOptions,
): Promise<CfrFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/cfr/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/cfr/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CfrFilterResult
}

export type CfrSectionDetail = {
  id: number
  title_num: number | null
  title_name: string | null
  chapter: string | null
  part: string | null
  subpart: string | null
  structure_path: string | null
  section_identifier: string | null
  citation: string | null
  heading: string | null
  text_content: string | null
  text_length: number | null
  reserved: boolean | null
  source: string | null
  /** YYYY-MM-DD — latest corpus-wide ingest currency at section level. */
  up_to_date_as_of: string | null
  /** YYYY-MM-DD — when this section was last amended (regulation-specific). */
  latest_amended_on: string | null
}

export async function fetchCfrSection(id: number): Promise<CfrSectionDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/cfr/section`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/cfr/section failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { section: CfrSectionDetail }
  return body.section
}

/* ----------------------------------------------------------------------------
 * CFR AI modes (PR 4t) — three flagships (compliance / authority / framework
 * synthesis) served via one claude_ama mode + summarize-one-section action
 * on the section detail.
 * ------------------------------------------------------------------------- */

export type CfrAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type CfrAmaSynthesis = {
  answer_markdown: string
  section_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

export type CfrAmaScope = {
  section_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runCfrPlan(
  question: string,
  scope: CfrAmaScope,
  auth: AuthArg,
): Promise<CfrAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/cfr/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `CFR plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CfrAmaPlan
}

export async function runCfrExecute(
  token: string,
  auth: AuthArg,
): Promise<CfrAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/cfr/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `CFR execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CfrAmaSynthesis
}

export type CfrSectionSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizeCfrSection(
  id: number,
  auth: AuthArg,
): Promise<CfrSectionSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/cfr/summarize-section`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `CFR summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CfrSectionSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/olc/* — OLC (DOJ Office of Legal Counsel opinions) spoke
 *
 * Third reference-style spoke. Atomic unit is an opinion (not a section);
 * the corpus is small (2,145) and flat — no hierarchy chain. Per brief #2
 * OLC is paradigmatically analytical/narrative; v1 alpha is the metadata
 * floor (title / author / source / date range / OCR quality + FTS).
 * ------------------------------------------------------------------------- */

/** Tuple of (value, count) used for source + OCR quality dropdowns. */
export type OlcFacetCount = {
  value: string
  count: number
}

export type OlcFacets = {
  opinion_count: number
  /** Earliest date_issued across the corpus (YYYY-MM-DD). */
  earliest: string
  /** Most recent date_issued (YYYY-MM-DD). */
  latest: string
  /** ['doj-published', 'knight-foia'] with counts. */
  sources: OlcFacetCount[]
  /** ['clean', 'degraded', 'normalized'] with counts. */
  ocr_qualities: OlcFacetCount[]
}

export async function fetchOlcFacets(): Promise<OlcFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/olc/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/olc/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as OlcFacets
}

export type OlcOpinionDisplayRow = {
  id: number
  title: string | null
  author: string | null
  date_issued: string | null
  source: string | null
  /** DOJ-published canonical URL (justice.gov/olc/file/...). Added PR 4v so
   *  result rows + AMA cited rows can render the audit-link affordance
   *  without a follow-up detail fetch. */
  source_url_doj: string | null
  /** Knight FOIA source URL for opinions DOJ never published. */
  source_url_knight: string | null
  page_count: number | null
  text_length: number | null
  ocr_quality: string | null
}

export type OlcFilterFields = {
  search?: string
  /** Substring (ILIKE %title%) on opinion title. */
  title?: string
  /** Substring on author. */
  author?: string
  /** Exact match — 'doj-published' or 'knight-foia'. */
  source?: string
  /** ISO YYYY-MM-DD lower bound on date_issued. */
  from?: string
  /** ISO YYYY-MM-DD upper bound. */
  to?: string
  /** Exact match on ocr_quality. */
  ocrQuality?: string
}

export type OlcFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: OlcOpinionDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runOlcFilter(
  fields: OlcFilterFields,
  opts?: SearchBoxOptions,
): Promise<OlcFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/olc/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/olc/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as OlcFilterResult
}

export type OlcOpinionDetail = {
  id: number
  title: string | null
  author: string | null
  recipient: string | null
  president: string | null
  date_issued: string | null
  release_date: string | null
  summary: string | null
  summary_source: string | null
  source: string | null
  source_url_doj: string | null
  source_url_knight: string | null
  doj_dl_path: string | null
  knight_doc_id: string | null
  volume: string | null
  page: string | null
  page_count: number | null
  text_length: number | null
  text_content: string | null
  ocr_quality: string | null
  dedup_key: string | null
}

export async function fetchOlcOpinion(id: number): Promise<OlcOpinionDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/olc/opinion`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/olc/opinion failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { opinion: OlcOpinionDetail }
  return body.opinion
}

/* ----------------------------------------------------------------------------
 * OLC AI modes (PR 4q) — narrative synthesis + summarize-one-opinion
 *
 * Brief #2 §3 names two AI surfaces:
 *   1. Narrative synthesis (the flagship). Plan + execute against
 *      olc_opinions, paralleling litigation's /corpus/{plan,execute}. The
 *      worker stores the plan under a one-shot KV token; execute resolves it.
 *   2. Summarize one opinion. Invoked from the opinion detail panel — not a
 *      mode. Single billed call against one opinion's text_content.
 *
 * Both endpoints reuse the existing pre-flight cost-disclosure pattern from
 * litigation's AMA (AMA_CONFIRM_THRESHOLD_CENTS).
 * ------------------------------------------------------------------------- */

/** OLC plan returned by /corpus/olc/plan. Same shape as litigation's AmaPlan;
 *  the citation idiom is OLC-specific ([olc-ref:OPINION_ID]). */
export type OlcAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

/** OLC synthesis returned by /corpus/olc/execute. `opinion_ids` (not
 *  `cl_ids`) for list/hybrid modes. */
export type OlcAmaSynthesis = {
  answer_markdown: string
  opinion_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

/** Scope payload accepted by /corpus/olc/plan. `opinion_ids` for a narrowed
 *  scope; otherwise the full corpus. (No scope_sql analog — OLC is small
 *  enough to always inline.) */
export type OlcAmaScope = {
  opinion_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runOlcPlan(
  question: string,
  scope: OlcAmaScope,
  auth: AuthArg,
): Promise<OlcAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/olc/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `OLC plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as OlcAmaPlan
}

export async function runOlcExecute(
  token: string,
  auth: AuthArg,
): Promise<OlcAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/olc/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `OLC execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as OlcAmaSynthesis
}

/** Summary returned by /corpus/olc/summarize-opinion. `was_truncated` is true
 *  when the opinion's text exceeded the worker's input cap and only the head
 *  was sent to the model. */
export type OlcOpinionSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizeOlcOpinion(
  id: number,
  auth: AuthArg,
): Promise<OlcOpinionSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/olc/summarize-opinion`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    // Reuse WorkerAmaError so the spoke UI can surface error.code (e.g.
    // 'no_text' for opinions with empty text_content) uniformly.
    throw new WorkerAmaError(
      body.error?.message ?? `OLC summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as OlcOpinionSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/presidential/* — Presidential Documents spoke (brief #11)
 *
 * The formal signed instruments by which the President directs the executive
 * branch and the public: executive orders, proclamations, memoranda,
 * determinations, notices (12,654 documents, EOs back to 1940). Companion
 * parsed disposition graph (revokes/amends/supersedes — OFR-captured, not
 * inferred) rides along on the detail endpoint: the "is this still in
 * effect" trail.
 * ------------------------------------------------------------------------- */

export type PresidentialFacetCount = {
  value: string
  count: number
}

export type PresidentialPresidentCount = {
  slug: string
  name: string
  count: number
}

export type PresidentialFacets = {
  document_count: number
  /** Documents with body text (the rest are pre-1948 metadata-only finding aids). */
  with_text: number
  earliest: string
  latest: string
  doc_types: PresidentialFacetCount[]
  presidents: PresidentialPresidentCount[]
}

export async function fetchPresidentialFacets(): Promise<PresidentialFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/presidential/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/presidential/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as PresidentialFacets
}

export type PresidentialDocumentDisplayRow = {
  id: number
  doc_type: string | null
  /** Canonical human citation — 'Executive Order 14239', 'Memorandum of March 18, 2025'. */
  display_citation: string | null
  title: string | null
  president_name: string | null
  president_slug: string | null
  signing_date: string | null
  publication_date: string | null
  fr_citation: string | null
  eo_number: number | null
  proclamation_number: number | null
  agencies: string[] | null
  /** 'clean' | 'juris_backfill' | 'metadata_only' — the finding-aid badge keys off the last. */
  text_quality: string | null
  text_length: number | null
  html_url: string | null
  pdf_url: string | null
}

export type PresidentialFilterFields = {
  search?: string
  title?: string
  /** Exact: executive_order | proclamation | memorandum | determination | notice. */
  docType?: string
  /** Exact president_slug ('donald-trump', 'joe-biden'). */
  president?: string
  /** Direct EO-number lookup. */
  eoNumber?: number
  proclamationNumber?: number
  /** Substring over the implementing-agencies array. */
  agency?: string
  from?: string
  to?: string
  textQuality?: string
}

export type PresidentialFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: PresidentialDocumentDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runPresidentialFilter(
  fields: PresidentialFilterFields,
  opts?: SearchBoxOptions,
): Promise<PresidentialFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/presidential/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/presidential/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as PresidentialFilterResult
}

/** One parsed disposition edge — outbound (what this document did to others). */
export type PresidentialDispositionOut = {
  relationship: string
  target_type: string
  target_eo_number: number | null
  target_proclamation_number: number | null
  target_date: string | null
  target_raw: string
  /** Resolved corpus row id, where the target is in the corpus. */
  target_id: number | null
  target_citation: string | null
  target_title: string | null
}

/** One parsed disposition edge — inbound (what later documents did to this one). */
export type PresidentialDispositionIn = {
  relationship: string
  target_raw: string
  source_id: number
  source_citation: string | null
  source_title: string | null
  source_signing_date: string | null
  source_president: string | null
}

export type PresidentialDocumentDetail = {
  id: number
  source_key: string | null
  document_number: string | null
  doc_type: string | null
  eo_number: number | null
  proclamation_number: number | null
  display_citation: string | null
  title: string | null
  president_slug: string | null
  president_name: string | null
  signing_date: string | null
  publication_date: string | null
  fr_citation: string | null
  agencies: string[] | null
  /** Raw OFR cross-reference string (the parsed edges are alongside). */
  disposition_notes: string | null
  cfr_codified_at: string | null
  text_quality: string | null
  body_text: string | null
  text_length: number | null
  html_url: string | null
  body_xml_url: string | null
  pdf_url: string | null
}

export type PresidentialDocumentResponse = {
  document: PresidentialDocumentDetail
  dispositions_out: PresidentialDispositionOut[]
  dispositions_in: PresidentialDispositionIn[]
}

export async function fetchPresidentialDocument(
  id: number,
): Promise<PresidentialDocumentResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/presidential/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/presidential/document failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as PresidentialDocumentResponse
}

export type PresidentialAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type PresidentialAmaSynthesis = {
  answer_markdown: string
  document_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

export type PresidentialAmaScope = {
  document_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runPresidentialPlan(
  question: string,
  scope: PresidentialAmaScope,
  auth: AuthArg,
): Promise<PresidentialAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/presidential/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Presidential plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as PresidentialAmaPlan
}

export async function runPresidentialExecute(
  token: string,
  auth: AuthArg,
): Promise<PresidentialAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/presidential/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Presidential execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as PresidentialAmaSynthesis
}

export type PresidentialDocumentSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizePresidentialDocument(
  id: number,
  auth: AuthArg,
): Promise<PresidentialDocumentSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/presidential/summarize-document`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    // 'no_text' fires on pre-1948 metadata-only finding-aid rows.
    throw new WorkerAmaError(
      body.error?.message ?? `Presidential summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as PresidentialDocumentSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/fr/* — Federal Register spoke (brief #12)
 *
 * The daily journal of the executive branch: rules, proposed rules, and
 * notices, 1994→present (the FR API's digital floor). Rules + proposed
 * rules are complete; notices load in targeted waves (OFAC sanctions and
 * State Department designations first). The operative facts researchers
 * need — effective dates, comment windows, EO citations, CFR references —
 * ride on every row.
 * ------------------------------------------------------------------------- */

export type FrFacetCount = {
  value: string
  count: number
}

export type FrAgencyCount = {
  slug: string
  name: string
  count: number
}

export type FrFacets = {
  document_count: number
  earliest: string
  latest: string
  doc_types: FrFacetCount[]
  /** Top ~40 agencies by document count. */
  agencies: FrAgencyCount[]
  significant_count: number
  /** Documents whose comment window is still open (comments_close_on >= today). */
  open_for_comment_count: number
}

export async function fetchFrFacets(): Promise<FrFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/fr/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fr/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FrFacets
}

export type FrDocumentDisplayRow = {
  id: number
  /** 'rule' | 'proposed_rule' | 'notice'. */
  doc_type: string | null
  subtype: string | null
  /** FR document number — '2025-12760'. */
  document_number: string | null
  title: string | null
  agency_names: string[] | null
  significant: boolean | null
  regulation_id_numbers: string[] | null
  publication_date: string | null
  effective_on: string | null
  /** Comment-window close date — the operative fact when >= today. */
  comments_close_on: string | null
  /** '90 FR 30205'. */
  fr_citation: string | null
  text_length: number | null
  html_url: string | null
  pdf_url: string | null
}

export type FrFilterFields = {
  search?: string
  /** Exact: rule | proposed_rule | notice. */
  docType?: string
  /** Exact agency slug ('environmental-protection-agency'). */
  agencySlug?: string
  /** True = significant regulatory actions only (EO 12866). */
  significant?: boolean
  /** Regulation Identifier Number — '2060-AV09'. */
  rin?: string
  /** CFR reference containment — title number (e.g. 31). */
  cfrTitle?: number
  /** CFR reference containment — part (e.g. 594). */
  cfrPart?: number | string
  /** True = comment window still open (comments_close_on >= today). */
  openForComment?: boolean
  /** Publication-date range. */
  from?: string
  to?: string
  /** Effective-date range. */
  effectiveFrom?: string
  effectiveTo?: string
}

export type FrFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: FrDocumentDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runFrFilter(
  fields: FrFilterFields,
  opts?: SearchBoxOptions,
): Promise<FrFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/fr/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fr/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FrFilterResult
}

/** One CFR reference — rendered as "31 CFR 594". */
export type FrCfrReference = {
  title: number | null
  part: string | null
  chapter: string | null
  citation_url: string | null
}

export type FrDocumentDetail = {
  id: number
  source_key: string | null
  document_number: string | null
  doc_type: string | null
  subtype: string | null
  title: string | null
  abstract: string | null
  /** The document's ACTION line — 'Final rule.', 'Notice of proposed rulemaking.'. */
  action: string | null
  fr_citation: string | null
  volume: number | null
  start_page: number | null
  end_page: number | null
  publication_date: string | null
  effective_on: string | null
  comments_close_on: string | null
  /** Raw DATES section text — the honest fallback when the parsed dates are null. */
  dates_text: string | null
  agency_names: string[] | null
  agency_slugs: string[] | null
  regulation_id_numbers: string[] | null
  docket_ids: string[] | null
  topics: string[] | null
  cfr_references: FrCfrReference[] | null
  significant: boolean | null
  /** Executive orders cited — numbers as strings ('14024'). */
  eo_citations: string[] | null
  text_quality: string | null
  body_text: string | null
  text_length: number | null
  html_url: string | null
  body_xml_url: string | null
  raw_text_url: string | null
  pdf_url: string | null
}

export type FrDocumentResponse = {
  document: FrDocumentDetail
}

export async function fetchFrDocument(id: number): Promise<FrDocumentResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/fr/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fr/document failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FrDocumentResponse
}

export type FrAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type FrAmaSynthesis = {
  answer_markdown: string
  document_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

export type FrAmaScope = {
  document_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runFrPlan(
  question: string,
  scope: FrAmaScope,
  auth: AuthArg,
): Promise<FrAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/fr/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Federal Register plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FrAmaPlan
}

export async function runFrExecute(
  token: string,
  auth: AuthArg,
): Promise<FrAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/fr/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Federal Register execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FrAmaSynthesis
}

export type FrDocumentSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function runFrSummarizeDocument(
  id: number,
  auth: AuthArg,
): Promise<FrDocumentSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/fr/summarize-document`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Federal Register summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FrDocumentSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/congress/* — Congress spoke (brief #13)
 *
 * One spoke over five collections of the legislative record: public laws
 * (1789→), bills (108th Congress→; full text from the 113th), hearing
 * transcripts (1933→, with per-speaker turn attribution), the Congressional
 * Record (1994→), and written witness testimony (House, 118th–119th).
 * Every filter/document/items-by-ids call carries a `collection`
 * discriminator; the turns endpoint is the hearings collection's
 * "who said what" sub-surface.
 * ------------------------------------------------------------------------- */

export type CongressCollection =
  | 'laws'
  | 'bills'
  | 'hearings'
  | 'record'
  | 'testimony'

export type CongressCollectionStat = {
  count: number
  earliest: string
  latest: string
}

export type CongressCommitteeCount = {
  committee: string
  count: number
}

export type CongressFacets = {
  collections: Record<CongressCollection, CongressCollectionStat>
  /** Total hearing speaker turns in the attribution table (~7M). */
  turn_count: number
  /** Top committees by hearing count. */
  top_committees: CongressCommitteeCount[]
  /** Congress numbers present across collections. */
  congresses: number[]
  /** Congressional Record granule classes (HOUSE/SENATE/EXTENSIONS/DAILYDIGEST). */
  granule_classes: { value: string; count: number }[]
}

export async function fetchCongressFacets(): Promise<CongressFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/congress/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CongressFacets
}

export type CongressLawDisplayRow = {
  id: number
  law_key: string | null
  /** 'Public Law 95-511'. */
  pl_number: string | null
  congress: number | null
  law_number: number | null
  /** 'public' | 'private'. */
  law_kind: string | null
  title: string | null
  /** '92 Stat. 1783'. */
  statute_citation: string | null
  statute_volume: number | null
  approved_date: string | null
  /** 'statute' | 'plaw' — which GPO collection the text came from. */
  provenance: string | null
  citable_as: string[] | null
  text_length: number | null
}

export type CongressBillDisplayRow = {
  id: number
  /** '114hr2454'. */
  source_key: string | null
  congress: number | null
  /** 'hr' | 's' | 'hres' | 'sres' | 'hjres' | 'sjres' | 'hconres' | 'sconres'. */
  bill_type: string | null
  bill_number: string | null
  origin_chamber: string | null
  title: string | null
  introduced_date: string | null
  policy_area: string | null
  sponsor_names: string[] | null
  cosponsor_count: number | null
  committee_names: string[] | null
  latest_action_date: string | null
  latest_action_text: string | null
  became_law: boolean | null
  law_refs: string[] | null
  text_length: number | null
}

export type CongressHearingDisplayRow = {
  id: number
  /** 'CHRG-118shrg58969'. */
  source_key: string | null
  title: string | null
  congress: number | null
  chamber: string | null
  held_date: string | null
  committee_names: string[] | null
  witness_names: string[] | null
  year: number | null
  text_length: number | null
}

export type CongressRecordDisplayRow = {
  id: number
  /** 'CREC-2006-09-28-pt2-PgH7853'. */
  source_key: string | null
  title: string | null
  /** 'HOUSE' | 'SENATE' | 'EXTENSIONS' | 'DAILYDIGEST'. */
  granule_class: string | null
  member_names: string[] | null
  bill_refs: string[] | null
  record_date: string | null
  text_length: number | null
}

export type CongressTestimonyDisplayRow = {
  id: number
  /** 'HHRG-118-JU08-Wstate-GoiteinE-20230714'. */
  source_key: string | null
  congress: number | null
  committee_code: string | null
  doc_type: string | null
  witness: string | null
  statement_date: string | null
  text_length: number | null
  url: string | null
}

export type CongressDisplayRowMap = {
  laws: CongressLawDisplayRow
  bills: CongressBillDisplayRow
  hearings: CongressHearingDisplayRow
  record: CongressRecordDisplayRow
  testimony: CongressTestimonyDisplayRow
}

export type CongressAnyDisplayRow = CongressDisplayRowMap[CongressCollection]

export type CongressFilterFields = {
  collection: CongressCollection
  search?: string
  congress?: number
  /** 'House' | 'Senate' (bills origin chamber; hearings chamber). */
  chamber?: string
  /** Full committee name — 'Committee on the Judiciary'. */
  committee?: string
  /** Member bioguide id — 'R000584'. */
  bioguideId?: string
  /** Witness name fragment (testimony collection). */
  witness?: string
  /** Bills only: enacted bills. */
  becameLaw?: boolean
  /** Record only: granule class. */
  granuleClass?: string
  /** Laws only: 'public' | 'private'. */
  lawKind?: string
  /** Bills only: CRS policy area ('Law', 'Health', …). */
  policyArea?: string
  /** Collection-appropriate date range (approved/introduced/held/record/statement). */
  from?: string
  to?: string
}

export type CongressFilterResult = SearchBoxReply & {
  collection: CongressCollection
  ids: number[]
  display_rows: CongressAnyDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runCongressFilter(
  fields: CongressFilterFields,
  opts?: SearchBoxOptions,
): Promise<CongressFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/congress/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CongressFilterResult
}

/** One entry in a bill's actions timeline (jsonb from congress.gov). */
export type CongressBillAction = {
  text?: string
  type?: string
  actionDate?: string
}

export type CongressHearingMember = {
  name?: string
  role?: string
  party?: string
  state?: string
  chamber?: string
  last_name?: string
  bioguideId?: string
}

export type CongressHearingWitness = {
  name?: string
  display?: string
  last_name?: string
  affiliation?: string
}

export type CongressHearingCommittee = {
  name?: string
  chamber?: string
  authorityId?: string
}

export type CongressLawDetail = CongressLawDisplayRow & {
  source_key: string | null
  source_key_plaw: string | null
  source_key_statute: string | null
  body_text: string | null
}

export type CongressBillDetail = CongressBillDisplayRow & {
  sponsor_bioguide_ids: string[] | null
  subjects: string[] | null
  /** CRS summary (may contain HTML entities). */
  summary: string | null
  bill_version: string | null
  actions: CongressBillAction[] | null
  body_text: string | null
}

export type CongressHearingDetail = CongressHearingDisplayRow & {
  jacket: string | null
  member_names: string[] | null
  member_bioguide_ids: string[] | null
  members: CongressHearingMember[] | null
  witnesses: CongressHearingWitness[] | null
  committees: CongressHearingCommittee[] | null
  body_text: string | null
}

export type CongressRecordDetail = CongressRecordDisplayRow & {
  member_bioguide_ids: string[] | null
  body_text: string | null
}

export type CongressTestimonyDetail = CongressTestimonyDisplayRow & {
  event_id: string | null
  body_text: string | null
}

export type CongressDetailMap = {
  laws: CongressLawDetail
  bills: CongressBillDetail
  hearings: CongressHearingDetail
  record: CongressRecordDetail
  testimony: CongressTestimonyDetail
}

export type CongressDocumentResponse<
  C extends CongressCollection = CongressCollection,
> = {
  collection: C
  document: CongressDetailMap[C]
  /** Hearings only: speaker-turn attribution stats. */
  turns_count?: number
  attributed_turns_count?: number
  has_turns?: boolean
}

export async function fetchCongressDocument<C extends CongressCollection>(
  collection: C,
  id: number,
): Promise<CongressDocumentResponse<C>> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collection, id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/congress/document failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CongressDocumentResponse<C>
}

export type CongressTurnsFields = {
  /** FTS over the turn text. */
  search?: string
  /** Member bioguide id — exact ('R000584'). */
  bioguideId?: string
  /** Witness name fragment (matches witness-type speakers). */
  witnessName?: string
  /** 'member' | 'witness' | 'ambiguous' — attribution-quality browsing. */
  speakerType?: string
  /** Restrict to one hearing ('CHRG-118shrg58969'). */
  hearingSourceKey?: string
  /** Pair each turn with the question it answers (Q→A cards). */
  withQuestion?: boolean
}

export type CongressTurn = {
  id: number
  hearing_source_key: string
  turn_index: number
  speaker_raw: string | null
  /** 'member' | 'witness' | 'ambiguous' | … — ambiguous speakers are
   * flagged, never guessed (the corpus's attribution candor rule). */
  speaker_type: string | null
  resolved_name: string | null
  bioguide_id: string | null
  party: string | null
  affiliation: string | null
  excerpt: string | null
  text_length: number | null
  hearing_title: string | null
  held_date: string | null
  hearing_committees: string[] | null
  /** Present when withQuestion=true: the preceding question turn. */
  question_speaker_raw?: string | null
  question_speaker_type?: string | null
  question_speaker?: string | null
  question_bioguide_id?: string | null
  question_excerpt?: string | null
}

export type CongressTurnsResult = SearchBoxReply & {
  turns: CongressTurn[]
  count: number
  capped: boolean
  with_question: boolean
  generated_sql: string
}

export async function runCongressTurns(
  fields: CongressTurnsFields,
): Promise<CongressTurnsResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/turns`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/congress/turns failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CongressTurnsResult
}

export type CongressAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type CongressAmaSynthesis = {
  answer_markdown: string
  /** Cited ids. May be collection-qualified strings ('bills:75567') or bare
   * numbers, depending on what the planner touched — the UI parses both. */
  document_ids: Array<string | number> | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

export type CongressAmaScope = {
  /** Present when a filter narrows the AMA — the active collection's ids. */
  document_ids?: number[] | null
  /** Which collection the ids belong to. */
  collection?: CongressCollection
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runCongressPlan(
  question: string,
  scope: CongressAmaScope,
  auth: AuthArg,
): Promise<CongressAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Congress plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CongressAmaPlan
}

export async function runCongressExecute(
  token: string,
  auth: AuthArg,
): Promise<CongressAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Congress execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CongressAmaSynthesis
}

export type CongressDocumentSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function runCongressSummarizeDocument(
  collection: CongressCollection,
  id: number,
  auth: AuthArg,
): Promise<CongressDocumentSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/congress/summarize-document`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      collection,
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Congress summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CongressDocumentSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/clemency/* — clemency grants (the Presidential Documents corpus's
 * second table; brief #11 §7). Person-shaped pardon/commutation records,
 * sourced from Pardonpedia (CC BY 4.0). Surfaced inside the Presidential
 * Documents spoke via a Documents/Clemency toggle.
 * ------------------------------------------------------------------------- */

export type ClemencyFacetCount = { value: string; count: number }

export type ClemencyFacets = {
  grant_count: number
  with_warrant_text: number
  earliest: string
  latest: string
  clemency_types: ClemencyFacetCount[]
  presidents: ClemencyFacetCount[]
  topics: ClemencyFacetCount[]
}

export async function fetchClemencyFacets(): Promise<ClemencyFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/clemency/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/clemency/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as ClemencyFacets
}

export type ClemencyGrantDisplayRow = {
  pardon_id: number
  clemency_type: string | null
  person_name: string | null
  grant_date: string | null
  president_name: string | null
  district: string | null
  offense: string | null
  topic: string | null
  relationship: string | null
  /** doj | wikipedia_derived | whitehouse | other — the auditability axis. */
  provenance: string | null
  warrant_url: string | null
  has_reoffended: boolean
  forgiven_amount: number | null
  news_count: number
  has_warrant_text: boolean
}

export type ClemencyFilterFields = {
  search?: string
  person?: string
  /** 'Pardon' | 'Commutation'. */
  clemencyType?: string
  president?: string
  topic?: string
  district?: string
  provenance?: string
  relationship?: string
  reoffended?: boolean
  from?: string
  to?: string
}

export type ClemencyFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: ClemencyGrantDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runClemencyFilter(
  fields: ClemencyFilterFields,
  opts?: SearchBoxOptions,
): Promise<ClemencyFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/clemency/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/clemency/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as ClemencyFilterResult
}

export type ClemencyGrantDetail = ClemencyGrantDisplayRow & {
  president_term: string | null
  sentenced: string | null
  office_held: string | null
  source_url: string | null
  warrant_text: string | null
  warrant_text_length: number | null
  wikipedia_url: string | null
  wikipedia_name: string | null
  wikipedia_summary_title: string | null
  wikipedia_summary_extract: string | null
  wikipedia_article_url: string | null
  /** Folded aux records: money / givebacks / reoffenders / news / corpus_links. */
  extras: Record<string, unknown[]> | null
}

export async function fetchClemencyGrant(
  id: number,
): Promise<ClemencyGrantDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/clemency/grant`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/clemency/grant failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { grant: ClemencyGrantDetail }
  return body.grant
}

/* ----------------------------------------------------------------------------
 * /corpus/lawfare/* — Lawfare (Lawfare's own published archive) spoke
 *
 * The platform's first COMMENTARY corpus — articles, podcast episodes, and
 * newsletters from lawfaremedia.org. Atomic unit is an article/item (string
 * id). Author and Topic are first-class facets (unlike OLC). Paradigmatically
 * analytical/narrative: "what has Lawfare written/argued about X", synthesized
 * WITH per-author, per-piece attribution — it surfaces what authors said,
 * never adjudicates which view is right.
 * ------------------------------------------------------------------------- */

/** (value, count) pairs used for the content-type / series facet dropdowns. */
export type LawfareFacetCount = {
  value: string
  count: number
}

/** A top author facet — slug + display name + count. */
export type LawfareAuthorFacet = {
  slug: string
  name: string
  count: number
}

/** A topic facet — slug + display name + count. */
export type LawfareTopicFacet = {
  value: string
  count: number
}

export type LawfareFacets = {
  document_count: number
  /** Earliest published_date across the corpus (YYYY-MM-DD). */
  earliest: string
  /** Most recent published_date (YYYY-MM-DD). */
  latest: string
  /** ['article', 'podcast', 'newsletter'] with counts. */
  content_types: LawfareFacetCount[]
  /** The ~13 controlled topics with counts. */
  topics: LawfareTopicFacet[]
  /** Named series (e.g. recurring columns / podcast shows) with counts. */
  series: LawfareFacetCount[]
  /** Most-published authors — drives the searchable author select. */
  top_authors: LawfareAuthorFacet[]
}

export async function fetchLawfareFacets(): Promise<LawfareFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/lawfare/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/lawfare/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as LawfareFacets
}

export type LawfareArticleDisplayRow = {
  id: string
  slug: string | null
  title: string | null
  dek: string | null
  author_names: string[]
  published_date: string | null
  topic_names: string[]
  content_type: string | null
  series: string | null
  canonical_url: string | null
  text_length: number | null
  quality: string | null
  search_tier: string | null
}

export type LawfareFilterFields = {
  /** FTS over body text + title + dek. */
  q?: string
  /** Exact match on an author slug (from the top_authors facet). */
  author_slug?: string
  /** Case-insensitive author-name substring — reaches authors outside the
   *  top-authors dropdown (slugs are an opaque scheme users can't derive). */
  author_name?: string
  /** Exact match on a topic slug (from the controlled topic facet). */
  topic_slug?: string
  /** 'article' | 'podcast' | 'newsletter'. */
  content_type?: string
  /** Exact match on a named series. */
  series?: string
  /** ISO YYYY-MM-DD lower bound on published_date. */
  date_from?: string
  /** ISO YYYY-MM-DD upper bound. */
  date_to?: string
  /** When true, include roundups & announcements (suppressed by default). */
  include_suppressed?: boolean
}

export type LawfareFilterResult = SearchBoxReply & {
  ids: string[]
  display_rows: LawfareArticleDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runLawfareFilter(
  fields: LawfareFilterFields,
  opts?: SearchBoxOptions,
): Promise<LawfareFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/lawfare/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/lawfare/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as LawfareFilterResult
}

export type LawfareArticleDetail = {
  id: string
  slug: string | null
  title: string | null
  dek: string | null
  author_names: string[]
  author_slugs: string[]
  published_date: string | null
  published_raw: string | null
  topic_names: string[]
  topic_slugs: string[]
  content_type: string | null
  series: string | null
  canonical_url: string | null
  text_length: number | null
  quality: string | null
  search_tier: string | null
  body_text: string | null
  body_html: string | null
}

export async function fetchLawfareArticle(
  id: string,
): Promise<LawfareArticleDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/lawfare/article`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/lawfare/article failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { article: LawfareArticleDetail }
  return body.article
}

/* ----------------------------------------------------------------------------
 * Lawfare AI modes — narrative synthesis + summarize-one-article
 *
 * Same plan/execute shape as OLC, with Lawfare-specific citation idiom
 * ([lawfare-ref:ARTICLE_ID]) and the attribution-forward editorial register
 * (synthesis attributes views to authors + pieces, never adjudicates).
 * ------------------------------------------------------------------------- */

/** Lawfare plan returned by /corpus/lawfare/plan. Same shape as OLC's. */
export type LawfareAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

/** Lawfare synthesis returned by /corpus/lawfare/execute. `article_ids`
 *  (string ids) for list/hybrid modes. */
export type LawfareAmaSynthesis = {
  answer_markdown: string
  article_ids: string[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

/** Scope payload accepted by /corpus/lawfare/plan. `article_ids` for a
 *  narrowed scope; otherwise the full corpus. */
export type LawfareAmaScope = {
  article_ids?: string[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runLawfarePlan(
  question: string,
  scope: LawfareAmaScope,
  auth: AuthArg,
): Promise<LawfareAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/lawfare/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Lawfare plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as LawfareAmaPlan
}

export async function runLawfareExecute(
  token: string,
  auth: AuthArg,
  /** Client-generated id so the Worker's server-side trace log joins the same
   *  usage_log row the inline annotation later upserts onto. */
  interactionId?: string,
): Promise<LawfareAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/lawfare/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...(interactionId ? { interaction_id: interactionId } : {}),
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Lawfare execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as LawfareAmaSynthesis
}

/** Summary returned by /corpus/lawfare/summarize-article. `was_truncated` is
 *  true when the article's text exceeded the worker's input cap. */
export type LawfareArticleSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizeLawfareArticle(
  id: string,
  auth: AuthArg,
): Promise<LawfareArticleSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/lawfare/summarize-article`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Lawfare summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as LawfareArticleSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/commentary/* — Commentary (federated publications) spoke
 *
 * The unified COMMENTARY spoke — ONE slug ("commentary") fanning out over TWO
 * publication tables: Lawfare (~22.7K articles / podcasts / newsletters,
 * 2010→present) and Executive Functions (~540 essays / podcasts / roundups,
 * Dec 2024→present, the Bob Bauer + Jack Goldsmith publication). REPLACES the
 * standalone Lawfare spoke above; Lawfare becomes a Publication filter value.
 *
 * Paradigmatically analytical/narrative, like Lawfare: "what has been written
 * or argued about X", synthesized WITH per-author, per-piece, per-PUBLICATION
 * attribution — the corpus surfaces what authors said, never adjudicates which
 * view is right.
 *
 * Contract asymmetries vs. Lawfare (build to these):
 *  - facets returns per-publication counts (no top-level document_count) —
 *    aggregate across publications yourself.
 *  - filter ids are publication-qualified strings ('lawfare:123') when BOTH
 *    publications are queried, plain numbers when one; display_rows ALWAYS
 *    carry `publication` (string) + `id` (number) — drive the results list and
 *    detail navigation off the rows, not the ids array.
 *  - document / summarize-document / items-by-ids take BOTH { publication, id }.
 *  - synthesis returns `cited: [{publication,id}] | null` (not article_ids).
 *  - Executive Functions rows have no topic_names / series / body_html — render
 *    defensively.
 * ------------------------------------------------------------------------- */

/** The two federated publications. Discriminates every row + citation. */
export type CommentaryPublication = 'lawfare' | 'executive_functions'

/** Per-publication facet — label + count + coverage window. */
export type CommentaryPublicationFacet = {
  label: string
  count: number
  earliest: string | null
  latest: string | null
}

/** A top author facet — commentary authors are matched by NAME substring
 *  (there is no slug), so this is just name + count. */
export type CommentaryAuthorFacet = {
  name: string
  count: number
}

/** A post-type facet, scoped to its publication (lawfare content_type /
 *  ef post_type). */
export type CommentaryPostTypeFacet = {
  publication: string
  value: string
  count: number
}

export type CommentaryFacets = {
  /** Per-publication counts + coverage (keys 'lawfare' / 'executive_functions').
   *  No top-level totals — aggregate across publications. */
  publications: Record<string, CommentaryPublicationFacet>
  /** Most-published authors, merged across both publications by display name. */
  top_authors: CommentaryAuthorFacet[]
  /** Content/post types with per-publication counts. */
  post_types: CommentaryPostTypeFacet[]
}

export async function fetchCommentaryFacets(): Promise<CommentaryFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/commentary/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CommentaryFacets
}

/**
 * A union display row. Both publications normalize into this shape; the
 * Lawfare-only columns (topic_names / series) are null on Executive Functions
 * rows. `publication` + `id` together identify the piece for detail navigation.
 */
export type CommentaryDisplayRow = {
  publication: CommentaryPublication
  id: number
  title: string | null
  subtitle: string | null
  authors: string[] | null
  published_date: string | null
  post_type: string | null
  /** Lawfare only — null on Executive Functions rows. */
  topic_names: string[] | null
  /** Lawfare only — null on Executive Functions rows. */
  series: string | null
  /** The link-back — always present (canonical_url on Lawfare, source_url on EF). */
  source_url: string | null
  text_length: number | null
}

export type CommentaryFilterFields = {
  /** FTS over body text + title + subtitle/dek. */
  search?: string
  /** Restrict to one publication; omit for both. */
  publication?: CommentaryPublication
  /** Case-insensitive author-NAME substring (spans both publications). */
  author?: string
  /** Exact content/post-type match. */
  postType?: string
  /** ISO YYYY-MM-DD lower bound on published_date. */
  from?: string
  /** ISO YYYY-MM-DD upper bound. */
  to?: string
}

export type CommentaryFilterResult = SearchBoxReply & {
  /** The single publication queried, or null when both were unioned. */
  publication: string | null
  /** Publication-qualified strings ('lawfare:123') when both publications are
   *  queried; plain numbers when one. Use `display_rows` for navigation. */
  ids: Array<string | number>
  display_rows: CommentaryDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runCommentaryFilter(
  fields: CommentaryFilterFields,
  opts?: SearchBoxOptions,
): Promise<CommentaryFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/commentary/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as CommentaryFilterResult
}

/**
 * Full single-document detail. Columns differ per publication: Lawfare carries
 * slug / author_slugs / topic_names / topic_slugs / series / body_html /
 * quality; Executive Functions carries source_key and no topics/series/html.
 * Render defensively for the fields the other publication lacks.
 */
export type CommentaryDocumentDetail = {
  publication: CommentaryPublication
  id: number
  title: string | null
  subtitle: string | null
  authors: string[] | null
  published_date: string | null
  post_type: string | null
  source_url: string | null
  body_text: string | null
  text_length: number | null
  // Lawfare-only fields:
  slug?: string | null
  author_slugs?: string[] | null
  topic_names?: string[] | null
  topic_slugs?: string[] | null
  series?: string | null
  search_tier?: string | null
  body_html?: string | null
  quality?: string | null
  // Executive Functions-only field:
  source_key?: string | null
}

export async function fetchCommentaryDocument(
  publication: CommentaryPublication,
  id: number,
): Promise<CommentaryDocumentDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ publication, id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/commentary/document failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as {
    publication: CommentaryPublication
    document: CommentaryDocumentDetail
  }
  return body.document
}

/**
 * items-by-ids for a SINGLE publication (the endpoint takes one publication +
 * a plain numeric id list). Used to render semantic / more-like-this / AMA
 * cited results as the same display-row shape the filter returns.
 */
export async function fetchCommentaryItemsByIds(
  publication: CommentaryPublication,
  ids: Array<string | number>,
): Promise<CommentaryDisplayRow[]> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/items-by-ids`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ publication, ids }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/commentary/items-by-ids failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { display_rows: CommentaryDisplayRow[] }
  return body.display_rows
}

/* ----------------------------------------------------------------------------
 * Commentary AI modes — narrative synthesis + summarize-one-document
 *
 * Same plan/execute shape as Lawfare, EXCEPT the synthesis return carries
 * `cited: [{publication,id}] | null` (per-publication citations) instead of
 * Lawfare's `article_ids: string[]`, and the scope payload is per-publication
 * `document_ids` (publication-qualified strings or a single-publication numeric
 * list — mirrors what the union filter returns).
 * ------------------------------------------------------------------------- */

/** Commentary plan returned by /corpus/commentary/plan. Same shape as Lawfare's. */
export type CommentaryAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

/** A per-publication citation the synthesis returns for list/hybrid modes. */
export type CommentaryCitation = {
  publication: CommentaryPublication
  id: number
}

/** Commentary synthesis returned by /corpus/commentary/execute. `cited`
 *  ({publication,id} objects) for list/hybrid modes; null for narrative. */
export type CommentaryAmaSynthesis = {
  answer_markdown: string
  cited: CommentaryCitation[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

/**
 * Scope payload accepted by /corpus/commentary/plan. `document_ids` for a
 * narrowed scope — publication-qualified strings ('lawfare:123') straight from
 * the union filter, or plain numbers alongside a `publication`; otherwise the
 * full corpus (is_full_db).
 */
export type CommentaryAmaScope = {
  document_ids?: Array<string | number>
  publication?: CommentaryPublication
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runCommentaryPlan(
  question: string,
  scope: CommentaryAmaScope,
  auth: AuthArg,
): Promise<CommentaryAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Commentary plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CommentaryAmaPlan
}

export async function runCommentaryExecute(
  token: string,
  auth: AuthArg,
  /** Client-generated id so the Worker's server-side trace log joins the same
   *  usage_log row the inline annotation later upserts onto. */
  interactionId?: string,
): Promise<CommentaryAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...(interactionId ? { interaction_id: interactionId } : {}),
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Commentary execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CommentaryAmaSynthesis
}

/** Summary returned by /corpus/commentary/summarize-document. `was_truncated`
 *  is true when the piece's text exceeded the worker's input cap. */
export type CommentaryDocumentSummary = {
  publication: CommentaryPublication
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizeCommentaryDocument(
  publication: CommentaryPublication,
  id: number,
  auth: AuthArg,
): Promise<CommentaryDocumentSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/commentary/summarize-document`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      publication,
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Commentary summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as CommentaryDocumentSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/fbi/* — FBI Records spoke (brief #14)
 *
 * The FBI's own FOIA reading room (the Vault) as this project preserved it:
 * 10,746 documents across 1,755 subject collections — 9,119 provenance='live'
 * plus 1,627 provenance='wayback-recovered' (removed from the Vault, recovered
 * from the Wayback Machine with wayback_timestamp + original_url).
 *
 * Two corpus quirks every surface here respects (locked decisions, 7/17):
 * - NO DATE AXIS. doc_date is NULL on every row — no date fields ride on any
 *   row shape, no date filter exists, nothing sorts by date. Unique among
 *   spokes. Where other spokes show a date, this one shows the collection.
 * - MESSY COLLECTION NAMES. Raw values mix slugs ('rosenberg-case') and human
 *   titles ('Kansas City Massacre'), some with trailing whitespace. The Worker
 *   adds `collection_display` (trimmed, de-slugged) on every display row;
 *   filters always round-trip the RAW value.
 * ------------------------------------------------------------------------- */

export type FbiFacetCount = {
  value: string
  count: number
}

/** One collection facet/typeahead entry — `value` is the RAW stored string
 *  (filter with this, trailing whitespace and all); `display` is the Worker's
 *  normalized form for rendering. */
export type FbiCollectionCount = {
  value: string
  display: string | null
  count: number
}

export type FbiFacets = {
  document_count: number
  collection_count: number
  /** Two rows: 'live' + 'wayback-recovered' with counts. */
  provenance: FbiFacetCount[]
  /** Top ~40 collections by size; the full 1,755 live behind the typeahead. */
  collections: FbiCollectionCount[]
  /** 'clean' | 'normalized' | 'degraded' with counts. */
  ocr_quality: FbiFacetCount[]
}

export async function fetchFbiFacets(): Promise<FbiFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fbi/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FbiFacets
}

/** Collections typeahead (locked decision #2: facet + typeahead ONLY — no
 *  browse page). Matches the raw value AND its de-slugged form, so typing
 *  "rosenberg case" still finds "rosenberg-case". Empty q → top collections. */
export async function fetchFbiCollections(
  q: string,
  limit = 20,
): Promise<FbiCollectionCount[]> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/collections`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q, limit }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fbi/collections failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { collections: FbiCollectionCount[] }
  return body.collections
}

export type FbiDocumentDisplayRow = {
  id: number
  title: string | null
  /** RAW stored collection value — use for filtering. */
  collection: string | null
  /** Worker-normalized display form (trimmed, de-slugged) — use for rendering. */
  collection_display: string | null
  /** 'Part N of M' for multi-part Vault files. */
  part_label: string | null
  /** 'live' | 'wayback-recovered'. Recovered = removed from the Vault,
   *  recovered from a Wayback Machine capture (the quiet provenance badge). */
  provenance: string
  /** Recovered docs only: when the Wayback Machine captured our copy. */
  wayback_timestamp: string | null
  /** Recovered docs only: the Vault URL the capture preserved. */
  original_url: string | null
  /** 'clean' | 'normalized' | 'degraded'. */
  ocr_quality: string | null
  page_count: number | null
  text_length: number | null
  /** The Vault page (vault.fbi.gov). */
  source_url: string | null
  /** The original scan PDF — present on every row. */
  pdf_url: string | null
}

export type FbiFilterFields = {
  search?: string
  /** RAW collection value (exact match server-side — pass the typeahead's
   *  `value`, never its `display`). */
  collection?: string
  /** 'live' | 'wayback-recovered'. */
  provenance?: string
}

export type FbiFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: FbiDocumentDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runFbiFilter(
  fields: FbiFilterFields,
  opts?: SearchBoxOptions,
): Promise<FbiFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fbi/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FbiFilterResult
}

export type FbiDocumentDetail = {
  id: number
  source: string | null
  source_ref: string | null
  title: string | null
  collection: string | null
  collection_display: string | null
  part_label: string | null
  provenance: string
  wayback_timestamp: string | null
  original_url: string | null
  ocr_quality: string | null
  page_count: number | null
  byte_size: number | null
  /** When WE fetched the document — a preservation fact, not a document date. */
  fetched_at: string | null
  text_content: string | null
  text_length: number | null
  source_url: string | null
  pdf_url: string | null
  cover_letter_url: string | null
}

export type FbiDocumentResponse = {
  document: FbiDocumentDetail
}

export async function fetchFbiDocument(id: number): Promise<FbiDocumentResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fbi/document failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FbiDocumentResponse
}

export type FbiAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type FbiAmaSynthesis = {
  answer_markdown: string
  document_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

/** Scope for /corpus/fbi/plan. Omit `description` for the full corpus — the
 *  Worker's default scope line carries the no-document-dates candor. */
export type FbiAmaScope = {
  document_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runFbiPlan(
  question: string,
  scope: FbiAmaScope,
  auth: AuthArg,
): Promise<FbiAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `FBI Records plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FbiAmaPlan
}

export async function runFbiExecute(
  token: string,
  auth: AuthArg,
  /** Client-generated id so the Worker's server-side trace log joins the same
   *  usage_log row the inline annotation later upserts onto. */
  interactionId?: string,
): Promise<FbiAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...(interactionId ? { interaction_id: interactionId } : {}),
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `FBI Records execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FbiAmaSynthesis
}

export type FbiDocumentSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function runFbiSummarizeDocument(
  id: number,
  auth: AuthArg,
): Promise<FbiDocumentSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/fbi/summarize-document`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `FBI Records summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FbiDocumentSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/eac/* — U.S. Election Assistance Commission spoke
 *
 * The documents eac.gov listed in its media index on 2026-10-13 (eac_documents,
 * about 9,200 rows). A TIERED corpus: every row carries `display`, 'full' or
 * 'link_only'. Works by the EAC and other federal agencies are 'full'; work by
 * states, test labs, manufacturers, commenters and other outside authors is
 * 'link_only' — searchable, but the Worker returns only its title, author
 * group, link and (where the route keeps it) date. The Worker enforces this
 * (worker/display.js); these types only describe what comes back, so every
 * field a link-only row loses is optional here and the UI must treat a missing
 * field as withheld, never as an error.
 *
 * No AI routes: plan/execute/summarize are off for EAC in the catalogue
 * (hub_ama, plan_execute, summarize = false), so no model reads EAC text.
 * ------------------------------------------------------------------------- */

/** 'full' | 'link_only'. Anything else is treated as link_only (the Worker's
 *  own rule: a missing or unknown display value hides text, never shows it). */
export type EacDisplay = 'full' | 'link_only'

export type EacFacetCount = {
  value: string
  count: number
}

export type EacFacets = {
  document_count: number
  shown_in_full: number
  link_only: number
  /** Earliest / latest posted_date (YYYY-MM-DD). */
  earliest: string | null
  latest: string | null
  /** Shown labels ('Voting system test lab' ...) — filter with `value`. */
  author_groups: EacFacetCount[]
  /** MIME subtypes ('pdf', 'csv', 'vnd.ms-excel' ...). */
  file_types: EacFacetCount[]
  /** Top 60 folders by size. */
  folders: EacFacetCount[]
}

export async function fetchEacFacets(): Promise<EacFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/eac/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/eac/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as EacFacets
}

/**
 * One EAC row as /filter and /items-by-ids return it. A link-only row keeps
 * only id, title, author_group, display, source_url and numeric/boolean
 * columns (bytes, is_data_file); the string columns below that are marked
 * optional are dropped for it by the Worker.
 */
export type EacDocumentDisplayRow = {
  id: number
  title: string | null
  /** The shown author label (e.g. 'Voting system test lab'). */
  author_group: string | null
  display: EacDisplay | string
  /** The document on eac.gov. */
  source_url: string | null
  bytes?: number | null
  is_data_file?: boolean | null
  /** Full rows only. */
  file_id?: string | null
  file_name?: string | null
  file_type?: string | null
  folder?: string | null
  eac_category?: string[] | null
  /** YYYY-MM-DD. Full rows only on /filter and /items-by-ids. */
  posted_date?: string | null
  extract_kind?: string | null
  ocr_quality?: string | null
}

export type EacFilterFields = {
  search?: string
  /** Substring of the title. */
  title?: string
  /** Exact shown label from facets.author_groups. */
  authorGroup?: string
  /** Exact value from facets.file_types. */
  fileType?: string
  /** Exact value from facets.folders. */
  folder?: string
  /** One of the eac.gov library categories. */
  category?: string
  display?: EacDisplay
  /** YYYY-MM-DD bounds on posted_date. */
  from?: string
  to?: string
}

export type EacFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: EacDocumentDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runEacFilter(
  fields: EacFilterFields,
  opts?: SearchBoxOptions,
): Promise<EacFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/eac/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/eac/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as EacFilterResult
}

/** A full document's detail (display = 'full'). */
export type EacDocumentDetail = EacDocumentDisplayRow & {
  display: 'full'
  other_listings?: unknown
  attached_meetings?: unknown
  /** Length of the whole text; text_content is capped at 500,000 chars. */
  text_length: number | null
  text_source: string | null
  page_count: number | null
  text_content: string | null
  text_truncated: boolean | null
}

/** What /corpus/eac/document returns for a link-only id: the link and no
 *  text, answered by the Worker's displayRouteGuard before the handler. */
export type EacLinkOnlyDocument = {
  id: string | number
  corpus: 'eac'
  display: 'link_only'
  author_group: string | null
  url: string | null
  title: string | null
  date: string | null
  text_withheld: true
  summary: null
  message: string
}

export type EacDocumentResponse =
  | { kind: 'full'; document: EacDocumentDetail }
  | { kind: 'link_only'; document: EacLinkOnlyDocument }

export async function fetchEacDocument(id: number): Promise<EacDocumentResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/eac/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/eac/document failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as
    | { document: EacDocumentDetail }
    | EacLinkOnlyDocument
  if ('document' in body && body.document && body.document.display === 'full') {
    return { kind: 'full', document: body.document }
  }
  // Anything that is not an explicit full document is shown as a link only.
  if ('document' in body && body.document) {
    const d = body.document as EacDocumentDisplayRow
    return {
      kind: 'link_only',
      document: {
        id: d.id,
        corpus: 'eac',
        display: 'link_only',
        author_group: d.author_group ?? null,
        url: d.source_url ?? null,
        title: d.title ?? null,
        date: d.posted_date ?? null,
        text_withheld: true,
        summary: null,
        message: 'This document is shown as a link only. RAGtime does not return or summarize its text.',
      },
    }
  }
  return { kind: 'link_only', document: body as EacLinkOnlyDocument }
}

/* ----------------------------------------------------------------------------
 * /corpus/fec/* — Federal Election Commission spoke (contract v1, 2026-11-16)
 *
 * BUILT AHEAD OF THE WORKER. `fec` is registered as `building` and these
 * routes are being added in a parallel ragtime-worker PR; the types below are
 * the contract both sides build to (ragtime-pipeline#147). All routes are POST
 * with a flat JSON body; the Worker answers 400 to unknown fields, so these
 * calls send only the fields the caller set.
 *
 * The FEC bulk summary files, one row per candidate ID or committee ID per
 * two-year cycle (fec_candidates, fec_committees, fec_linkages,
 * fec_candidate_totals, fec_candidate_summary, fec_pac_party_totals).
 *
 * Data rules the types carry (ragtime-dev docs/briefs/fec-query-design.md):
 * - Amounts arrive as STRINGS, exactly as Postgres numeric prints them
 *   ("206593947.75"). They are typed `FecAmount` and must never go through
 *   Number(): no float rounding, and no derived figures.
 * - Every data row carries `source`: the FEC file it came from and the line.
 * - Codes are as filed (party "DEM", office "S", cmte_tp "O").
 * - Counts are of candidate IDs (or committee IDs), never of people.
 * ------------------------------------------------------------------------- */

export type FecKind = 'candidate' | 'committee'

/** An amount exactly as Postgres numeric prints it, e.g. "206593947.75".
 *  A string on purpose: never parse it to a number. */
export type FecAmount = string | null

/** Where a row came from: the FEC bulk file (kind + cycle), its URL, the line
 *  in that file, and the file's SHA-256 (fec_source_files). */
export type FecSource = {
  /** cn, cm, ccl, weball, webl, webk, candidate_summary */
  kind: string
  cycle: number
  url: string | null
  line: number | null
  sha256: string | null
}

export type FecFilterFields = {
  kind: FecKind
  /** Name words (websearch syntax) or an exact ID (S0GA00559, C00123456). */
  search?: string
  /** One cycle, named by its even year. */
  cycle?: number
  cycleFrom?: number
  cycleTo?: number
  // candidate filters
  /** 'H' | 'S' | 'P' */
  office?: string
  /** Two-letter state (candidate office state, or committee cmte_st). */
  state?: string
  /** Party code as filed ('DEM'); candidates and committees. */
  party?: string
  /** cand_status as filed. */
  status?: string
  electionYear?: number
  // committee filters
  /** cmte_tp as filed. */
  cmteType?: string
  /** cmte_dsgn as filed. */
  designation?: string
  /** Default 25, max 100. */
  limit?: number
  offset?: number
}

/** /filter row for a candidate ID: name/office/party from its latest cycle. */
export type FecCandidateRow = {
  id: string
  name: string | null
  office: string | null
  state: string | null
  district: string | null
  party: string | null
  status: string | null
  latest_cycle: number
  /** Every cycle the ID appears in, ascending. */
  cycles: number[]
  /** Principal campaign committee ID in the latest cycle. */
  pcc: string | null
}

/** /filter row for a committee ID: fields from its latest cycle. */
export type FecCommitteeRow = {
  id: string
  name: string | null
  type: string | null
  designation: string | null
  party: string | null
  state: string | null
  connected_org: string | null
  /** Linked candidate ID in the latest cycle. */
  cand_id: string | null
  latest_cycle: number
  cycles: number[]
}

/** When the FEC data was last fetched: the newest staged file the tables
 *  hold. `fetched` is YYYY-MM-DD; `loaded` is the load's timestamp. The page
 *  shows it as the "as of" date (the 2026 cycle is incomplete). */
export type FecAsOf = { fetched: string | null; loaded: string | null }

type FecPage<K extends FecKind, R> = {
  kind: K
  /** Distinct IDs matching, not cycle rows. */
  total: number
  limit: number
  offset: number
  /** Optional so an older Worker without it still parses. */
  as_of?: FecAsOf
  results: R[]
}

export type FecFilterResult =
  | FecPage<'candidate', FecCandidateRow>
  | FecPage<'committee', FecCommitteeRow>

/** `value` is null for IDs with no value in that field; those are counted too. */
export type FecFacetCount = { value: string | number | null; count: number }

export type FecFacets = {
  kind: FecKind
  total: number
  as_of?: FecAsOf
  /** Candidate: cycle, office, state, party, status. Committee: cycle,
   *  cmteType, designation, party. Counts are distinct IDs. */
  facets: Record<string, FecFacetCount[]>
}

async function fecPost<T>(route: string, body: unknown): Promise<T> {
  const r = await workerFetch(`${workerUrl()}/corpus/fec/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/fec/${route} failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as T
}

/** Drop unset fields so the Worker's unknown-field check never sees them. */
function fecFields<T extends object>(fields: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(fields) as [keyof T, T[keyof T]][]) {
    if (v === undefined || v === null || v === '') continue
    out[k] = v
  }
  return out
}

export function runFecFilter(fields: FecFilterFields): Promise<FecFilterResult> {
  return fecPost<FecFilterResult>('filter', fecFields(fields))
}

/** Facet counts for the same filters as /filter (limit/offset are not sent). */
export function fetchFecFacets(
  fields: Omit<FecFilterFields, 'limit' | 'offset'>,
): Promise<FecFacets> {
  const { limit: _l, offset: _o, ...rest } = fields as FecFilterFields
  void _l
  void _o
  return fecPost<FecFacets>('facets', fecFields(rest))
}

/** A row of fec_candidates (one cycle of one candidate ID). */
export type FecCandidateCycle = {
  cycle: number
  name: string | null
  party: string | null
  election_year: number | null
  office: string | null
  state: string | null
  district: string | null
  /** Incumbent / challenger / open seat code. */
  ici: string | null
  status: string | null
  /** Principal campaign committee ID. */
  pcc: string | null
  address: {
    st1: string | null
    st2: string | null
    city: string | null
    st: string | null
    zip: string | null
  } | null
  source: FecSource
}

/**
 * A row of an FEC summary table, keyed by the FEC's own field names (lower
 * case, as the schema stores them: ttl_receipts, coh_cop …). Amounts are
 * strings; the shape is open because the Worker sends every column.
 */
export type FecSummaryRow = {
  cycle: number
  source_kind?: string
  source: FecSource
  [field: string]: unknown
}

/** One fec_candidate_totals row; source_kind 'webl' or 'weball'. */
export type FecCandidateTotalsRow = FecSummaryRow & { source_kind: 'webl' | 'weball' | string }

export type FecCandidateCommitteeLink = {
  cycle: number
  cmte_id: string
  cmte_name: string | null
  cmte_tp: string | null
  cmte_dsgn: string | null
  linkage_id: number | string
  source: FecSource
}

/** A row of view fec_shared_principal_committee: candidate IDs that share one
 *  principal committee in one cycle. A flag for review, never a merge. */
export type FecSharedPrincipalCommittee = {
  cycle: number
  cand_pcc: string
  cand_ids: string[]
  cand_names: (string | null)[]
  n: number
}

export type FecCandidateDetail = {
  id: string
  /** Newest first. */
  cycles: FecCandidateCycle[]
  /** webl and weball rows, newest cycle first. */
  totals: FecCandidateTotalsRow[]
  /** fec_candidate_summary rows, newest first. */
  summary: FecSummaryRow[]
  committees: FecCandidateCommitteeLink[]
  shared_principal_committee: FecSharedPrincipalCommittee[]
}

export function fetchFecCandidate(id: string): Promise<FecCandidateDetail> {
  return fecPost<FecCandidateDetail>('candidate', { id })
}

/** A row of fec_committees (one cycle of one committee ID). */
export type FecCommitteeCycle = {
  cycle: number
  name: string | null
  treasurer: string | null
  /** The Worker's address object (st1, st2, city, st, zip) or a string. */
  address: Record<string, string | null> | string | null
  designation: string | null
  type: string | null
  party: string | null
  filing_freq: string | null
  org_type: string | null
  connected_org: string | null
  cand_id: string | null
  source: FecSource
}

export type FecCommitteeCandidateLink = {
  cycle: number
  cand_id: string
  cand_name: string | null
  office: string | null
  state: string | null
  linkage_id: number | string
  source: FecSource
}

export type FecCommitteeDetail = {
  id: string
  /** Newest first. */
  cycles: FecCommitteeCycle[]
  /** fec_pac_party_totals (webk) rows, newest first. */
  totals: FecSummaryRow[]
  candidates: FecCommitteeCandidateLink[]
  /** True when the committee is designated J (joint fundraiser) in any cycle. */
  joint_fundraiser: boolean
}

export function fetchFecCommittee(id: string): Promise<FecCommitteeDetail> {
  return fecPost<FecCommitteeDetail>('committee', { id })
}

export type FecItemRow =
  | (FecCandidateRow & { kind: 'candidate' })
  | (FecCommitteeRow & { kind: 'committee' })

/** Rows for "candidate:<id>" / "committee:<id>" ids, in input order; unknown
 *  ids are omitted. Max 100. */
export async function fetchFecItemsByIds(ids: readonly string[]): Promise<FecItemRow[]> {
  if (ids.length === 0) return []
  const body = await fecPost<{ results: FecItemRow[] }>('items-by-ids', { ids })
  return body.results
}

/* ----------------------------------------------------------------------------
 * /corpus/state_codes/* — State Codes spoke (PROPOSED: not yet in the Worker)
 *
 * ONE slug ("state_codes") over the codified law of states and the District,
 * one MEMBER per jurisdiction, the way commentary is one slug over its
 * publications. The first and only member is `dc`: the D.C. Code, from
 * public.dc_code_sections (one row per section; the DC Council's codified
 * build, Title 99 left out). Later members are other states' codes.
 *
 * Nothing here is served yet. The Worker has a `dc_code` corpus (status
 * "building") with keyword and semantic search only (ragtime-worker#286); the
 * routes below are the contract the spoke is built against, following the
 * cfr / eac / commentary conventions, so the Worker can be built to match:
 *
 *   POST /corpus/state_codes/facets        { member? }            → StateCodesFacets
 *   POST /corpus/state_codes/filter        { fields, fallback? }  → StateCodesFilterResult
 *   POST /corpus/state_codes/section       { member, id }
 *                                       or { member, section_identifier }
 *                                                                  → { member, section }
 *   POST /corpus/state_codes/items-by-ids  { member, ids }        → { display_rows }
 *   POST /corpus/semantic-search           { corpus: 'state_codes:dc', ... }
 *
 * Every member-scoped call names its member, and every row says which member
 * it belongs to: two members' section ids are separate sequences and collide
 * (the commentary lesson), so navigation is driven off { member, id }.
 *
 * The status rule (DC Code query design, overriding rules 1 and 3): every
 * section carries `status`, and anything not `in_force` is flagged in the UI.
 * Not-in-force sections are returned unless the request asks to leave them
 * out (`inForceOnly`), and the reply always carries the status breakdown of
 * the whole match so the page can say what an exclusion left out.
 * ------------------------------------------------------------------------- */

/** The members of the state_codes corpus. Only the District for now. */
export type StateCodesMember = 'dc'

/**
 * A section's status, as the ingest classifies it (dc_code_sections.status).
 * Only `in_force` is live law; every other value is flagged. A
 * `not_yet_applicable` section has a start date in `applicable_on`.
 */
export type StateCodeStatus =
  | 'in_force'
  | 'repealed'
  | 'expired'
  | 'recodified'
  | 'reserved'
  | 'transferred'
  | 'omitted'
  | 'sunset'
  | 'not_funded'
  | 'not_applicable'
  | 'not_yet_applicable'
  | 'empty'

/** One title of a member's code, with its name exactly as the legislature
 *  writes it (tags such as "[Enacted title]" kept). */
export type StateCodeTitle = {
  /** Text, not a number: the D.C. Code has titles 27A, 28A and 29A. */
  num: string
  name: string
  section_count: number
  /** Of section_count, how many are in force. */
  in_force_count: number
  /** dc_code_containers.unit_status of the title: in_force, repealed,
   *  no_live_sections, reserved, empty or removed. */
  unit_status: string | null
}

export type StateCodeStatusCount = {
  value: StateCodeStatus | string
  count: number
}

/** One member's facets. */
export type StateCodesMemberFacet = {
  /** 'District of Columbia'. */
  label: string
  /** How the code is cited: 'D.C. Code'. */
  code_name: string
  section_count: number
  in_force_count: number
  /** YYYY-MM-DD. The law the loaded build reflects (the source's
   *  codified-date): changes after it are not in the text. */
  codified_date: string | null
  /** YYYY-MM-DD. When the source built that codification. */
  build_date: string | null
  /** Sections whose current text includes emergency or temporary law. */
  temporary_text_count: number
  /** In the code's own order (1, 2, …, 27, 27A, 28, 28A, …). */
  titles: StateCodeTitle[]
  /** Every status with at least one section, largest first. */
  statuses: StateCodeStatusCount[]
}

export type StateCodesFacets = {
  /** Keyed by member ('dc'). No top-level totals: aggregate across members. */
  members: Partial<Record<StateCodesMember, StateCodesMemberFacet>>
}

export async function fetchStateCodesFacets(
  member?: StateCodesMember,
): Promise<StateCodesFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/state_codes/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(member ? { member } : {}),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/state_codes/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as StateCodesFacets
}

/** One section as /filter and /items-by-ids return it. */
export type StateCodeSectionDisplayRow = {
  member: StateCodesMember | string
  id: number
  /** 'D.C. Code § 22-1307'. */
  citation: string | null
  /** '22-1307'. Stable across builds; what `recodified_to` points at. */
  section_identifier: string | null
  heading: string | null
  title_num: string | null
  title_name: string | null
  /** As the legislature writes it: 'Chapter 13. Assemblies, …'. */
  chapter: string | null
  status: StateCodeStatus | string
  /** section_identifier the rule moved to, for a recodified (or repealed and
   *  replaced) section; null when none is recorded. */
  recodified_to: string | null
  /** The current text includes emergency or temporary law. */
  has_temporary_text: boolean
  /** YYYY-MM-DD: when a not_yet_applicable section takes effect. */
  applicable_on: string | null
  /** YYYY-MM-DD: the law this section's build reflects. */
  codified_date: string | null
  text_length: number | null
}

export type StateCodesFilterFields = {
  /** Omit for every member (the page always sends one while DC is alone). */
  member?: StateCodesMember
  /** FTS over operative text + heading + citation (not notes or history). */
  search?: string
  /** A section number or citation: '22-1307', '§ 22-1307' or
   *  'D.C. Code § 22-1307'. The Worker reads the section number out of it
   *  and matches section_identifier exactly. */
  citation?: string
  /** Heading substring (ILIKE). */
  heading?: string
  /** Exact title_num ('22', '28A'). */
  title?: string
  /** Exact chapter number within the title (dc_code_sections.chapter_num:
   *  '13', '1A'). Needs `title`. */
  chapter?: string
  /** Exact status. */
  status?: StateCodeStatus
  /** true: leave out every section whose status is not in_force. The
   *  reply's status_counts still describe the whole match. */
  inForceOnly?: boolean
  /** true: only sections whose current text includes temporary law. */
  temporaryOnly?: boolean
}

export type StateCodesFilterResult = SearchBoxReply & {
  /** The member queried, or null when every member was. */
  member: string | null
  /** Member-qualified ('dc:123') when every member was queried, plain
   *  numbers when one. Navigate off display_rows, not ids. */
  ids: Array<number | string>
  display_rows: StateCodeSectionDisplayRow[]
  /** Matches returned (after inForceOnly). */
  count: number
  /** Every status in the match BEFORE inForceOnly is applied, so the page can
   *  say what it left out ("31 repealed sections hidden"). */
  status_counts: Partial<Record<StateCodeStatus, number>>
  generated_sql: string
  executed_sql: string
}

export async function runStateCodesFilter(
  fields: StateCodesFilterFields,
  opts?: SearchBoxOptions,
): Promise<StateCodesFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/state_codes/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/state_codes/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as StateCodesFilterResult
}

/** One entry of a section's enacting history, as the source records it
 *  (dc_code_sections.history). `eff` is the date the change took effect in
 *  law, the one date the query design keeps per change. */
export type StateCodeHistoryEntry = {
  /** The enacting document: 'D.C. Law 25-302'. */
  doc: string | null
  /** YYYY-MM-DD, effective in law. */
  eff: string | null
  /** YYYY-MM-DD, applicability date where the source gives one. */
  app: string | null
  /** Where in the enacting document: '§3|(a)'. */
  path: string | null
  target_path: string | null
  /** The annotation's own words, or a compact citation built from the
   *  attributes when the source gave none. */
  text: string | null
}

/** Full detail for one section. */
export type StateCodeSectionDetail = StateCodeSectionDisplayRow & {
  subchapter: string | null
  part: string | null
  /** 'Title 22 > Chapter 13. … > § 22-1307'. */
  structure_path: string | null
  /** The operative text only; the apparatus is in notes and history. */
  text_content: string | null
  /** The enacting-law credit line(s), as text. */
  source_credit: string | null
  /** Editor's notes, cross references, prior codifications … as text. */
  notes: string | null
  history: StateCodeHistoryEntry[] | null
  /** The source's own status words, raw: 'Repealed', 'Not Funded',
   *  'Applicable on January 1, 2027'. */
  source_reason: string | null
  /** YYYY-MM-DD, when the source built the codification this row is from. */
  build_date: string | null
}

/** Open a section by row id, or by section number (how `recodified_to`
 *  points at the section a rule moved to). */
export type StateCodeSectionRef =
  | { member: StateCodesMember | string; id: number }
  | { member: StateCodesMember | string; section_identifier: string }

export async function fetchStateCodeSection(
  ref: StateCodeSectionRef,
): Promise<StateCodeSectionDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/state_codes/section`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ref),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/state_codes/section failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { member: string; section: StateCodeSectionDetail }
  return body.section
}

/** items-by-ids for ONE member (ids are per-member sequences). Used to open
 *  a semantic, fallback or deep-linked result as a filter row. */
export async function fetchStateCodesItemsByIds(
  member: StateCodesMember | string,
  ids: readonly number[],
): Promise<StateCodeSectionDisplayRow[]> {
  if (ids.length === 0) return []
  const r = await workerFetch(`${workerUrl()}/corpus/state_codes/items-by-ids`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ member, ids }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/state_codes/items-by-ids failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { display_rows: StateCodeSectionDisplayRow[] }
  return body.display_rows
}

/* ----------------------------------------------------------------------------
 * /corpus/sanctions/* — Sanctions spoke (brief #15)
 *
 * The FIRST CROSS-CORPUS SPOKE. Three data legs behind one slug:
 *   1. ofac_sdn_entities — OFAC's SDN + consolidated lists (~19.6K entries),
 *      synced nightly. The dedicated ENTITY PANE (locked decision #2).
 *   2. ofac_guidance — 1,475 OFAC-published documents (FAQs, enforcement
 *      actions, general licenses). The spoke's own document corpus.
 *   3. The FR SANCTIONS SLICE — federal_register_documents queried IN PLACE
 *      with a versioned predicate (~4.2K docs). Slice rows are FR display
 *      rows; document detail + items-by-ids REUSE /corpus/fr/*.
 *
 * The candor stack every surface here respects:
 * - SCREENING CANDOR: the Worker returns `screening_note` (the pinned note +
 *   the LIVE data-as-of date) on every entity-leg response — render it
 *   visibly, never buried. OFAC's official Sanctions List Search is the
 *   authoritative screening source; our copy lags it.
 * - publish_date is the COPY-FRESHNESS stamp (one value corpus-wide), NOT a
 *   designation date. Never render it as "listed on"/"since"; designation
 *   dates live in FR designation notices.
 * - CURRENT-LIST-ONLY coverage: delisted entities vanish. Absence here is
 *   never clearance.
 * ------------------------------------------------------------------------- */

export type SanctionsFacetCount = {
  value: string
  count: number
}

export type SanctionsEoCount = {
  value: number
  count: number
}

export type SanctionsEntityFacets = {
  entity_count: number
  /** max(publish_date) — the live copy-freshness stamp. Surface prominently. */
  data_as_of: string | null
  /** The pinned screening candor note with the data-as-of appended (Worker-
   *  composed; unit-test-pinned server-side — render verbatim). */
  screening_note: string
  /** 'sdn' | 'consolidated' with counts. */
  list_types: SanctionsFacetCount[]
  /** 'entity' | 'individual' | 'vessel' | 'aircraft' with counts. */
  entity_types: SanctionsFacetCount[]
  /** Top ~40 program tags ('SDGT', 'RUSSIA-EO14024', …). */
  programs: SanctionsFacetCount[]
  /** Top ~30 executive orders behind listings. */
  eo_numbers: SanctionsEoCount[]
}

export async function fetchSanctionsEntityFacets(): Promise<SanctionsEntityFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/entity-facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/entity-facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsEntityFacets
}

export type SanctionsEntityDisplayRow = {
  id: number
  /** OFAC's own stable identifier — links to sanctionssearch.ofac.treas.gov. */
  ofac_uid: string | null
  primary_name: string | null
  /** 'entity' | 'individual' | 'vessel' | 'aircraft'. */
  entity_type: string | null
  /** a.k.a. names — the alias line is core to reading a sanctions hit. */
  aliases: string[] | null
  programs: string[] | null
  eo_numbers: number[] | null
  /** 'sdn' | 'consolidated'. */
  list_type: string | null
  /** ⚠ COPY-FRESHNESS stamp (when OFAC published the list data we hold) —
   *  NOT a designation date. Never render as "listed on". */
  publish_date: string | null
}

export type SanctionsEntityFilterFields = {
  /** Alias-aware name search (FTS + substring over the search blob). */
  search?: string
  /** Exact program tag ('SDGT', 'RUSSIA-EO14024', …). */
  program?: string
  /** Executive order number (14024). */
  eoNumber?: number
  /** 'sdn' | 'consolidated'. */
  listType?: string
  /** 'entity' | 'individual' | 'vessel' | 'aircraft'. */
  entityType?: string
}

export type SanctionsEntityFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: SanctionsEntityDisplayRow[]
  count: number
  data_as_of: string | null
  screening_note: string
  generated_sql: string
  executed_sql: string
}

export async function runSanctionsEntityFilter(
  fields: SanctionsEntityFilterFields,
): Promise<SanctionsEntityFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/entity-filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/entity-filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsEntityFilterResult
}

/** Full entity card — the heavyweight jsonb columns load here only. The
 *  jsonb shapes come from OFAC's Sanctions List Service; the UI renders them
 *  defensively (unknown keys tolerated). */
export type SanctionsEntityDetail = {
  id: number
  ofac_uid: string | null
  primary_name: string | null
  entity_type: string | null
  aliases: string[] | null
  addresses: unknown
  programs: string[] | null
  eo_numbers: number[] | null
  list_type: string | null
  list_names: string[] | null
  sanctions_programs_detail: unknown
  features: unknown
  identity_documents: unknown
  relationships: unknown
  remarks: string | null
  publish_date: string | null
}

export type SanctionsEntityResponse = {
  entity: SanctionsEntityDetail
  data_as_of: string | null
  screening_note: string
}

export async function fetchSanctionsEntity(
  ref: { id: number } | { ofac_uid: string },
): Promise<SanctionsEntityResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/entity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(ref),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/entity failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsEntityResponse
}

/* ── Guidance leg ─────────────────────────────────────────────────────────── */

export type SanctionsGuidanceFacets = {
  document_count: number
  earliest: string | null
  latest: string | null
  /** 31 docs carry no issued_date — any date bound silently excludes them;
   *  the count keeps that visible. */
  undated_count: number
  /** 'faq' | 'enforcement_action' | 'general_license' with counts. */
  guidance_types: SanctionsFacetCount[]
  programs: SanctionsFacetCount[]
  eo_numbers: SanctionsEoCount[]
}

export async function fetchSanctionsGuidanceFacets(): Promise<SanctionsGuidanceFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsGuidanceFacets
}

export type SanctionsGuidanceDisplayRow = {
  id: number
  source_key: string | null
  /** 'faq' | 'enforcement_action' | 'general_license'. */
  guidance_type: string | null
  /** OFAC's own number — FAQ 401, General License 8A, … */
  guidance_number: string | null
  title: string | null
  programs: string[] | null
  eo_numbers: number[] | null
  /** NULL on 31 docs — render as undated, never hide the row. */
  issued_date: string | null
  ocr_quality: string | null
  text_length: number | null
  source_url: string | null
}

export type SanctionsGuidanceFilterFields = {
  search?: string
  /** 'faq' | 'enforcement_action' | 'general_license'. */
  guidanceType?: string
  program?: string
  eoNumber?: number
  /** issued_date bounds (ISO). NOTE: bounds exclude the 31 undated docs. */
  from?: string
  to?: string
}

export type SanctionsGuidanceFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: SanctionsGuidanceDisplayRow[]
  count: number
  generated_sql: string
  executed_sql: string
}

export async function runSanctionsGuidanceFilter(
  fields: SanctionsGuidanceFilterFields,
  opts?: SearchBoxOptions,
): Promise<SanctionsGuidanceFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsGuidanceFilterResult
}

export type SanctionsGuidanceDetail = {
  id: number
  source_key: string | null
  guidance_type: string | null
  guidance_number: string | null
  title: string | null
  programs: string[] | null
  eo_numbers: number[] | null
  issued_date: string | null
  source_url: string | null
  body_text: string | null
  text_length: number | null
  ocr_quality: string | null
  metadata: unknown
}

export type SanctionsGuidanceDocumentResponse = {
  document: SanctionsGuidanceDetail
}

export async function fetchSanctionsGuidanceDocument(
  id: number,
): Promise<SanctionsGuidanceDocumentResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/document failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsGuidanceDocumentResponse
}

/* ── FR-slice leg ─────────────────────────────────────────────────────────── */

export type SanctionsFrAgencyCount = {
  slug: string
  name: string | null
  count: number
}

export type SanctionsFrFacets = {
  document_count: number
  earliest: string | null
  latest: string | null
  /** Version of the Worker's curated program/EO predicate. */
  predicate_version: number
  doc_types: SanctionsFacetCount[]
  agencies: SanctionsFrAgencyCount[]
  eo_numbers: SanctionsEoCount[]
}

export async function fetchSanctionsFrFacets(): Promise<SanctionsFrFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/fr-facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/fr-facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsFrFacets
}

export type SanctionsFrFilterFields = {
  search?: string
  /** 'rule' | 'proposed_rule' | 'notice'. */
  docType?: string
  /** Agency slug within the slice. */
  agencySlug?: string
  /** A single cited EO number. */
  eoNumber?: number
  /** publication_date bounds (ISO). */
  from?: string
  to?: string
}

/** Slice rows ARE Federal Register display rows (the Worker reuses
 *  FR_DISPLAY_COLS) — detail views go through /corpus/fr/document. */
export type SanctionsFrFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: FrDocumentDisplayRow[]
  count: number
  predicate_version: number
  generated_sql: string
  executed_sql: string
}

export async function runSanctionsFrFilter(
  fields: SanctionsFrFilterFields,
): Promise<SanctionsFrFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/fr-filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/sanctions/fr-filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SanctionsFrFilterResult
}

/* ── AMA: the 3-branch router (plan/execute) ──────────────────────────────── */

export type SanctionsAmaBranch = 'entity' | 'prose' | 'count'

/** One retrieved passage in the prose branch's responsive set (returned at
 *  plan time — retrieval is free; synthesis is the charged step). Ids are
 *  leg-qualified: 'guidance:123' | 'fr:456'. */
export type SanctionsProseItem = {
  id: string
  title: string
  context: string | null
  date: string | null
  matched?: 'semantic' | 'keyword' | 'both'
  similarity: number | null
  snippet: string | null
  source_url?: string
}

/** Plan returned by /corpus/sanctions/plan. Branch-shaped:
 *  - entity: output_mode + queries (the guarded SDN SQL).
 *  - count:  queries (the guarded aggregate SQL); output_mode null.
 *  - prose:  items (the responsive passage set); queries null.
 *  Router/planning failures degrade to prose server-side, with the
 *  degradation note riding in candor_notes. */
export type SanctionsAmaPlan = {
  token: string
  branch: SanctionsAmaBranch
  /** The router's one-clause classification reason. */
  reason: string | null
  output_mode: AmaOutputMode | null
  approach_summary: string | null
  queries: AmaPlanQuery[] | null
  items: SanctionsProseItem[] | null
  candor_notes: string[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

/** One executed count-branch query, dual-output: the number AND the counted
 *  rows ship so the user can audit what was counted. */
export type SanctionsCountQueryResult = {
  label: string
  sql: string
  total_rows: number
  was_truncated: boolean
  error: string | null
  rows: Record<string, unknown>[]
}

export type SanctionsEntityAmaSynthesis = {
  branch: 'entity'
  answer_markdown: string
  entity_ids: number[] | null
  /** Leads with the pinned screening note + live data-as-of (server-appended). */
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  data_as_of: string | null
  _cost_cents?: number
  _balance_cents?: number
}

export type SanctionsCountAmaSynthesis = {
  branch: 'count'
  answer_markdown: string
  candor_notes: string[]
  approach_summary: string | null
  queries: SanctionsCountQueryResult[]
  data_as_of: string | null
  _cost_cents?: number
  _balance_cents?: number
}

export type SanctionsProseAmaSynthesis = {
  branch: 'prose'
  answer_markdown: string
  /** The cited subset of the plan's items, by qualified id. */
  source_ids: string[]
  candor_notes: string[]
  _cost_cents?: number
  _balance_cents?: number
}

export type SanctionsAmaSynthesis =
  | SanctionsEntityAmaSynthesis
  | SanctionsCountAmaSynthesis
  | SanctionsProseAmaSynthesis

/** v1 AMA is full-corpus — the endpoint takes no scope (deliberate worker
 *  deferral; scope narrowing revisits with v2). */
export async function runSanctionsPlan(
  question: string,
  auth: AuthArg,
): Promise<SanctionsAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Sanctions plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as SanctionsAmaPlan
}

export async function runSanctionsExecute(
  token: string,
  auth: AuthArg,
  /** Client-generated id so the Worker's server-side trace log joins the same
   *  usage_log row the inline annotation later upserts onto. */
  interactionId?: string,
): Promise<SanctionsAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/sanctions/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...(interactionId ? { interaction_id: interactionId } : {}),
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Sanctions execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as SanctionsAmaSynthesis
}

/* ----------------------------------------------------------------------------
 * /corpus/frus/* — FRUS (Foreign Relations of the United States) spoke
 *
 * Final v1 spoke. Two tables in the corpus: frus_documents (314K docs) +
 * frus_volumes (694 volumes; 552 with docs loaded, 142 placeholder for the
 * lagging-publication tail). Atomic unit is the document; the natural
 * browse spine is the volume.
 * ------------------------------------------------------------------------- */

export type FrusClassificationCount = {
  value: string
  count: number
}

export type FrusFacets = {
  document_count: number
  volume_count: number
  /** Volumes with at least one loaded document (552 of 694 today). */
  volumes_with_docs: number
  /** Earliest doc_date (YYYY-MM-DD). */
  earliest: string
  /** Most recent doc_date (YYYY-MM-DD). */
  latest: string
  /** ~102 distinct sub_series values, e.g. "1969-1976", "Truman". */
  sub_series: string[]
  /** Classification enum: Secret / Confidential / Top Secret / etc. */
  classifications: FrusClassificationCount[]
}

export async function fetchFrusFacets(): Promise<FrusFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/frus/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/frus/facets failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FrusFacets
}

export type FrusDocumentDisplayRow = {
  id: number
  title: string | null
  doc_date: string | null
  volume_id: string | null
  place_name: string | null
  classification: string | null
  /** Canonical history.state.gov URL. 100% populated in the corpus (verified
   *  empirically). Added to the display row in PR 4v so every surface that
   *  mentions a FRUS document can carry the audit link without an extra
   *  detail fetch (brief #1 §4b auditability). */
  source_url: string | null
  text_length: number | null
}

export type FrusFilterFields = {
  search?: string
  title?: string
  /** Exact match on volume_id (e.g. "frus1969-76v01"). */
  volumeId?: string
  /** Exact match through frus_volumes JOIN. */
  subSeries?: string
  /** Exact match on classification. */
  classification?: string
  /** ISO YYYY-MM-DD lower bound on doc_date. */
  from?: string
  /** ISO YYYY-MM-DD upper bound. */
  to?: string
  /** Substring on place_name. */
  place?: string
}

export type FrusFilterResult = SearchBoxReply & {
  ids: number[]
  display_rows: FrusDocumentDisplayRow[]
  count: number
  /** How many of the newest matches were ranked by relevance when the search
   *  box had words; null for a browse. Absent on a worker that predates it. */
  rank_pool?: number | null
  generated_sql: string
  executed_sql: string
}

export async function runFrusFilter(
  fields: FrusFilterFields,
  opts?: SearchBoxOptions,
): Promise<FrusFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/frus/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: searchBoxBody(fields, opts),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/frus/filter failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as FrusFilterResult
}

/** Persons jsonb field — one entry per person mentioned/involved. The
 *  exact shape varies across volumes (the corpus is historical XML).
 *  Render as best-effort: prefer canonical fields, fall back to JSON
 *  stringification for unfamiliar shapes. */
export type FrusPerson = {
  id?: string
  name?: string
  role?: string
  [k: string]: unknown
}

export type FrusDocumentDetail = {
  id: number
  volume_id: string | null
  element_id: string | null
  doc_number: string | null
  title: string | null
  doc_date: string | null
  doc_datetime_min: string | null
  doc_datetime_max: string | null
  place_name: string | null
  source_note: string | null
  classification: string | null
  text_content: string | null
  text_length: number | null
  persons: FrusPerson[] | null
  glossary: unknown
  footnotes: unknown
  source_url: string | null
  /** From the JOINed frus_volumes row. */
  volume_title: string | null
  sub_series: string | null
  volume_number: string | null
  volume_content_date_min: string | null
  volume_content_date_max: string | null
}

export async function fetchFrusDocument(id: number): Promise<FrusDocumentDetail> {
  const r = await workerFetch(`${workerUrl()}/corpus/frus/document`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/frus/document failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { document: FrusDocumentDetail }
  return body.document
}

/* ----------------------------------------------------------------------------
 * FRUS AI modes (PR 4r) — narrative synthesis + summarize-one-document
 *
 * Brief #5 §3 names three asymmetric flagships (narrative = paradigmatic;
 * coverage/existence + specific document retrieval secondary). All three
 * are served via ONE claude_ama mode whose `output_mode` discriminator
 * (`narrative` / `hybrid` / `list`) maps to the flagships internally per
 * the "no query-architecture buttons" principle.
 * ------------------------------------------------------------------------- */

export type FrusAmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

export type FrusAmaSynthesis = {
  answer_markdown: string
  /** Non-null only for `list` / `hybrid` output modes. The FRUS-specific
   *  field name; opinion_ids / cl_ids on other spokes. */
  document_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

/** FRUS scope. The Worker caps the inline document_ids list at 25K; over
 *  that the executor refuses with a "narrow further" error. */
export type FrusAmaScope = {
  document_ids?: number[] | null
  is_full_db?: boolean
  count?: number
  description?: string
}

export async function runFrusPlan(
  question: string,
  scope: FrusAmaScope,
  auth: AuthArg,
): Promise<FrusAmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/frus/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `FRUS plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FrusAmaPlan
}

export async function runFrusExecute(
  token: string,
  auth: AuthArg,
): Promise<FrusAmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/frus/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `FRUS execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FrusAmaSynthesis
}

export type FrusDocumentSummary = {
  summary_markdown: string
  candor_notes: string[]
  was_truncated: boolean
  _cost_cents?: number
  _balance_cents?: number
}

export async function summarizeFrusDocument(
  id: number,
  auth: AuthArg,
): Promise<FrusDocumentSummary> {
  const r = await workerFetch(`${workerUrl()}/corpus/frus/summarize-document`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      id,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `FRUS summarize failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as FrusDocumentSummary
}

/* ----------------------------------------------------------------------------
 * /corpus/plan + /corpus/execute — agentic AMA ("claude_ama" mode)
 *
 * Two-pass surface. Phase 1 (plan) runs a planning LLM call against question +
 * scope, stores the plan server-side under an opaque `token`, and returns a
 * display copy (approach summary, output mode, candor notes, query labels) +
 * an estimated cost. Phase 2 (execute) runs the STORED plan's SQL against the
 * corpus and synthesizes the answer; the token is one-shot. Between the two
 * phases the UI shows a pre-flight modal (in paid mode) or just logs the
 * estimate (in BYOK mode) — legacy index.html behavior, faithfully ported.
 * ------------------------------------------------------------------------- */

/** Output shape decided by the agent during planning. */
export type AmaOutputMode = 'list' | 'narrative' | 'hybrid'

/** Per-query metadata returned in the plan's display copy. The SQL is shown
 *  for transparency (brief #6 §7b auditability); the Worker re-executes from
 *  the SERVER-STORED plan, not from this copy. */
export type AmaPlanQuery = { label: string; sql: string }

/** Plan returned by /corpus/plan. `token` is opaque — the Worker dereferences
 *  it during /corpus/execute. */
export type AmaPlan = {
  token: string
  output_mode: AmaOutputMode
  approach_summary: string
  candor_notes: string[]
  queries: AmaPlanQuery[]
  estimated_cost_cents: number
  _cost_cents?: number
  _balance_cents?: number
}

/** Synthesis returned by /corpus/execute. For `list` / `hybrid` mode the
 *  agent returns `cl_ids` — the narrowed subset. For `narrative` mode the
 *  rows pass through unchanged. */
export type AmaSynthesis = {
  answer_markdown: string
  /** Non-null only for `list` / `hybrid` outputs. */
  cl_ids: number[] | null
  candor_notes: string[]
  output_mode: AmaOutputMode
  query_summary: Array<{
    label: string
    total_rows: number
    was_truncated: boolean
  }>
  _cost_cents?: number
  _balance_cents?: number
}

/** Scope payload accepted by /corpus/plan. Either `cl_ids` (inlined for small
 *  scopes) or `scope_sql` (for large scopes); both omitted = the full corpus. */
export type AmaScope = {
  cl_ids?: number[] | null
  scope_sql?: string | null
  is_full_db?: boolean
  count?: number
  description?: string
}

/** Legacy index.html threshold — pre-flight modal only fires when the
 *  estimated cost exceeds this. Matches CONFIRM_THRESHOLD_CENTS in
 *  index.html v9.x. */
export const AMA_CONFIRM_THRESHOLD_CENTS = 25

export class WorkerAmaError extends Error {
  step: 'plan' | 'execute'
  status: number
  code?: string
  constructor(
    message: string,
    step: 'plan' | 'execute',
    status: number,
    code?: string,
  ) {
    super(message)
    this.name = 'WorkerAmaError'
    this.step = step
    this.status = status
    this.code = code
  }
}

export async function runClaudePlan(
  question: string,
  scope: AmaScope,
  auth: AuthArg,
): Promise<AmaPlan> {
  const r = await workerFetch(`${workerUrl()}/corpus/plan`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      question,
      scope,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Plan failed (${r.status})`,
      'plan',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as AmaPlan
}

export async function runClaudeExecute(
  token: string,
  auth: AuthArg,
): Promise<AmaSynthesis> {
  const r = await workerFetch(`${workerUrl()}/corpus/execute`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      token,
      // BYOK still carries the api key in the body; paid mode adds nothing
      // here since the JWT is on the Authorization header.
      ...authCredentialBody(auth),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    throw new WorkerAmaError(
      body.error?.message ?? `Execute failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as AmaSynthesis
}

/* ----------------------------------------------------------------------------
 * /corpus/cases — display rows by id-set
 *
 * Used by claude_ama when the synthesis returns narrowed cl_ids but the
 * incoming scope was the full corpus (no local row cache to filter against).
 * ------------------------------------------------------------------------- */

/* ----------------------------------------------------------------------------
 * /api/checkout — Stripe Checkout session for paid-tier top-up
 * ------------------------------------------------------------------------- */

/** Block sizes the Worker accepts (drives Stripe price-ID lookup). */
export type TopupBlock = '5' | '20' | '50'

export type CheckoutSession = {
  checkout_url: string
  session_id: string
}

/**
 * Start a Stripe Checkout session for the signed-in paid user. The Worker
 * returns a URL the user should be redirected to; on completion Stripe
 * sends them back to the configured success/cancel URL plus the webhook
 * fires asynchronously to credit the balance.
 *
 * `returnOrigin` is the current page's origin — the Worker validates it
 * against an allowlist (production + localhost dev) before using it as
 * the post-checkout redirect base. Caller passes window.location.origin.
 */
export async function startCheckout(opts: {
  block: TopupBlock
  sessionToken: string
  returnOrigin: string
}): Promise<CheckoutSession> {
  const r = await workerFetch(`${workerUrl()}/api/checkout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${opts.sessionToken}`,
    },
    body: JSON.stringify({
      block: opts.block,
      return_origin: opts.returnOrigin,
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string }
    }
    throw new Error(
      body.error?.message ?? `Checkout failed (${r.status})`,
    )
  }
  return (await r.json()) as CheckoutSession
}

export async function fetchCasesByIds(
  ids: readonly number[],
): Promise<CaseDisplayRow[]> {
  if (ids.length === 0) return []
  const r = await workerFetch(`${workerUrl()}/corpus/cases`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
  if (!r.ok) throw await corpusError(r, '/corpus/cases')
  const body = (await r.json()) as { rows: CaseDisplayRow[] }
  return body.rows
}

/* ----------------------------------------------------------------------------
 * /corpus/collections — curated litigation collections
 * ------------------------------------------------------------------------- */

/** Every litigation collection, with its size. */
export async function fetchCollections(): Promise<CollectionRef[]> {
  const r = await workerFetch(`${workerUrl()}/corpus/collections`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) throw await corpusError(r, '/corpus/collections')
  const body = (await r.json()) as { collections: CollectionRef[] }
  return body.collections
}

/** A collection member: CourtListener's display row plus the curated
 *  attributes the collection keeps for that case. */
export type CollectionCaseRow = CaseDisplayRow & {
  attributes: Record<string, unknown>
  member_source: string | null
  added_at: string | null
}

export type CollectionCasesPage = {
  collection: CollectionRef
  /** This page's members, in curation order. */
  rows: CollectionCaseRow[]
  /** Members on this page that CourtListener did not return. */
  missing: number[]
  total: number
  offset: number
  /** Pass as `offset` for the next page; null on the last. */
  next_offset: number | null
}

/** One page (≤100) of a collection's cases. */
export async function fetchCollectionCases(
  slug: string,
  opts: { offset?: number; limit?: number } = {},
): Promise<CollectionCasesPage> {
  const r = await workerFetch(`${workerUrl()}/corpus/collections/cases`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ slug, offset: opts.offset ?? 0, limit: opts.limit ?? 100 }),
  })
  if (!r.ok) throw await corpusError(r, '/corpus/collections/cases')
  return (await r.json()) as CollectionCasesPage
}

/* ----------------------------------------------------------------------------
 * /corpus/read-batch — per-case AI keep/drop judgment ("claude_read" mode)
 * ------------------------------------------------------------------------- */

/** One AI verdict on a case. Shape matches the Worker's parseReadBatch output. */
export type ReadVerdict = {
  cl_id: number
  keep: boolean
  reason: string
}

export type ReadBatchResult = {
  verdicts: ReadVerdict[]
  _cost_cents?: number
  _balance_cents?: number
}

/** Tuning knobs ported from index.html — small enough to be hand-curated and
 *  worth keeping near the orchestrator that uses them. */
export const READ_BATCH_SIZE = 25 // cases per /corpus/read-batch call
export const READ_CONCURRENCY = 4 // parallel in-flight calls
export const READ_MAX_BATCH = 25 // Worker hard cap per batch (LITIGATION_READ_BATCH_CAP)

/** Single /corpus/read-batch call against a slice of case IDs. */
export async function runReadBatch(
  criterion: string,
  clIds: readonly number[],
  auth: AuthArg,
): Promise<ReadBatchResult> {
  if (clIds.length === 0) return { verdicts: [] }
  if (clIds.length > READ_MAX_BATCH) {
    throw new Error(`Batch too large: ${clIds.length} > ${READ_MAX_BATCH}`)
  }
  const r = await workerFetch(`${workerUrl()}/corpus/read-batch`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      criterion,
      cl_ids: clIds,
    }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/read-batch failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as ReadBatchResult
}

/**
 * Orchestrator — reads all cases in `clIds` against `criterion`, batching to
 * READ_BATCH_SIZE and running READ_CONCURRENCY batches in flight at a time.
 * Calls `onProgress` after each completed batch so the UI can update a
 * "Reading N / M cases…" status line.
 *
 * On batch failure: that batch's cases get marked dropped with the error
 * message as the reason (same shape as legacy index.html). The orchestrator
 * itself does NOT throw — partial results are useful.
 */
export async function runClaudeRead(opts: {
  criterion: string
  clIds: readonly number[]
  auth: AuthArg
  onProgress?: (completed: number, total: number) => void
  signal?: AbortSignal
}): Promise<{ verdicts: Record<number, { keep: boolean; reason: string }> }> {
  const { criterion, clIds, auth, onProgress, signal } = opts
  const batches: number[][] = []
  for (let i = 0; i < clIds.length; i += READ_BATCH_SIZE) {
    batches.push([...clIds.slice(i, i + READ_BATCH_SIZE)])
  }
  const verdicts: Record<number, { keep: boolean; reason: string }> = {}
  let completed = 0
  onProgress?.(0, clIds.length)

  // Concurrency-limited fan-out. Each "worker" pulls the next index off a
  // shared cursor and runs its batch until none are left.
  let cursor = 0
  async function workerLoop() {
    while (true) {
      if (signal?.aborted) return
      const i = cursor++
      if (i >= batches.length) return
      const batch = batches[i]
      try {
        const r = await runReadBatch(criterion, batch, auth)
        for (const v of r.verdicts) {
          verdicts[v.cl_id] = { keep: v.keep, reason: v.reason }
        }
        for (const id of batch) {
          if (!(id in verdicts)) {
            verdicts[id] = { keep: false, reason: 'no judgment returned' }
          }
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        for (const id of batch) {
          verdicts[id] = { keep: false, reason: `batch failed: ${msg}` }
        }
      } finally {
        completed += batch.length
        onProgress?.(Math.min(completed, clIds.length), clIds.length)
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(READ_CONCURRENCY, batches.length) },
    () => workerLoop(),
  )
  await Promise.all(workers)
  return { verdicts }
}

/* ----------------------------------------------------------------------------
 * /corpus/entries — case detail
 * ------------------------------------------------------------------------- */

/** One docket entry row, shaped by the Worker's SELECT in corpusEntriesHandler. */
export type DocketEntryRow = {
  entry_number: number | null
  entry_date: string | null
  description: string | null
}

export type CaseEntriesResult = {
  entries: DocketEntryRow[]
  /** The docket's full entry count upstream. */
  total?: number
  /** True when only the newest entries were fetched. */
  truncated?: boolean
}

export async function fetchCaseEntries(clId: number): Promise<CaseEntriesResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/entries`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cl_id: clId }),
  })
  if (!r.ok) throw await corpusError(r, '/corpus/entries')
  return (await r.json()) as CaseEntriesResult
}

/* ----------------------------------------------------------------------------
 * Docket-entry rendering helpers (ported from index.html)
 * ------------------------------------------------------------------------- */

/**
 * Strip bracketed 6-10 digit PACER internal document IDs (they don't map to
 * public URLs) and normalize whitespace. Mirrors `renderDescription` in
 * index.html. Returns the cleaned plain text; callers wrap in their own
 * element + handle escaping (React handles that automatically).
 */
export function cleanEntryDescription(desc: string | null | undefined): string {
  if (!desc) return ''
  return String(desc)
    .replace(/\s*\[\d{6,10}\]\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Build a CourtListener deep-link to a specific docket entry. Mirrors
 * `entryLink` in index.html.
 *
 * The pattern `/<docket-id>/<entry-num>/<docket-slug>/` works for districts
 * with small entry numbers; circuits and very large entry numbers fall back
 * to the docket URL with an `#entry-N` anchor.
 */
export function entryDeepLink(
  clUrl: string | null | undefined,
  entryNum: number | null | undefined,
  court: string | null | undefined,
): string {
  if (!clUrl) return '#'
  const courtIsCircuit = court ? /^(ca\d+|cadc|cafc)$/.test(court) : false
  const isLargeEntryNum =
    entryNum != null && /^\d{6,}$/.test(String(entryNum))
  const m = clUrl.match(
    /^(https:\/\/www\.courtlistener\.com\/docket\/\d+)\/([^/?#]+)\/?$/,
  )
  if (m && !courtIsCircuit && !isLargeEntryNum && entryNum != null) {
    return `${m[1]}/${entryNum}/${m[2]}/`
  }
  return clUrl.replace(/\/?$/, '/') + `#entry-${entryNum ?? ''}`
}

/* ----------------------------------------------------------------------------
 * Court taxonomy helpers
 * ------------------------------------------------------------------------- */

/**
 * A court code is "circuit" if it matches the federal-circuit naming pattern
 * (ca1..ca11, cadc, cafc). Everything else is treated as a district court.
 * Mirrors `isCircuit` in the legacy index.html.
 */
export function isCircuitCourt(code: string): boolean {
  return /^(ca\d+|cadc|cafc)$/.test(code)
}

export type CourtPreset = 'all' | 'district' | 'circuit' | 'none'

/** Resolve a court preset to a set of selected court codes against the
 *  corpus's full court list. */
export function resolveCourtPreset(
  preset: CourtPreset,
  allCourts: readonly string[],
): string[] {
  if (preset === 'all') return [...allCourts]
  if (preset === 'none') return []
  if (preset === 'district') return allCourts.filter((c) => !isCircuitCourt(c))
  if (preset === 'circuit') return allCourts.filter((c) => isCircuitCourt(c))
  return []
}

/** Detect which preset (if any) a current selection matches. Returns null
 *  for custom selections. */
export function detectCourtPreset(
  selected: readonly string[],
  allCourts: readonly string[],
): CourtPreset | null {
  if (selected.length === allCourts.length) return 'all'
  if (selected.length === 0) return 'none'
  const district = allCourts.filter((c) => !isCircuitCourt(c))
  const circuit = allCourts.filter((c) => isCircuitCourt(c))
  if (
    selected.length === district.length &&
    selected.every((c) => !isCircuitCourt(c))
  ) {
    return 'district'
  }
  if (
    selected.length === circuit.length &&
    selected.every((c) => isCircuitCourt(c))
  ) {
    return 'circuit'
  }
  return null
}

/* ----------------------------------------------------------------------------
 * items-by-ids (PR 4v) — AMA cited-result polish
 *
 * AMA synthesis returns a list of <doc>_ids. PR 4q–4t shipped "Doc #N"
 * button stubs as a v1 shortcut. This endpoint per spoke returns the
 * metadata-rich display rows for an id list, in caller-supplied order,
 * so the AMA cited list can render with the same shape as the manual-
 * filter result list (Note 1 from Ben's testing pass; brief #1 §4b
 * auditability).
 * ------------------------------------------------------------------------- */

async function fetchItemsByIds<Row, Id = number>(
  url: string,
  ids: readonly Id[],
): Promise<Row[]> {
  if (ids.length === 0) return []
  const r = await workerFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`${url} failed (${r.status}): ${msg}`)
  }
  const body = (await r.json()) as { display_rows: Row[] }
  return body.display_rows
}

export function fetchUscItemsByIds(
  ids: readonly number[],
): Promise<UscSectionDisplayRow[]> {
  return fetchItemsByIds<UscSectionDisplayRow>(
    `${workerUrl()}/corpus/usc/items-by-ids`,
    ids,
  )
}

export function fetchCfrItemsByIds(
  ids: readonly number[],
): Promise<CfrSectionDisplayRow[]> {
  return fetchItemsByIds<CfrSectionDisplayRow>(
    `${workerUrl()}/corpus/cfr/items-by-ids`,
    ids,
  )
}

export function fetchOlcItemsByIds(
  ids: readonly number[],
): Promise<OlcOpinionDisplayRow[]> {
  return fetchItemsByIds<OlcOpinionDisplayRow>(
    `${workerUrl()}/corpus/olc/items-by-ids`,
    ids,
  )
}

export function fetchBooksItemsByIds(
  ids: readonly number[],
): Promise<BookDisplayRow[]> {
  return fetchItemsByIds<BookDisplayRow>(
    `${workerUrl()}/corpus/books/items-by-ids`,
    ids,
  )
}

export function fetchFrusItemsByIds(
  ids: readonly number[],
): Promise<FrusDocumentDisplayRow[]> {
  return fetchItemsByIds<FrusDocumentDisplayRow>(
    `${workerUrl()}/corpus/frus/items-by-ids`,
    ids,
  )
}

export function fetchLawfareItemsByIds(
  ids: readonly string[],
): Promise<LawfareArticleDisplayRow[]> {
  return fetchItemsByIds<LawfareArticleDisplayRow, string>(
    `${workerUrl()}/corpus/lawfare/items-by-ids`,
    ids,
  )
}

export function fetchPresidentialItemsByIds(
  ids: readonly number[],
): Promise<PresidentialDocumentDisplayRow[]> {
  return fetchItemsByIds<PresidentialDocumentDisplayRow>(
    `${workerUrl()}/corpus/presidential/items-by-ids`,
    ids,
  )
}

export function fetchFrItemsByIds(
  ids: readonly number[],
): Promise<FrDocumentDisplayRow[]> {
  return fetchItemsByIds<FrDocumentDisplayRow>(
    `${workerUrl()}/corpus/fr/items-by-ids`,
    ids,
  )
}

export function fetchFbiItemsByIds(
  ids: readonly number[],
): Promise<FbiDocumentDisplayRow[]> {
  return fetchItemsByIds<FbiDocumentDisplayRow>(
    `${workerUrl()}/corpus/fbi/items-by-ids`,
    ids,
  )
}

export function fetchEacItemsByIds(
  ids: readonly number[],
): Promise<EacDocumentDisplayRow[]> {
  return fetchItemsByIds<EacDocumentDisplayRow>(
    `${workerUrl()}/corpus/eac/items-by-ids`,
    ids,
  )
}

/** Entity rows for the sanctions AMA's cited-entity list — same display shape
 *  as the entity filter, caller order preserved. */
export function fetchSanctionsEntitiesByIds(
  ids: readonly number[],
): Promise<SanctionsEntityDisplayRow[]> {
  return fetchItemsByIds<SanctionsEntityDisplayRow>(
    `${workerUrl()}/corpus/sanctions/entities-by-ids`,
    ids,
  )
}

/** Guidance rows by id (semantic-pane opens, MLT opens, prose citations).
 *  FR-slice rows go through fetchFrItemsByIds — the slice reuses /corpus/fr/*. */
export function fetchSanctionsGuidanceItemsByIds(
  ids: readonly number[],
): Promise<SanctionsGuidanceDisplayRow[]> {
  return fetchItemsByIds<SanctionsGuidanceDisplayRow>(
    `${workerUrl()}/corpus/sanctions/items-by-ids`,
    ids,
  )
}

/**
 * Congress variant — the endpoint additionally needs the `collection`
 * discriminator (five collections share one spoke), so it doesn't go
 * through the shared ids-only helper above.
 */
export async function fetchCongressItemsByIds<C extends CongressCollection>(
  collection: C,
  ids: readonly number[],
): Promise<CongressDisplayRowMap[C][]> {
  if (ids.length === 0) return []
  const r = await workerFetch(`${workerUrl()}/corpus/congress/items-by-ids`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ collection, ids }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(
      `/corpus/congress/items-by-ids failed (${r.status}): ${msg}`,
    )
  }
  const body = (await r.json()) as { display_rows: CongressDisplayRowMap[C][] }
  return body.display_rows
}

/* ----------------------------------------------------------------------------
 * Semantic search (brief #9) — vector retrieval over the pgvector chunk
 * store, pilot corpora only. The spoke UI's segregated view calls this with
 * mode 'semantic' (vector-only) and pairs it with the spoke's own filter
 * path for the keyword pane; mode 'hybrid' (RRF-fused) is reserved for AI-
 * planner use.
 * ------------------------------------------------------------------------- */

export type SemanticCorpus =
  | 'olc'
  | 'frus'
  | 'lawfare'
  // Commentary spoke slug: ONE slug fanning over BOTH publication chunk corpora
  // (lawfare + executive_functions); ids come back publication-qualified
  // ('lawfare:123'). Replaces the standalone 'lawfare' slug for the spoke pane.
  | 'commentary'
  | 'presidential'
  | 'fr'
  | 'congress'
  // Collection-scoped congress slugs: gate the semantic pane to the spoke's
  // ACTIVE collection tab (bare 'congress' fans across all five — the hub's
  // shape, but a leak inside a collection tab: searching Hearings returned
  // laws and bills too, found 7/11).
  | 'congress:laws'
  | 'congress:bills'
  | 'congress:hearings'
  | 'congress:record'
  | 'congress:testimony'
  // FBI Records: fully embedded before the spoke shipped (1.3M chunks under
  // corpus 'fbi') — the semantic pane is live from day one.
  | 'fbi'
  // EAC: chunks under corpus 'eac'. Tiered — the Worker drops the snippet
  // (and context) of every link-only result; `display`/`author_group` say which.
  | 'eac'
  // State Codes (PROPOSED, not yet served): member-scoped like congress's
  // collection slugs, so a member's pane never returns another member's
  // sections. Ids come back plain (per-member). Results carry the section's
  // status fields (citation, status, recodified_to, has_temporary_text,
  // applicable_on, codified_date), as ragtime-worker#286 returns for dc_code.
  | 'state_codes:dc'
  // Sanctions: ONE slug fanning over the ofac_guidance chunk corpus (embed
  // campaign in flight — degrades gracefully until chunks land) + the fr
  // corpus's chunks post-filtered to the sanctions slice. Ids come back
  // leg-qualified ('guidance:123' / 'fr:456'); entities have no chunks.
  | 'sanctions'

export type SemanticSearchRow = {
  id: string
  title: string
  /** Corpus-appropriate context line (OLC: source; FRUS: place/volume;
   *  Lawfare: content type). */
  context: string | null
  date: string | null
  matched: 'semantic' | 'keyword' | 'both'
  score: number
  /** Cosine similarity of the best-matching chunk (vector branch only). */
  similarity: number | null
  /** Best-matching chunk text, structural header stripped. */
  snippet: string | null
  /** Tiered corpora (EAC) only: 'full' | 'link_only'. A link-only result
   *  arrives without snippet/context — show its title, date, author and link. */
  display?: string
  author_group?: string | null
  url?: string | null
  source_url?: string | null
  /** State codes only: the section's status fields ride along so a result
   *  that is not in force is flagged in the pane (StateCodeSectionDisplayRow). */
  citation?: string | null
  section_identifier?: string | null
  title_num?: string | null
  title_name?: string | null
  status?: string | null
  recodified_to?: string | null
  has_temporary_text?: boolean | null
  applicable_on?: string | null
  codified_date?: string | null
}

export type SemanticSearchResult = {
  corpus: SemanticCorpus
  query: string
  mode: 'semantic' | 'hybrid'
  results: SemanticSearchRow[]
  branches: {
    semantic: { count: number } | { error: string }
    keyword: { count: number } | { error: string } | { skipped: true }
  }
}

export async function runSemanticSearch(
  corpus: SemanticCorpus,
  query: string,
  opts?: { k?: number; mode?: 'semantic' | 'hybrid' },
): Promise<SemanticSearchResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/semantic-search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      corpus,
      query,
      k: opts?.k ?? 12,
      mode: opts?.mode ?? 'semantic',
    }),
  })
  if (!r.ok) {
    const msg = await safeErrorMessage(r)
    throw new Error(`/corpus/semantic-search failed (${r.status}): ${msg}`)
  }
  return (await r.json()) as SemanticSearchResult
}

/* ----------------------------------------------------------------------------
 * /corpus/<slug>/more-like-this — "More like this" pivot (briefs §3, decision #1)
 *
 * The seed document supplies the semantic anchor; the user's "in what way?"
 * axis answer (`prompt`) routes the search. The Worker classifies internally:
 *   - meaning  — overall similarity, seed-centroid kNN (zero model cost). Sent
 *                explicitly via the "overall similarity" chip (route:"meaning")
 *                or implied by an empty prompt.
 *   - compound — a stated theory / holding / event / topic. One model call reads
 *                the seed through that lens, extrapolates a feature query, and
 *                runs semantic search. Chosen by the router, never by the client
 *                (the client only ever sends "auto" or "meaning").
 *
 * Gated behind AI access like AMA (resolveCorpusAuth runs even for the meaning
 * route — product-coherence per decision #1 — and applies the per-IP limit).
 * ------------------------------------------------------------------------- */

/** A spoke that participates in "more like this". Mirrors the Worker's
 *  MORE_LIKE_THIS_CORPORA map; litigation pivots on the per-case digest. */
export type MoreLikeThisCorpus =
  | 'litigation'
  | 'olc'
  | 'frus'
  | 'lawfare'
  // Commentary pivots are PER-PUBLICATION — the Worker's MORE_LIKE_THIS_CORPORA
  // map keys the two publications as compound slugs (seed ids are plain
  // per-publication numbers; results carry source_url for the link-back).
  | 'commentary:lawfare'
  | 'commentary:executive_functions'
  | 'presidential'
  | 'fr'
  // Congress pivots are per-collection — the Worker's MORE_LIKE_THIS_CORPORA
  // map keys the five collections as compound slugs (verified live: the
  // error envelope lists them; /corpus/congress:laws/more-like-this routes).
  | 'congress:laws'
  | 'congress:bills'
  | 'congress:hearings'
  | 'congress:record'
  | 'congress:testimony'
  // FBI Records: spoke slug and doc_chunks corpus are both 'fbi'.
  | 'fbi'
  // EAC: spoke slug and chunk corpus are both 'eac' (catalogue mlt eac → eac).
  | 'eac'
  // Sanctions pivots are GUIDANCE-ONLY: the compound slug maps to the
  // ofac_guidance chunk corpus (seed ids are plain guidance ids). Entities
  // have no chunks (nothing to pivot on); FR-slice docs pivot through the fr
  // spoke's own 'fr' key.
  | 'sanctions:guidance'

export type MoreLikeThisRoute = 'meaning' | 'compound'

export type MoreLikeThisResultItem = {
  id: string
  title: string
  /** Corpus-appropriate context line (OLC: source; FRUS: place/volume; etc.). */
  context: string | null
  date: string | null
  /** Cosine similarity of the best-matching chunk. */
  similarity: number | null
  /** Best-matching chunk text, structural header stripped. */
  snippet: string | null
  /** Tiered corpora (EAC) only: 'full' | 'link_only'. A link-only result
   *  arrives without snippet/context — show its title, date, author and link. */
  display?: string
  author_group?: string | null
  url?: string | null
  source_url?: string | null
}

export type MoreLikeThisResult = {
  slug: string
  corpus: string
  /** What the Worker actually did — a compound prompt can resolve to meaning. */
  route: MoreLikeThisRoute
  seed: { id: string; title: string | null }
  /** One sentence naming what the results are matched on — shown to the user. */
  lens: string
  prompt: string | null
  results: MoreLikeThisResultItem[]
  /** True when the result set is full at the current k and k < the 50 max. */
  widen_available: boolean
  /** Honesty caveat — set when the axis implies a relation (cites/agrees/
   *  responds-to) or style that similarity genuinely can't see (brief §5). */
  note?: string
  /** Compound route only: the extrapolated feature query the Worker searched. */
  query?: string
  /** Compound route only: exact literal terms worth matching verbatim. */
  keywords?: string
  _cost_cents?: number
  _balance_cents?: number
}

export type MoreLikeThisRequest = {
  slug: MoreLikeThisCorpus
  /** The seed document id (OLC opinion id, FRUS doc id, litigation cl_id, …). */
  seedId: number
  /** The user's "more like this in what way?" answer. Empty → overall similarity. */
  prompt?: string
  /** "auto" lets the router classify; "meaning" forces zero-model overall
   *  similarity. "compound" is chosen internally by the router, never sent. */
  route?: 'auto' | 'meaning'
  /** Result count (Worker default 25, max 50). "Widen" re-runs at the max. */
  k?: number
}

export async function runMoreLikeThis(
  req: MoreLikeThisRequest,
  auth: AuthArg,
): Promise<MoreLikeThisResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/${req.slug}/more-like-this`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: JSON.stringify({
      ...authBody(auth),
      seed_id: req.seedId,
      prompt: req.prompt ?? '',
      route: req.route ?? 'auto',
      ...(req.k != null ? { k: req.k } : {}),
    }),
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as {
      error?: { message?: string; code?: string }
    }
    // Reuse WorkerAmaError so spoke UIs surface error.message/code uniformly
    // (MLT bills like AMA and shares the same auth/error envelope).
    throw new WorkerAmaError(
      body.error?.message ?? `More like this failed (${r.status})`,
      'execute',
      r.status,
      body.error?.code,
    )
  }
  return (await r.json()) as MoreLikeThisResult
}

/* ----------------------------------------------------------------------------
 * /corpus/books/* — the book catalogue (ragtime-worker#145)
 *
 * The Library of Congress bibliographic catalogue: 10,543,015 records from
 * LC's *Books All* bulk MARC, a 2016 snapshot. A MAP of books, not their
 * contents — there is no full text, no chunks and no embeddings, so this
 * corpus has no semantic pane, no AI modes and no more-like-this. Design:
 * ragtime-dev `docs/briefs/book-corpus-query-architecture.md`.
 *
 * Three things every surface over these routes has to carry, because the
 * routes carry them:
 * - `count_is_floor`: a broad filter cannot be counted exactly against
 *   10.5M rows, so the Worker caps the id set at 10,000 and says so. A
 *   floor rendered as a total is a false statement about the catalogue.
 * - `coverage` on /facets: each sparse field ships with its denominator
 *   (audience is coded on 3.9% of records), so a filter on it can say how
 *   much of the catalogue it can see at all.
 * - `limits` on /facets: the snapshot date and the incompleteness inside
 *   it, as the Worker's own prose. Render it; don't restate it.
 * ------------------------------------------------------------------------- */

export type BooksFacetCount = { value: string; count: number }

/** A field's coverage: how many records carry it, out of how many. */
export type BooksCoverage = { present: number; total: number }

export type BooksFacets = {
  record_count: number
  pub_year_min: number | undefined
  pub_year_max: number | undefined
  /** The source file's year token — 2016. The catalogue's edition, not a freshness date. */
  source_vintage: number | undefined
  /** Works published on or before this year are likely public domain in the
   *  US. Computed by the Worker from the current year; a routing heuristic,
   *  never a legal determination. */
  public_domain_floor: number
  /** MARC 008/35-37 three-letter codes ('eng', 'ger'). */
  languages: BooksFacetCount[]
  /** MARC 008/22, with the Worker's label ('c' → 'pre-adolescent (grades 4-8)'). */
  audiences: { value: string; label: string | null; count: number }[]
  /** Decade → record count, ascending. */
  decades: BooksFacetCount[]
  /** Which kinds of subject heading records carry (topical, personal, geographic, genre …). */
  subject_kinds: BooksFacetCount[]
  /** Keyed by column name: audience, language, page_count, illustrations,
   *  subject_strings, contributors, isbn, lccn_normalized, … */
  coverage: Record<string, BooksCoverage>
  /** The catalogue's known limits, as prose — rendered verbatim. */
  limits: string[]
  facets_computed_at: string | null
}

export async function fetchBooksFacets(): Promise<BooksFacets> {
  const r = await workerFetch(`${workerUrl()}/corpus/books/facets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) throw await corpusError(r, '/corpus/books/facets')
  return (await r.json()) as BooksFacets
}

export type BookDisplayRow = {
  id: number
  lccn: string | null
  lccn_normalized: string | null
  title: string | null
  subtitle: string | null
  uniform_title: string | null
  /** Main entry first, then added entries — personal and corporate. MARC
   *  punctuation included ('Wittes, Benjamin.'). Roles are on the record. */
  authors: string[] | null
  publisher: string | null
  /** As catalogued — 'c1974', '[1998?]'. */
  pub_date: string | null
  /** Best-effort four-digit year. */
  pub_date_normalized: number | null
  edition: string | null
  classification: string | null
  language: string | null
  original_language: string | null
  audience: string | null
  /** MARC 300 $a — 'xii, 364 p.'. */
  extent: string | null
  page_count: number | null
  /** True when the record has illustration prose (300 $b). */
  illustrated: boolean | null
  series: string[] | null
  subject_strings: string[] | null
  isbn: string[] | null
  /** Uniform-title-or-title + first author. An edition hint, not an identifier. */
  work_cluster_key: string | null
}

export type BooksFilterFields = {
  /** Full-text over title, subtitle, authors and subject headings. */
  search?: string
  title?: string
  /** An exact name in catalogue form — 'Goldsmith, Jack'. No fuzzy matching, by design. */
  author?: string
  /** Substring over the subject headings. */
  subject?: string
  /** The whole heading, subdivisions included. */
  subjectExact?: string
  /** An exact LC class number ('KF9223'). */
  classification?: string
  /** A class range, letters only ('KF'). */
  classificationPrefix?: string
  /** Three-letter MARC code ('ger'). */
  language?: string
  /** The language a translation came from. */
  originalLanguage?: string
  uniformTitle?: string
  series?: string
  /** MARC 008/22 single character. */
  audience?: string
  yearFrom?: number
  yearTo?: number
  pagesMin?: number
  pagesMax?: number
  illustrated?: boolean
  likelyPublicDomain?: boolean
  lccn?: string
  isbn?: string
}

export type BooksFilterResult = SearchBoxReply & {
  ids: number[]
  /** The first 500 of `ids`, as display rows. */
  display_rows: BookDisplayRow[]
  /** Exact unless `count_is_floor`, when it is the 10,000-id cap. */
  count: number
  /** True when the filter matched more than the Worker will count. */
  count_is_floor: boolean
  catalogue_vintage: number
  generated_sql: string
  executed_sql: string
}

export async function runBooksFilter(
  fields: BooksFilterFields,
): Promise<BooksFilterResult> {
  const r = await workerFetch(`${workerUrl()}/corpus/books/filter`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  })
  if (!r.ok) throw await corpusError(r, '/corpus/books/filter')
  return (await r.json()) as BooksFilterResult
}

/** One 1xx/7xx entry, with the role and authority URI the display row drops. */
export type BookContributor = {
  name: string
  tag?: string
  /** 'personal' | 'corporate' | 'meeting'. */
  kind?: string
  /** The main entry (1xx) — the author, not someone added to the record. */
  primary?: boolean
  roles?: string[] | null
  /** An id.loc.gov name-authority URI, when the record carries one. */
  authority?: string | null
}

export type BookRecord = BookDisplayRow & {
  control_number: string | null
  title_normalized: string | null
  contributors: BookContributor[] | null
  subject_headings: unknown
  /** Structured 6xx headings; their shape is the pipeline's, rendered loosely. */
  subjects: unknown
  oclc_number: string | null
  languages: string[] | null
  illustrations: string | null
  illustration_codes: string[] | null
  /** MARC 505. Held on 6.3% of records; not searchable. */
  contents: string | null
  /** MARC 520. Held on 6.9% of records; not searchable. */
  summary: string | null
  source_file: string | null
  source_vintage: number | null
  ingested_at: string | null
}

export type BookRecordResponse = {
  record: BookRecord
  /** lccn.loc.gov/<lccn> — the first rung of the handoff ladder. Null without an LCCN. */
  loc_permalink: string | null
  likely_public_domain: boolean
  audience_label: string | null
  /** Fields held on this record that could not have been searched for. */
  text_fields_are_not_searchable: string[]
}

/** One catalogue record by id or LCCN. A 404 carries `catalogue_absent`:
 *  not in our 2016 snapshot, which is not evidence the work doesn't exist. */
export async function fetchBooksRecord(
  key: { id: number } | { lccn: string },
): Promise<BookRecordResponse> {
  const r = await workerFetch(`${workerUrl()}/corpus/books/record`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(key),
  })
  if (!r.ok) throw await corpusError(r, '/corpus/books/record')
  return (await r.json()) as BookRecordResponse
}

/* ----------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

/** Error codes whose Worker message is written for the reader, so it is shown
 *  as-is rather than behind a route + status prefix. Litigation's upstream is
 *  CourtListener: a spent hourly budget, a missing key, a retired mode, or a
 *  scope the API cannot take is reported as one — never as an empty result. */
const READER_FACING_CODES = new Set([
  'upstream_rate_limited',
  'upstream_error',
  'not_configured',
  'retired_federated',
  'scope_too_large',
  'scope_unsupported',
  // Books: not in the 2016 catalogue snapshot — the Worker's message says why
  // that is not evidence the work does not exist.
  'catalogue_absent',
])

/** A corpus-route failure with the Worker's error code attached. */
export class CorpusRouteError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'CorpusRouteError'
    this.status = status
    this.code = code
  }
}

async function corpusError(r: Response, route: string): Promise<CorpusRouteError> {
  let message: string = r.statusText
  let code: string | undefined
  try {
    const body = (await r.json()) as { error?: { message?: string; code?: string } }
    message = body.error?.message ?? message
    code = body.error?.code
  } catch {
    // Non-JSON body: fall back to the status text.
  }
  if (code && READER_FACING_CODES.has(code)) {
    return new CorpusRouteError(message, r.status, code)
  }
  return new CorpusRouteError(`${route} failed (${r.status}): ${message}`, r.status, code)
}

async function safeErrorMessage(r: Response): Promise<string> {
  try {
    const body = (await r.json()) as { error?: { message?: string } }
    return body.error?.message ?? r.statusText
  } catch {
    return r.statusText
  }
}
