import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  actText,
  aiPrompt,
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
      ['event', 'notes'],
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
  it('parses act lines and ignores a legacy title prefix', () => {
    assert.deepEqual(parseActLine('Finale | Pairs — Alice, Bob', 1), {
      ok: true,
      value: {
        event: 'Pairs',
        people: ['Alice', 'Bob'],
        percentage: '',
        line: 1,
      },
    })
    assert.deepEqual(parseActLine('Singles - Alex', 2), {
      ok: true,
      value: {
        event: 'Singles',
        people: ['Alex'],
        percentage: '',
        line: 2,
      },
    })
    assert.deepEqual(parseActLine('Traveler', 3), {
      ok: true,
      value: {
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
      actText({ event: 'Pairs', people: ['Alice', 'Bob'] }),
      'Pairs — Alice, Bob',
    )
    assert.equal(actText({ event: 'Singles', people: [] }), 'Singles')
    assert.equal(
      actText({ event: 'Pairs', people: ['Blake', 'Dylan'], withPrevious: true }),
      '＆ Pairs — Blake, Dylan',
    )
  })

  it('parses concurrent show lines and keeps separate pair casts', () => {
    assert.deepEqual(parseActLine('＆ Pairs — Blake, Dylan', 2), {
      ok: true,
      value: {
        event: 'Pairs',
        people: ['Blake', 'Dylan'],
        percentage: '',
        line: 2,
        withPrevious: true,
      },
    })
    assert.deepEqual(parseActLine('+ Wheel — Corrine, Amy', 3), {
      ok: true,
      value: {
        event: 'Wheel',
        people: ['Corrine', 'Amy'],
        percentage: '',
        line: 3,
        withPrevious: true,
      },
    })
    const parsed = parseShow(
      [
        'Pairs — August, Kyle',
        '＆ Pairs — Blake, Dylan',
        'UC Jumpers DD Pairs — Tia, Allison, Drew, Dane',
      ].join('\n'),
      'paste',
    )
    assert.equal(parsed.ok, true)
    if (parsed.ok) {
      assert.equal(parsed.value.length, 3)
      assert.equal(parsed.value[0]?.withPrevious, undefined)
      assert.equal(parsed.value[1]?.withPrevious, true)
      assert.deepEqual(parsed.value[2]?.people, ['Tia', 'Allison', 'Drew', 'Dane'])
    }
  })

  it('aiPrompt explains cast sizes and show concurrency', () => {
    const entries = aiPrompt('entries')
    assert.match(entries, /Pairs: 2 people/)
    assert.match(entries, /Double Dutch 3/)
    assert.match(entries, /Long Rope/)
    assert.match(entries, /Alex, Jordan, Taylor, Morgan/)
    assert.doesNotMatch(entries, /UC Jumpers/)
    assert.doesNotMatch(entries, /＆ /)

    const show = aiPrompt('show')
    assert.match(show, /＆ /)
    assert.match(show, /same time/)
    assert.match(show, /never one line with 4 people/)
    assert.match(show, /Big Double Dutch/)
    assert.doesNotMatch(show, /UC Jumpers/)
    assert.doesNotMatch(show, /Jaewon|Stewart|Camille/)
  })

  it('round-trips entriesCsv and showCsv and rejects mismatched file types', () => {
    const acts = [
      { event: 'Pairs', people: ['Alice', 'Bob'], percentage: '100', line: 2 },
      { event: 'Singles', people: ['Charlie'], percentage: '50', line: 3 },
    ]
    const eCsv = entriesCsv(acts)
    const sCsv = showCsv(acts)

    assert.deepEqual(parseEntries(eCsv, 'file'), { ok: true, value: acts })
    assert.equal(parseEntries(sCsv, 'file').ok, false)
    assert.match(sCsv, /order,event,people,together\n/)

    const parsedShow = parseShow(sCsv, 'file')
    assert.equal(parsedShow.ok, true)
    if (parsedShow.ok) {
      assert.deepEqual(
        parsedShow.value.map((a) => ({ event: a.event, people: a.people })),
        acts.map((a) => ({ event: a.event, people: a.people })),
      )
    }
    assert.equal(parseShow(eCsv, 'file').ok, false)
  })

  it('round-trips showCsv together column for same-time acts', () => {
    const acts = [
      { event: 'Pairs', people: ['Alice', 'Bob'], percentage: '', line: 1 },
      {
        event: 'Pairs',
        people: ['Blake', 'Dylan'],
        percentage: '',
        line: 2,
        withPrevious: true,
      },
      { event: 'Singles', people: ['Charlie'], percentage: '', line: 3 },
    ]
    const csv = showCsv(acts)
    assert.match(csv, /1,Pairs,Alice; Bob,\n/)
    assert.match(csv, /1,Pairs,Blake; Dylan,1\n/)
    assert.match(csv, /2,Singles,Charlie,\n/)

    const parsed = parseShow(csv, 'file')
    assert.equal(parsed.ok, true)
    if (parsed.ok) {
      assert.equal(parsed.value.length, 3)
      assert.equal(parsed.value[0]?.withPrevious, undefined)
      assert.equal(parsed.value[1]?.withPrevious, true)
      assert.equal(parsed.value[2]?.withPrevious, undefined)
      assert.deepEqual(parsed.value[1]?.people, ['Blake', 'Dylan'])
    }
  })

  it('still imports legacy CSVs that include a title column', () => {
    const legacyEntries = toCsv([
      ['title', 'event', 'people', 'percentage'],
      ['Opener', 'Pairs', 'Alice; Bob', '100'],
    ])
    const parsed = parseEntries(legacyEntries, 'file')
    assert.equal(parsed.ok, true)
    if (parsed.ok) {
      assert.deepEqual(parsed.value[0], {
        event: 'Pairs',
        people: ['Alice', 'Bob'],
        percentage: '100',
        line: 2,
      })
    }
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
            { id: 'a1', event: 'Singles', eventId: '', people: [], percentage: '' },
            { id: 'a1', event: 'Pairs', eventId: '', people: [], percentage: '' },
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
