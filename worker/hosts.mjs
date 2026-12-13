import { execFile } from 'node:child_process'
import path from 'node:path'
import { orcaCli } from './reveal.mjs'

const PREFIX = 'git-toolbox:wsl:'

export function hostId(environment, worktree, kind = 'git') {
  return PREFIX + Buffer.from(JSON.stringify([environment, worktree, kind])).toString('base64url')
}

export function parseHostId(id) {
  if (typeof id !== 'string' || !id.startsWith(PREFIX)) return null
  try {
    const value = JSON.parse(Buffer.from(id.slice(PREFIX.length), 'base64url').toString())
    if (Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === 'string' && v) && ['git', 'folder'].includes(value[2])) {
      return { environment: value[0], worktree: value[1], kind: value[2] }
    }
  } catch {}
  throw new Error('Invalid WSL workspace ID')
}

export function wslPath(distro, linuxPath) {
  if (typeof linuxPath !== 'string' || !linuxPath.startsWith('/') || !distro || /[\\/]/.test(distro)) throw new Error('Invalid WSL path')
  return `\\\\wsl.localhost\\${distro}${linuxPath.replace(/\//g, '\\')}`
}

function execCli(cli, args) {
  return new Promise((resolve, reject) => {
    execFile(cli, args, { timeout: 15_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout)
    })
  })
}

/** Runner accepts the executable and arguments and returns stdout only. */
export function createHosts({ platform = process.platform, runner = execCli, cli, log = () => {}, onChange = () => {}, cacheMs = 5000 } = {}) {
  const executable = cli === undefined
    ? orcaCli(/** @type {any} */ (process).resourcesPath ?? path.win32.join(path.win32.dirname(process.execPath), 'resources'), platform)
    : cli
  let cached = []
  let loaded = false
  let expires = 0
  let pending = null
  const logged = new Set()
  const warn = (key, err) => {
    if (!logged.has(key)) {
      logged.add(key)
      log(`WSL workspaces unavailable (${key}): ${err?.message ?? err}`)
    }
  }
  async function call(args) {
    if (!executable) throw new Error('Orca CLI not found')
    const response = JSON.parse(await runner(executable, [...args, '--json']))
    if (!response.ok) throw new Error(response.error?.message ?? 'Orca CLI failed')
    return response.result
  }
  async function load() {
    if (platform !== 'win32') return []
    let environments
    try {
      environments = (await call(['environment', 'list'])).environments
    } catch (err) {
      warn('environments', err)
      return []
    }
    const lists = await Promise.all(environments.filter((e) => e.orcadDeployment?.kind === 'wsl').map(async (env) => {
      try {
        const [trees, repositories] = await Promise.all([
          call(['worktree', 'list', '--environment', env.id, '--limit', '500']),
          call(['repo', 'list', '--environment', env.id])
        ])
        const repos = new Map(repositories.repos.map((r) => [r.id, r]))
        return trees.worktrees.filter((w) => !w.isArchived).map((w) => {
          const repo = repos.get(w.repoId)
          const kind = repo?.kind === 'folder' ? 'folder' : 'git'
          return {
            id: hostId(env.id, w.id, kind), kind, name: w.displayName,
            path: wslPath(env.orcadDeployment.distro, w.path),
            branch: (w.branch ?? '').replace(/^refs\/heads\//, '') || null,
            project: kind === 'git' ? (repo?.displayName ?? null) : null,
            root: repo?.path ? wslPath(env.orcadDeployment.distro, repo.path) : null,
            main: !!w.isMainWorktree, git: kind === 'git'
          }
        })
      } catch (err) {
        warn(env.id, err)
        return []
      }
    }))
    return lists.flat()
  }
  function refresh() {
    if (pending) return pending
    pending = load().catch((err) => {
      warn('listing', err)
      return []
    }).then((result) => {
      const changed = loaded && JSON.stringify(result) !== JSON.stringify(cached)
      cached = result
      loaded = true
      expires = Date.now() + cacheMs
      if (changed) onChange()
      return result
    }).finally(() => { pending = null })
    return pending
  }
  /**
   * Only the first call waits for the CLI (over a second). Later ones answer with the last list at once,
   * and an expired one is read again behind them; onChange tells when that read found something new.
   */
  function list() {
    if (!loaded) return refresh()
    if (Date.now() >= expires) void refresh()
    return Promise.resolve(cached)
  }
  async function open(id, openLocal) {
    const host = parseHostId(id)
    if (!host) return openLocal(id)
    if (host.kind === 'folder') throw new Error('WSL folder workspaces cannot be opened by the Orca CLI')
    await call(['worktree', 'activate', '--worktree', `id:${host.worktree}`, '--environment', host.environment])
  }
  return { list, open }
}
