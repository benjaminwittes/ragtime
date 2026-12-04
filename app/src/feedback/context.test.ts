import { afterEach, test } from 'vitest'
import assert from 'node:assert/strict'

import { newTurn } from '@/explorer/model/turn.ts'

import {
  clearContext,
  contextFor,
  contextFromRecord,
  contextFromTurns,
  contextLines,
  idsOf,
  latestContext,
  noteContext,
} from './context.ts'

const NOW = new Date('2026-12-03T10:00:00Z')

afterEach(() => clearContext())

test('a hub or spoke interaction is kept from the record the page already logs', () => {
  const context = contextFromRecord(
    {
      interaction_id: 'ix-1',
      surface: 'frus',
      mode: 'ama',
      question: '  What did Kissinger say about Chile?  ',
      plan: { corpora: ['frus'], k: 20 },
      answer_markdown: 'He said **this**.',
      cited_ids: [{ id: 'frus1969-76v21d1' }, 'frus1969-76v21d2', 7],
    },
    '/corpus/frus',
    NOW,
  )
  assert.deepEqual(contextLines(context), [
    'Interaction: frus ama',
    'Question: What did Kissinger say about Chile?',
    'Plan: {"corpora":["frus"],"k":20}',
    'Results shown: frus1969-76v21d1, frus1969-76v21d2, 7',
    'Answer shown: He said **this**.',
    'Interaction id: ix-1',
    'Interaction at: 2026-12-03T10:00:00.000Z',
  ])
})

test('a context is attached only on the page it was noted on', () => {
  noteContext(contextFromRecord({ interaction_id: 'ix', surface: 'olc', mode: 'keyword', question: 'q' }, '/corpus/olc', NOW))
  assert.ok(latestContext())
  assert.ok(contextFor('/corpus/olc'))
  assert.ok(contextFor('/corpus/olc/'))
  assert.equal(contextFor('/corpus/frus'), null)
  assert.equal(contextFor('/'), null)
})

test('result ids come out of any of the shapes surfaces log, the first 25 only', () => {
  assert.deepEqual(idsOf(undefined), [])
  assert.deepEqual(idsOf([{ doc_id: 'a' }, { url: '/corpus/olc/1' }, { nothing: 1 }]), ['a', '/corpus/olc/1'])
  assert.equal(idsOf(Array.from({ length: 40 }, (_, i) => i)).length, 25)
})

test('long answers and plans are cut, not dropped', () => {
  const context = contextFromRecord(
    { interaction_id: 'ix', surface: 'hub', mode: 'ama', answer_markdown: 'x'.repeat(5000), plan: { s: 'y'.repeat(5000) } },
    '/',
    NOW,
  )
  assert.equal(context.answer?.length, 800)
  assert.equal(context.plan?.length, 800)
  assert.ok(context.answer?.endsWith('…'))
})

test('the Explorer keeps the reader\'s last own words, what came back, and the tools it ran', () => {
  const first = { ...newTurn(1, 'orient', 'Show me raw data on detention transfers', 'ask', 0), running: false }
  const second = {
    ...newTurn(2, 'research', 'Proceed with the brief as shown.', 'accept', 0),
    answer: 'Here is what the record holds.',
    rounds: [{ step: 1, calls: [{ step: 1, id: 't1', name: 'search_semantic', input: { query: 'detention transfers' }, result: null }] }],
    handoffs: [{ type: 'handoff' as const, kind: 'document' as const, url: '/corpus/olc/123', label: 'An opinion' }],
    stop: 'end_turn' as const,
    running: false,
  }
  const context = contextFromTurns([first, second], 'c0ffee12', '/explorer', NOW)
  assert.ok(context)
  assert.deepEqual(contextLines(context), [
    'Interaction: explorer turn 2, research',
    'Question: Show me raw data on detention transfers',
    'Tool: search_semantic {"query":"detention transfers"}',
    'Outcome: end_turn',
    'Results shown: /corpus/olc/123',
    'Answer shown: Here is what the record holds.',
    'Interaction id: c0ffee12',
    'Interaction at: 2026-12-03T10:00:00.000Z',
  ])
  assert.equal(contextFromTurns([], 'c', '/explorer', NOW), null)
})
