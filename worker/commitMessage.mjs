// "Generate message": runs the person's own commit script where the repository lives and takes the
// proposal it prints. The script writes the message; this file only runs it and reads it back.
import { execFile } from 'node:child_process'
import { parseRepoPath } from './git.mjs'

// Always added, never left to the setting: without --dry-run such a script stages, commits and pushes.
export const SCRIPT_FLAGS = '--dry-run --force'
const TIMEOUT = 300_000

/** @param {string} repo @param {string} command the script, as typed in the settings */
export function buildScriptCommand(repo, command, platform = process.platform) {
  const loc = parseRepoPath(repo)
  const line = `${command} ${SCRIPT_FLAGS}`
  // A login shell, so tools the script calls (python, codex) are on PATH.
  if (loc.kind === 'wsl' && platform === 'win32') {
    return { file: 'wsl.exe', args: ['-d', loc.distro, '--cd', loc.path, '--exec', 'bash', '-lc', line], cwd: undefined }
  }
  if (platform === 'win32') throw new Error('Message generation needs a WSL project')
  return { file: 'bash', args: ['-lc', line], cwd: loc.path }
}

/** The proposal is printed between two rules of dashes. Returns null when there is none. */
export function extractMessage(output) {
  const lines = output.replace(/\r\n/g, '\n').split('\n')
  const rules = lines.flatMap((l, i) => (/^-{20,}$/.test(l) ? [i] : []))
  if (rules.length < 2) return null
  return lines.slice(rules[0] + 1, rules.at(-1)).join('\n').trim() || null
}

/** The line that says what went wrong: an "Error:" one if the script printed it, else the last one. */
export function failureReason(stdout, stderr) {
  const lines = `${stdout}\n${stderr}`.split('\n').map((l) => l.trim()).filter(Boolean)
  return lines.findLast((l) => l.startsWith('Error')) ?? lines.at(-1) ?? 'the script printed nothing'
}

export function generateMessage(repo, command, { platform = process.platform, run = execFile } = {}) {
  const cmd = buildScriptCommand(repo, command, platform)
  return new Promise((resolve, reject) => {
    const child = run(cmd.file, cmd.args, { cwd: cmd.cwd, timeout: TIMEOUT, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const message = err ? null : extractMessage(String(stdout))
      if (message) resolve(message)
      else reject(new Error(err?.killed ? 'The script took too long' : failureReason(String(stdout), String(stderr))))
    })
    // Nothing can answer a question from here: the script reads end of input instead of waiting.
    child?.stdin?.end()
  })
}
