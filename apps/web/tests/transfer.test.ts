import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  actText,
  entriesCsv,
  eventsCsv,
  parseActLine,
  parseBackup,
  parseCsv,
  parseEntries,
  parseEvents,
  parsePeople,
  parseShow,
  peopleCsv,
  showCsv,
  toCsv,
} from '../src/lib/transfer'

describe('CSV helpers', () => {
  it('round-trips quoted commas, escaped quotes, newlines, and strips BOM', () => {
    const rows = [
      ['title', 'notes'],
      ['Act, 1', 'He said "go"\nnow'],
    ]
    const csv = toCsv(rows)
    assert.ok(csv.startsWith('\uFEFF'))
    assert.deepEqual(parseCsv(csv), rows)
  })
})

describe('people and events parsing', () => {
  it('parses pasted people split by commas and newlines', () => {
    const res = parsePeople('Alice, Bob\nCharlie', 'paste')
    assert.deepEqual(res, { ok: true, value: ['Alice', 'Bob', 'Charlie'] })
  })

  it('parses people and events CSV files with header', () => {
    assert.deepEqual(parsePeople(peopleCsv(['Alice', 'Bob']), 'file'), {
      ok: true,
      value: ['Alice', 'Bob'],
    })
    assert.deepEqual(parseEvents(eventsCsv(['Singles', 'Pairs']), 'file'), {
      ok: true,
      value: ['Singles', 'Pairs'],
    })
  })

  it('rejects empty imports', () => {
    assert.equal(parsePeople('   \n  ', 'paste').ok, false)
    assert.equal(parseEvents('name\n', 'file').ok, false)
  })
})

describe('acts, entries, and show parsing', () => {
  it('parses titled, untitled, and solo-event act lines', () => {
    assert.deepEqual(parseActLine('Finale | Pairs — Alice, Bob', 1), {
      ok: true,
      value: {
        title: 'Finale',
        event: 'Pairs',
        people: ['Alice', 'Bob'],
        percentage: '',
        line: 1,
      },
    })
    assert.deepEqual(parseActLine('Singles - Alex', 2), {
      ok: true,
      value: {
        title: '',
        event: 'Singles',
        people: ['Alex'],
        percentage: '',
        line: 2,
      },
    })
    assert.deepEqual(parseActLine('Traveler', 3), {
      ok: true,
      value: {
        title: '',
        event: 'Traveler',
        people: [],
        percentage: '',
        line: 3,
      },
    })
    assert.equal(parseActLine(' — Alice', 4).ok, false)
  })

  it('formats actText consistently with parseActLine', () => {
    assert.equal(
      actText({ title: 'Opener', event: 'Pairs', people: ['Alice', 'Bob'] }),
      'Opener | Pairs — Alice, Bob',
    )
    assert.equal(actText({ title: '', event: 'Singles', people: [] }), 'Singles')
  })

  it('round-trips entriesCsv and showCsv and rejects mismatched file types', () => {
    const acts = [
      { title: 'Opener', event: 'Pairs', people: ['Alice', 'Bob'], percentage: '100', line: 2 },
      { title: '', event: 'Singles', people: ['Charlie'], percentage: '50', line: 3 },
    ]
    const eCsv = entriesCsv(acts)
    const sCsv = showCsv(acts)

    assert.deepEqual(parseEntries(eCsv, 'file'), { ok: true, value: acts })
    assert.equal(parseEntries(sCsv, 'file').ok, false)

    const parsedShow = parseShow(sCsv, 'file')
    assert.equal(parsedShow.ok, true)
    if (parsedShow.ok) {
      assert.deepEqual(
        parsedShow.value.map((a) => ({ title: a.title, event: a.event, people: a.people })),
        acts.map((a) => ({ title: a.title, event: a.event, people: a.people })),
      )
    }
    assert.equal(parseShow(eCsv, 'file').ok, false)
  })
})

describe('parseBackup', () => {
  it('accepts a valid backup and clamps livePosition', () => {
    const valid = JSON.stringify({
      version: 1,
      people: [{ id: 'p1', name: 'Alice' }],
      events: [{ id: 'e1', name: 'Singles' }],
      entries: [
        {
          id: 'a1',
          name: 'Opening',
          event: 'Singles',
          eventId: 'e1',
          people: ['Alice'],
          percentage: '100',
        },
      ],
      show: [{ id: 's1', entryId: 'a1' }],
      livePosition: -3,
    })
    const res = parseBackup(valid)
    assert.equal(res.ok, true)
    if (res.ok) {
      assert.equal(res.value.livePosition, 0)
      assert.equal(res.value.entries.length, 1)
      assert.equal(res.value.show[0]?.entryId, 'a1')
    }
  })

  it('rejects invalid JSON, unsupported versions, duplicate act ids, and dangling show slots', () => {
    assert.equal(parseBackup('{bad json').ok, false)
    assert.equal(parseBackup(JSON.stringify({ version: 2 })).ok, false)
    assert.equal(
      parseBackup(
        JSON.stringify({
          version: 1,
          people: [],
          events: [],
          entries: [
            { id: 'a1', name: '', event: 'Singles', eventId: '', people: [], percentage: '' },
            { id: 'a1', name: '', event: 'Pairs', eventId: '', people: [], percentage: '' },
          ],
          show: [],
          livePosition: 0,
        }),
      ).ok,
      false,
    )
    assert.equal(
      parseBackup(
        JSON.stringify({
          version: 1,
          people: [],
          events: [],
          entries: [],
          show: [{ id: 's1', entryId: 'missing' }],
          livePosition: 0,
        }),
      ).ok,
      false,
    )
  })
})
