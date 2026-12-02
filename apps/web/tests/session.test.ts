import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { fetchSession, SessionFetchError } from '../src/lib/session'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('fetchSession error mapping', () => {
  it('maps 404 to not-found', async () => {
    globalThis.fetch = async () => new Response(null, { status: 404 })
    await assert.rejects(
      () => fetchSession('ZZZZZZ'),
      (err: unknown) =>
        err instanceof SessionFetchError &&
        err.kind === 'not-found' &&
        err.status === 404 &&
        err.message.includes('ZZZZZZ'),
    )
  })

  it('maps 400 to invalid with server message', async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: 'Join code must be 6 characters' }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      })
    await assert.rejects(
      () => fetchSession('BAD'),
      (err: unknown) =>
        err instanceof SessionFetchError &&
        err.kind === 'invalid' &&
        err.status === 400 &&
        err.message === 'Join code must be 6 characters',
    )
  })

  it('maps 429 to server with friendly rate-limit copy', async () => {
    globalThis.fetch = async () => new Response('Too Many Requests', { status: 429 })
    await assert.rejects(
      () => fetchSession('K7M2QX'),
      (err: unknown) =>
        err instanceof SessionFetchError &&
        err.kind === 'server' &&
        err.status === 429 &&
        err.message.includes('Too many requests'),
    )
  })

  it('maps fetch rejection to network', async () => {
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    await assert.rejects(
      () => fetchSession('K7M2QX'),
      (err: unknown) => err instanceof SessionFetchError && err.kind === 'network',
    )
  })
})
