import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHosts, hostId, parseHostId, wslPath } from '../worker/hosts.mjs'
import { focusCandidates } from '../worker/main.mjs'

const env = { id: 'wsl:ubuntu', orcadDeployment: { kind: 'wsl', distro: 'Ubuntu' } }
const tree = { id: 'repo::/home/u/a b', repoId: 'repo', path: '/home/u/a b', displayName: 'feature', branch: 'refs/heads/feature', isMainWorktree: false }
function fake() {
  const calls: string[][] = []
  const runner = async (_cli: string, args: string[]) => {
    calls.push(args)
    if (args[0] === 'environment') return JSON.stringify({ ok: true, result: { environments: [env, { id: 'other', orcadDeployment: { kind: 'local' } }] } })
    if (args[0] === 'repo') return JSON.stringify({ ok: true, result: { repos: [{ id: 'repo', path: '/mnt/c/My repo', displayName: 'My repo', kind: 'git' }] } })
    if (args[1] === 'activate') return JSON.stringify({ ok: true, result: {} })
    return JSON.stringify({ ok: true, result: { worktrees: [tree, { ...tree, id: 'archived', isArchived: true }] } })
  }
  return { calls, runner }
}

test('converts Linux paths and round trips opaque ids', () => {
  assert.equal(wslPath('Ubuntu', '/mnt/c/My repo'), '\\\\wsl.localhost\\Ubuntu\\mnt\\c\\My repo')
  const id = hostId('wsl:ubuntu', 'repo::/home/a b')
  assert.deepEqual(parseHostId(id), { environment: 'wsl:ubuntu', worktree: 'repo::/home/a b', kind: 'git' })
  assert.equal(parseHostId('local-id'), null)
})

test('maps hosts, skips archived entries, shares calls and caches results', async () => {
  const { calls, runner } = fake()
  const hosts = createHosts({ platform: 'win32', cli: 'orca.exe', runner })
  const [list, same] = await Promise.all([hosts.list(), hosts.list()])
  assert.deepEqual(list, same)
  assert.deepEqual(list, [{ id: hostId(env.id, tree.id), kind: 'git', name: 'feature', path: '\\\\wsl.localhost\\Ubuntu\\home\\u\\a b', branch: 'feature', project: 'My repo', root: '\\\\wsl.localhost\\Ubuntu\\mnt\\c\\My repo', main: false, git: true }])
  assert.deepEqual(focusCandidates(list, { displayName: 'feature', branch: '' }), [list[0].id])
  await hosts.list()
  assert.equal(calls.length, 3)
})

test('isolates host failures and logs them only once', async () => {
  const { runner } = fake()
  const logs: string[] = []
  const failing = async (cli: string, args: string[]) => {
    if (args[0] === 'environment') return JSON.stringify({ ok: true, result: { environments: [env, { id: 'bad', orcadDeployment: { kind: 'wsl', distro: 'Bad' } }] } })
    if (args.includes('bad')) throw new Error('offline')
    return runner(cli, args)
  }
  const hosts = createHosts({ platform: 'win32', cli: 'orca.exe', runner: failing, cacheMs: 0, log: (s: string) => logs.push(s) })
  assert.equal((await hosts.list()).length, 1)
  await hosts.list()
  assert.equal(logs.length, 1)
  const missing = createHosts({ platform: 'win32', cli: null, cacheMs: 0, log: (s: string) => logs.push(s) })
  assert.deepEqual(await missing.list(), [])
  assert.deepEqual(await missing.list(), [])
  assert.equal(logs.length, 2)
})

test('non-Windows does not invoke the CLI and opening routes by id', async () => {
  const { calls, runner } = fake()
  assert.deepEqual(await createHosts({ platform: 'linux', cli: 'orca', runner }).list(), [])
  assert.equal(calls.length, 0)
  const hosts = createHosts({ platform: 'win32', cli: 'orca.exe', runner })
  let local = ''
  await hosts.open('local-id', (id: string) => { local = id })
  assert.equal(local, 'local-id')
  await hosts.open(hostId(env.id, tree.id), () => { throw new Error('wrong route') })
  assert.deepEqual(calls[0], ['worktree', 'activate', '--worktree', `id:${tree.id}`, '--environment', env.id, '--json'])
  await assert.rejects(hosts.open(hostId(env.id, 'folder', 'folder'), () => {}), /folder workspaces cannot be opened/)
})

test('answers from memory while reading again, and reports only real changes', async () => {
  const { runner } = fake()
  let name = 'feature'
  let hold: Promise<void> | null = null
  const slow = async (cli: string, args: string[]) => {
    if (args[0] !== 'worktree') return runner(cli, args)
    await hold
    return JSON.stringify({ ok: true, result: { worktrees: [{ ...tree, displayName: name }] } })
  }
  let changes = 0
  const hosts = createHosts({ platform: 'win32', cli: 'orca.exe', runner: slow, cacheMs: 0, onChange: () => changes++ })
  const settle = () => new Promise((r) => setTimeout(r, 10))
  assert.equal((await hosts.list())[0].name, 'feature')
  await hosts.list()
  await settle()
  assert.equal(changes, 0)
  name = 'renamed'
  let release = () => {}
  hold = new Promise((r) => (release = r))
  assert.equal((await hosts.list())[0].name, 'feature')
  release()
  await settle()
  assert.equal(changes, 1)
  assert.equal((await hosts.list())[0].name, 'renamed')
})
