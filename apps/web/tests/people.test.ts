import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applyAutocomplete,
  autocompleteCandidates,
  joinPeople,
  splitPeople,
  tokenBounds,
  uniqueNames,
} from '../src/lib/people'

describe('people helpers', () => {
  it('uniqueNames trims, skips empty values, and deduplicates case-insensitively keeping first spelling', () => {
    assert.deepEqual(
      uniqueNames(['  Alice ', '', 'bob', 'ALICE', 'Bob', '  ', 'Charlie']),
      ['Alice', 'bob', 'Charlie'],
    )
  })

  it('splitPeople handles commas, semicolons, and newlines', () => {
    assert.deepEqual(
      splitPeople('Alice, Bob; Charlie\n alice ;  Dana\n'),
      ['Alice', 'Bob', 'Charlie', 'Dana'],
    )
  })

  it('joinPeople formats names with comma-space', () => {
    assert.equal(joinPeople(['Alice', 'Bob']), 'Alice, Bob')
    assert.equal(joinPeople([]), '')
  })

  it('tokenBounds locates the active token excluding leading whitespace', () => {
    const value = 'Alice,   Bo, Charlie'
    assert.deepEqual(tokenBounds(value, 11), { token: 'Bo', start: 9, end: 11 })
    assert.deepEqual(tokenBounds(value, 0), { token: 'Alice', start: 0, end: 5 })
  })

  it('autocompleteCandidates matches prefixes case-insensitively, excludes exact match, and sorts shortest first', () => {
    const roster = ['Alexander', 'Alex', 'Alex', 'Alicia', 'Bob']
    assert.deepEqual(autocompleteCandidates('al', roster), ['Alex', 'Alicia', 'Alexander'])
    assert.deepEqual(autocompleteCandidates('ALEX', roster), ['Alexander'])
    assert.deepEqual(autocompleteCandidates('   ', roster), [])
  })

  it('applyAutocomplete replaces the active token and appends trailing separator only at end of input', () => {
    assert.deepEqual(
      applyAutocomplete('Alice, Bo', 9, 'Bobby', { trailingSeparator: true }),
      { value: 'Alice, Bobby, ', caret: 14 },
    )
    assert.deepEqual(
      applyAutocomplete('Alice, Bo, Charlie', 9, 'Bobby', { trailingSeparator: true }),
      { value: 'Alice, Bobby, Charlie', caret: 12 },
    )
  })
})
