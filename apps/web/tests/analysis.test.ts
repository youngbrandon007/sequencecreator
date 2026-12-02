import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { analyzeShow, flattenAndSort, getSeverity, type ShowAct } from '../src/lib/analysis'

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
})
