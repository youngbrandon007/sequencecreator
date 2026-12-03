import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  analyzeShow,
  flattenAndSort,
  getSeverity,
  localSpacing,
  mergeConcurrentActs,
  suggestAllFixes,
  suggestFix,
  suggestInsertPosition,
  type ShowAct,
} from '../src/lib/analysis'
import { groupLineupIntoBeats, type LineupItem } from '../src/lib/session'

describe('analysis helpers', () => {
  it('getSeverity classifies entriesBetween into critical, warning, and ok', () => {
    assert.equal(getSeverity(0), 'critical')
    assert.equal(getSeverity(1), 'critical')
    assert.equal(getSeverity(2), 'warning')
    assert.equal(getSeverity(3), 'warning')
    assert.equal(getSeverity(4), 'ok')
  })

  it('analyzeShow computes consecutive distances case-insensitively and ignores duplicate person in same act', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'Act 1', event: 'Singles', people: ['Alice', 'alice', 'Bob'] },
      { id: '2', title: 'Act 2', event: 'Pairs', people: ['Alice', 'Charlie'] },
      { id: '3', title: 'Act 3', event: 'singles', people: ['Dana'] },
      { id: '4', title: 'Act 4', event: 'DD3', people: ['Bob', 'Alice'] },
    ]
    const { byPerson, byEvent } = analyzeShow(acts)

    assert.deepEqual(byPerson, {
      Alice: [
        { index: 0, nextIndex: 1, entriesBetween: 0 },
        { index: 1, nextIndex: 3, entriesBetween: 1 },
      ],
      Bob: [{ index: 0, nextIndex: 3, entriesBetween: 2 }],
    })
    assert.deepEqual(byEvent, {
      Singles: [{ index: 0, nextIndex: 2, entriesBetween: 1 }],
    })
  })

  it('flattenAndSort orders conflicts by entriesBetween ascending then index ascending', () => {
    const sorted = flattenAndSort({
      Bob: [{ index: 2, nextIndex: 4, entriesBetween: 1 }],
      Alice: [
        { index: 0, nextIndex: 4, entriesBetween: 3 },
        { index: 0, nextIndex: 1, entriesBetween: 0 },
        { index: 1, nextIndex: 3, entriesBetween: 1 },
      ],
    })

    assert.deepEqual(sorted, [
      { name: 'Alice', index: 0, nextIndex: 1, entriesBetween: 0 },
      { name: 'Alice', index: 1, nextIndex: 3, entriesBetween: 1 },
      { name: 'Bob', index: 2, nextIndex: 4, entriesBetween: 1 },
      { name: 'Alice', index: 0, nextIndex: 4, entriesBetween: 3 },
    ])
  })

  it('suggestInsertPosition picks a spot with better spacing than append', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'A', event: 'Singles', people: ['Alex'] },
      { id: '2', title: 'B', event: 'Pairs', people: ['Blake'] },
      { id: '3', title: 'C', event: 'DD3', people: ['Casey'] },
      { id: '4', title: 'D', event: 'Singles', people: ['Dana'] },
    ]
    const candidate: ShowAct = {
      id: '5',
      title: 'E',
      event: 'Singles',
      people: ['Evan'],
    }
    assert.deepEqual(suggestInsertPosition(acts, candidate), {
      index: 2,
      spot: 3,
    })
  })

  it('suggestInsertPosition returns null when append is already best', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'A', event: 'Singles', people: ['Alex'] },
      { id: '2', title: 'B', event: 'Pairs', people: ['Blake'] },
    ]
    const candidate: ShowAct = {
      id: '3',
      title: 'C',
      event: 'DD3',
      people: ['Casey'],
    }
    assert.equal(suggestInsertPosition(acts, candidate), null)
  })

  it('suggestFix prefers a swap that separates a back-to-back person', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'A', event: 'Group Routine', people: ['Alex', 'Taylor'] },
      { id: '2', title: 'B', event: 'Singles', people: ['Taylor'] },
      { id: '3', title: 'C', event: 'Pairs', people: ['Blake'] },
      { id: '4', title: 'D', event: 'DD3', people: ['Casey'] },
      { id: '5', title: 'E', event: 'Singles', people: ['Jordan'] },
      { id: '6', title: 'F', event: 'Traveler', people: ['Alex', 'Taylor'] },
    ]
    assert.equal(localSpacing(acts, 1), 0)
    // Clustering may attach the shared Taylor conflict to either side; the
    // surviving suggestion should still be Taylor's swap with Pairs.
    const fixes = suggestAllFixes(acts)
    assert.equal(fixes.size, 1)
    const [[from, fix]] = [...fixes.entries()]
    assert.equal(from, 1)
    assert.deepEqual(fix, { kind: 'swap', withIndex: 2, spot: 3 })
  })

  it('suggestFix returns null when current spot is already best', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'A', event: 'Singles', people: ['Alex'] },
      { id: '2', title: 'B', event: 'Pairs', people: ['Blake'] },
      { id: '3', title: 'C', event: 'DD3', people: ['Casey'] },
    ]
    assert.equal(suggestFix(acts, 1), null)
  })

  it('suggestFix skips edits that only help by creating a new adjacent repeat', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'A', event: 'Singles', people: ['Alex'] },
      { id: '2', title: 'B', event: 'Singles', people: ['Blake'] },
      { id: '3', title: 'C', event: 'Traveler', people: ['Alex'] },
    ]
    assert.equal(suggestFix(acts, 1), null)
  })

  it('sample show: does not suggest handing an adjacent conflict to another group person', () => {
    const acts: ShowAct[] = [
      {
        id: '1',
        title: '',
        event: 'Group Routine',
        people: ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Sam', 'Quinn'],
      },
      { id: '2', title: '', event: 'Singles', people: ['Taylor'] },
      { id: '3', title: '', event: 'Pairs', people: ['Riley', 'Sam'] },
      { id: '4', title: '', event: 'DD3', people: ['Jordan', 'Taylor', 'Morgan'] },
      { id: '5', title: '', event: 'Singles', people: ['Alex'] },
      { id: '6', title: '', event: 'DD4', people: ['Casey', 'Riley', 'Sam', 'Quinn'] },
      { id: '7', title: '', event: 'Singles', people: ['Jordan'] },
      { id: '8', title: '', event: 'Pairs', people: ['Morgan', 'Casey'] },
      { id: '9', title: '', event: 'DD3', people: ['Taylor', 'Riley'] },
      { id: '10', title: '', event: 'Pairs', people: ['Alex', 'Quinn'] },
      { id: '11', title: '', event: 'Singles', people: ['Riley'] },
      {
        id: '12',
        title: '',
        event: 'Traveler',
        people: ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Sam', 'Quinn'],
      },
    ]

    // Swapping Taylor with Jordan only moves the Group Routine adjacency.
    assert.equal(suggestFix(acts, 1), null)
    assert.equal(suggestFix(acts, 10), null)
  })

  it('suggestAllFixes keeps one winner when similar conflicts produce multiple suggestions', () => {
    const acts: ShowAct[] = [
      { id: '1', title: 'A', event: 'Singles', people: ['Alex'] },
      { id: '2', title: 'B', event: 'Singles', people: ['Blake'] },
      { id: '3', title: 'C', event: 'Pairs', people: ['Casey'] },
      { id: '4', title: 'D', event: 'DD3', people: ['Dana'] },
      { id: '5', title: 'E', event: 'Singles', people: ['Evan'] },
    ]
    // Adjacent Singles at 1–2 share an event conflict; clustering should not
    // leave competing suggestions on both sides of that pair.
    const fixes = suggestAllFixes(acts)
    const touching = [...fixes.keys()].filter((i) => i === 0 || i === 1)
    assert.ok(touching.length <= 1)
  })

  it('groupLineupIntoBeats joins withPrevious slots into one beat', () => {
    const lineup: LineupItem[] = [
      {
        slotId: 's1',
        withPrevious: false,
        entry: { id: 'a', event: 'Pairs', eventId: '', people: ['August', 'Kyle'], percentage: '' },
      },
      {
        slotId: 's2',
        withPrevious: true,
        entry: { id: 'b', event: 'Pairs', eventId: '', people: ['Blake', 'Dylan'], percentage: '' },
      },
      {
        slotId: 's3',
        withPrevious: false,
        entry: { id: 'c', event: 'Singles', eventId: '', people: ['Stewart'], percentage: '' },
      },
    ]
    const beats = groupLineupIntoBeats(lineup)
    assert.equal(beats.length, 2)
    assert.equal(beats[0]!.items.length, 2)
    assert.equal(beats[1]!.items.length, 1)
  })

  it('mergeConcurrentActs treats simultaneous people as one show moment', () => {
    const merged = mergeConcurrentActs([
      [
        { id: '1', title: '', event: 'Pairs', people: ['August', 'Kyle'] },
        { id: '2', title: '', event: 'Pairs', people: ['Blake', 'Dylan'] },
      ],
      [{ id: '3', title: '', event: 'Singles', people: ['Kyle'] }],
    ])
    assert.equal(merged.length, 2)
    assert.deepEqual(merged[0]!.people.sort(), ['August', 'Blake', 'Dylan', 'Kyle'].sort())
    assert.equal(merged[0]!.event, 'Pairs')
    // Kyle in the concurrent pairs beat, then Singles — adjacent in show time.
    assert.equal(localSpacing(merged, 1), 0)
  })

  it('mid-show Traveler suggests move to end when that cuts adjacent repeats', () => {
    const all = [
      'Alex',
      'Jordan',
      'Taylor',
      'Morgan',
      'Casey',
      'Riley',
      'Sam',
      'Quinn',
    ]
    const acts: ShowAct[] = [
      { id: '1', title: '', event: 'Group Routine', people: [...all] },
      { id: '2', title: '', event: 'Singles', people: ['Jordan'] },
      { id: '3', title: '', event: 'Pairs', people: ['Riley', 'Sam'] },
      { id: '4', title: '', event: 'DD3', people: ['Jordan', 'Taylor', 'Morgan'] },
      { id: '5', title: '', event: 'Singles', people: ['Alex'] },
      { id: '6', title: '', event: 'DD4', people: ['Casey', 'Riley', 'Sam', 'Quinn'] },
      { id: '7', title: '', event: 'Traveler', people: [...all] },
      { id: '8', title: '', event: 'Singles', people: ['Taylor'] },
      { id: '9', title: '', event: 'Pairs', people: ['Morgan', 'Casey'] },
      { id: '10', title: '', event: 'DD3', people: ['Taylor', 'Riley'] },
      { id: '11', title: '', event: 'Pairs', people: ['Alex', 'Quinn'] },
      { id: '12', title: '', event: 'Singles', people: ['Riley'] },
    ]

    assert.deepEqual(suggestFix(acts, 6), {
      kind: 'move',
      index: 11,
      spot: 12,
    })
  })
})
