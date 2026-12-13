import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildScriptCommand, extractMessage, failureReason, generateMessage } from '../worker/commitMessage.mjs'

const rule = '-'.repeat(50)

test('the script always runs as a dry run, inside the distro for a WSL project', () => {
  const cmd = buildScriptCommand('\\\\wsl.localhost\\Ubuntu\\home\\u\\a b', '/opt/ef-commit', 'win32')
  assert.deepEqual(cmd.args, ['-d', 'Ubuntu', '--cd', '/home/u/a b', '--exec', 'bash', '-lc', '/opt/ef-commit --dry-run --force'])
  assert.throws(() => buildScriptCommand('C:\\repo', '/opt/ef-commit', 'win32'), /WSL project/)
})

test('takes the proposal between the rules and nothing else', () => {
  assert.equal(extractMessage(`Rama principal: master\n${rule}\nFIX:\n\nResumen: x\n\n- uno\n${rule}\nCosto`), 'FIX:\n\nResumen: x\n\n- uno')
  assert.equal(extractMessage('No hay cambios detectados.'), null)
  assert.equal(failureReason('Rama principal: master\n', 'Error: no se pudo\n  detalle'), 'Error: no se pudo')
})

test('runs a script and reports its message or its error', { skip: process.platform === 'win32' && 'needs bash' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gtb-msg-'))
  const script = join(dir, 'fake')
  writeFileSync(script, `#!/bin/sh\n[ "$1 $2" = "--dry-run --force" ] || exit 9\necho '${rule}'\necho 'FEATURE:'\necho '${rule}'\n`)
  chmodSync(script, 0o755)
  assert.equal(await generateMessage(dir, script), 'FEATURE:')
  writeFileSync(script, '#!/bin/sh\necho "Error: sin permiso" >&2\nexit 1\n')
  await assert.rejects(generateMessage(dir, script), /Error: sin permiso/)
  rmSync(dir, { recursive: true, force: true })
})
