import { test } from 'node:test'
import assert from 'node:assert/strict'
import { focusCandidates, matchFocused } from '../worker/main.mjs'

const ws = [
  { id: 'a', name: 'master', branch: 'refs/heads/master', path: '/p1' },
  { id: 'b', name: 'master', branch: 'master', path: '/p2' },
  { id: 'c', name: 'feature', branch: 'feature', path: '/p3' }
]

test('every workspace with the focused name and branch is a candidate', () => {
  assert.deepEqual(focusCandidates(ws, { displayName: 'master', branch: 'master' }), ['a', 'b'])
  assert.deepEqual(focusCandidates(ws, { displayName: 'feature', branch: 'feature' }), ['c'])
  assert.deepEqual(focusCandidates(ws, null), [])
})

test('an ambiguous focus is not guessed; a preferred candidate breaks the tie', () => {
  const ctx = { displayName: 'master', branch: 'master' }
  assert.equal(matchFocused(ws, ctx), null)
  assert.equal(matchFocused(ws, ctx, 'b'), 'b')
  assert.equal(matchFocused(ws, ctx, 'c'), null)
  assert.equal(matchFocused(ws, { displayName: 'feature', branch: 'feature' }), 'c')
})

test('workspaceId identifies clones before name and branch, including wrapped WSL ids', async () => {
  const { hostId } = await import('../worker/hosts.mjs')
  const clones = ['alpha', 'beta', 'gamma'].map((p) => ({ id: hostId('wsl:ubuntu', `${p}::/work`, 'git'), name: 'feature', branch: 'feature', path: `/${p}/work` }))
  assert.deepEqual(focusCandidates(clones, { workspaceId: 'beta::/work', displayName: 'feature', branch: 'feature' }), [clones[1].id])
  assert.deepEqual(focusCandidates(clones, { workspaceId: clones[2].id, displayName: 'old', branch: 'old' }), [clones[2].id])
  assert.deepEqual(focusCandidates(clones, { displayName: 'feature', branch: 'feature' }), clones.map((w) => w.id))
  assert.deepEqual(focusCandidates(clones, { workspaceId: 'unknown', displayName: 'feature', branch: 'feature' }), clones.map((w) => w.id))
})
