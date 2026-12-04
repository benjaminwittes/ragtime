import { test } from 'vitest'
import assert from 'node:assert/strict'

import { configureWorkerClient } from '@lawfare/ragtime-client'

import {
  POINT,
  addressHasSearch,
  assessNote,
  environmentLines,
  feedbackRequested,
  shortSaid,
  noteFor,
  outcomeSaid,
  pageAddress,
  reportFor,
  sendNote,
  surfaceFor,
} from './point.ts'

const ENDPOINT = '/feedback/point'

function answering(status: number): typeof globalThis.fetch {
  return (async () => new Response('{}', { status })) as unknown as typeof globalThis.fetch
}

function recording(status: number) {
  const seen: { url?: string; init?: RequestInit } = {}
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.url = url
    seen.init = init
    return new Response('{}', { status })
  }) as unknown as typeof globalThis.fetch
  return { seen, fetchImpl }
}

const plain = { surface: 'ragtime', route: '/', selector: null, quote: null }

test('a note carries the surface, and empty strings where nothing was pointed at', () => {
  assert.deepEqual(noteFor({ ...plain, surface: 'explorer', body: '  the trail is confusing  ' }), {
    surface: 'explorer',
    body: 'the trail is confusing',
    route: '/',
    selector: '',
    quote: '',
    email: '',
  })
})

test('the Explorer keeps the name its capture route already serves; everything else is the site', () => {
  assert.equal(surfaceFor('/explorer'), 'explorer')
  assert.equal(surfaceFor('/'), 'ragtime')
  assert.equal(surfaceFor('/corpus/olc/112'), 'ragtime')
  assert.equal(surfaceFor('/explorers'), 'ragtime')
})

test('the address keeps the search and drops anything that is a credential', () => {
  assert.equal(pageAddress('/corpus/olc', '?q=emergency+powers'), '/corpus/olc?q=emergency+powers')
  assert.equal(pageAddress('/', ''), '/')
  assert.equal(pageAddress('/', '?code=abc123&q=habeas'), '/?q=habeas')
  assert.equal(pageAddress('/', '?token_hash=abc&access_token=def'), '/')
  // How the panel was opened is not where the reader is.
  assert.equal(pageAddress('/explorer', '?feedback=1'), '/explorer')
})

test('a note with no words in it is refused before any request is made', async () => {
  let called = false
  const fetchImpl = (async () => {
    called = true
    return new Response('{}', { status: 201 })
  }) as unknown as typeof globalThis.fetch
  const note = noteFor({ ...plain, body: '   ' })
  assert.equal(await sendNote(ENDPOINT, note, 'note', fetchImpl), 'empty')
  assert.equal(await sendNote(ENDPOINT, note, 'report', fetchImpl), 'empty')
  assert.equal(called, false)
})

test('a named capture route gets the note as it is', async () => {
  const { seen, fetchImpl } = recording(201)
  const note = noteFor({ ...plain, body: 'a real note', selector: 'main > p', quote: 'x' })
  assert.equal(await sendNote(ENDPOINT, note, 'note', fetchImpl), 'sent')
  assert.equal(seen.url, ENDPOINT)
  assert.equal(seen.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(seen.init?.body)), note)
})

test('the report route gets the same note in its own three words', async () => {
  const { seen, fetchImpl } = recording(201)
  const note = noteFor({
    surface: 'ragtime',
    body: 'The count says 12 but the list shows 9.\nSecond line.',
    route: '/corpus/olc?q=emergency',
    selector: 'main > p',
    quote: '12 opinions',
    email: ' reader@example.org ',
  })
  assert.equal(await sendNote('/problem-reports', note, 'report', fetchImpl), 'sent')
  assert.deepEqual(JSON.parse(String(seen.init?.body)), {
    summary: 'Site feedback: The count says 12 but the list shows 9.',
    observed: 'The count says 12 but the list shows 9.\nSecond line.',
    expected: 'Not stated (sent from the site feedback form).',
    detail: [
      'Page: /corpus/olc?q=emergency',
      'Surface: ragtime',
      'Pointed at: main > p',
      'It says: 12 opinions',
      'Reply to: reader@example.org',
    ].join('\n'),
    client: { name: 'ragtime-web' },
  })
})

test('a report says nothing about what was not given, and its summary fits the route', () => {
  const report = reportFor(noteFor({ ...plain, body: 'x'.repeat(500) }))
  // The route caps a summary at 200 and refuses nothing longer; it would cut it there
  // anyway, and cutting it here keeps the lead intact.
  assert.equal(report.summary.length, 200)
  assert.ok(report.summary.startsWith('Site feedback: '))
  assert.equal(report.detail, 'Page: /\nSurface: ragtime')
})

test('a repeat the report route already holds is a success', async () => {
  // 200 `{ filed: false, duplicate: true }`: the same words within a day.
  const note = noteFor({ ...plain, body: 'a real note' })
  assert.equal(await sendNote('/problem-reports', note, 'report', answering(200)), 'sent')
})

test('too many is its own answer, and every other failure is one failure', async () => {
  const note = noteFor({ ...plain, body: 'a real note' })
  assert.equal(await sendNote(ENDPOINT, note, 'note', answering(429)), 'too_many')
  assert.equal(outcomeSaid('too_many'), POINT.tooMany)
  assert.equal(await sendNote(ENDPOINT, note, 'note', answering(403)), 'unreachable')
  assert.equal(await sendNote(ENDPOINT, note, 'report', answering(503)), 'unreachable')
  const dead = (async () => {
    throw new TypeError('Failed to fetch')
  }) as unknown as typeof globalThis.fetch
  assert.equal(await sendNote(ENDPOINT, note, 'note', dead), 'unreachable')
})

test('a link can ask for the panel, and anything but 0 is asking', () => {
  assert.equal(feedbackRequested('?feedback=1'), true)
  assert.equal(feedbackRequested('?feedback'), true)
  assert.equal(feedbackRequested('?q=habeas&feedback=open'), true)
  assert.equal(feedbackRequested('?feedback=0'), false)
  assert.equal(feedbackRequested('?q=feedback'), false)
  assert.equal(feedbackRequested(''), false)
})

test('a report sent to the worker carries the tags, and one sent elsewhere does not', async () => {
  configureWorkerClient({ baseUrl: 'http://worker.test', tags: { client: 'ragtime-web', interaction: 'ix-9' } })
  const note = noteFor({ ...plain, body: 'hello' })
  const worker = recording(200)
  assert.equal(await sendNote('http://worker.test/problem-reports', note, 'report', worker.fetchImpl), 'sent')
  const sentHeaders = worker.seen.init?.headers as Record<string, string>
  assert.equal(sentHeaders['x-rt-client'], 'ragtime-web')
  assert.equal(sentHeaders['x-rt-interaction'], 'ix-9')
  const elsewhere = recording(200)
  assert.equal(await sendNote('https://capture.example/point', note, 'note', elsewhere.fetchImpl), 'sent')
  const otherHeaders = elsewhere.seen.init?.headers as Record<string, string>
  assert.equal('x-rt-client' in otherHeaders, false)
  configureWorkerClient({ tags: {} })
})

test('a report sent to the worker with the reader\'s session carries it, so the report names who sent it', async () => {
  configureWorkerClient({ baseUrl: 'http://worker.test', tags: {} })
  const note = noteFor({ ...plain, body: 'hello' })
  const worker = recording(201)
  assert.equal(await sendNote('http://worker.test/problem-reports', note, 'report', worker.fetchImpl, 'sess.jwt'), 'sent')
  const sentHeaders = worker.seen.init?.headers as Record<string, string>
  assert.equal(sentHeaders['authorization'], 'Bearer sess.jwt')
  // Signed out, no header at all rather than an empty one.
  const anon = recording(201)
  await sendNote('http://worker.test/problem-reports', note, 'report', anon.fetchImpl, null)
  assert.equal('authorization' in (anon.seen.init?.headers as Record<string, string>), false)
  // A capture route elsewhere never sees the session.
  const elsewhere = recording(200)
  await sendNote('https://capture.example/point', note, 'note', elsewhere.fetchImpl, 'sess.jwt')
  assert.equal('authorization' in (elsewhere.seen.init?.headers as Record<string, string>), false)
})

test('the report route gets what was expected, the example, the page context and the build', async () => {
  const { seen, fetchImpl } = recording(201)
  const note = noteFor({
    surface: 'ragtime',
    body: 'The answer cited the wrong court.',
    route: '/corpus/olc',
    selector: null,
    quote: null,
    expected: ' The D.C. Circuit opinion. ',
    example: ' raw data on detention transfers ',
    context: ['Interaction: olc ama', 'Question: detention transfers'],
    environment: environmentLines({ build: 'abc123def456', width: 1280, height: 800, now: new Date('2026-12-03T10:00:00Z') }),
  })
  assert.equal(await sendNote('/problem-reports', note, 'report', fetchImpl), 'sent')
  assert.deepEqual(JSON.parse(String(seen.init?.body)), {
    summary: 'Site feedback: The answer cited the wrong court.',
    observed: 'The answer cited the wrong court.',
    expected: 'The D.C. Circuit opinion.',
    detail: [
      'Page: /corpus/olc',
      'Surface: ragtime',
      'Example: raw data on detention transfers',
      'Interaction: olc ama',
      'Question: detention transfers',
      'Site build: abc123def456',
      'Window: 1280x800',
      'Sent at: 2026-12-03T10:00:00.000Z',
    ].join('\n'),
    client: { name: 'ragtime-web', version: 'abc123def456' },
  })
})

test('a named capture route keeps its six keys, with the expectation folded into the words', async () => {
  const { seen, fetchImpl } = recording(201)
  const note = noteFor({ ...plain, body: 'a real note', expected: 'another', context: ['Interaction: hub keyword'] })
  await sendNote(ENDPOINT, note, 'note', fetchImpl)
  const wire = JSON.parse(String(seen.init?.body))
  assert.deepEqual(Object.keys(wire).sort(), ['body', 'email', 'quote', 'route', 'selector', 'surface'])
  assert.equal(wire.body, 'a real note\n\nExpected: another')
})

test('a note is held to the standard: words, an expectation, and something to replay', () => {
  const ok = { body: 'The third result is from the wrong year.', expected: '2019', example: 'habeas', attached: false }
  assert.equal(assessNote(ok), null)
  assert.equal(assessNote({ ...ok, body: '   ' }), 'empty')
  // With nothing attached, one vague sentence is not enough, and the example is asked for.
  assert.equal(assessNote({ ...ok, body: 'results are off' }), 'thin')
  assert.equal(assessNote({ ...ok, expected: '' }), 'no_expected')
  assert.equal(assessNote({ ...ok, example: '' }), 'no_example')
  // With the page's own context attached, a short report goes, and no example is needed.
  assert.equal(assessNote({ body: 'wrong court', expected: 'D.C. Cir.', example: '', attached: true }), null)
  assert.equal(assessNote({ body: 'bad', expected: 'D.C. Cir.', example: '', attached: true }), 'thin')
  assert.equal(shortSaid('no_example'), POINT.noExample)
  assert.equal(shortSaid('empty'), POINT.empty)
})

test('a search in the address counts as something to replay', () => {
  assert.equal(addressHasSearch('/corpus/olc?q=emergency'), true)
  assert.equal(addressHasSearch('/corpus/olc?q=%20'), false)
  assert.equal(addressHasSearch('/corpus/olc?mode=ama'), false)
  assert.equal(addressHasSearch('/'), false)
})

test('a refusal from the report route is shown in its own words; any other 400 is one failure', async () => {
  const note = noteFor({ ...plain, body: 'a real note' })
  const refusing = (async () =>
    new Response(JSON.stringify({ error: { message: 'Problem report: say what you expected instead', code: 'invalid' } }), {
      status: 400,
    })) as unknown as typeof globalThis.fetch
  assert.deepEqual(await sendNote('/problem-reports', note, 'report', refusing), { refused: 'say what you expected instead' })
  assert.equal(await sendNote('/problem-reports', note, 'report', answering(400)), 'unreachable')
  assert.equal(await sendNote(ENDPOINT, note, 'note', refusing), 'unreachable')
})

test('the environment lines say the build only when there is one', () => {
  const now = new Date('2026-12-03T10:00:00Z')
  assert.deepEqual(environmentLines({ build: '', width: 0, height: 0, now }), ['Sent at: 2026-12-03T10:00:00.000Z'])
})
