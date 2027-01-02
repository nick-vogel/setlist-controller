import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { REPO_ROOT } from './set-builder-harness.ts'

// What a Claude Code session's shell commands run with in this repository: the SessionStart hook
// (.claude/hooks/session-shell.sh) and the `timeout` it puts last in the PATH.

const hook = join(REPO_ROOT, '.claude/hooks/session-shell.sh')
const timeout = join(REPO_ROOT, '.claude/bin/timeout')

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'session-shell-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

// The environment file after that many starts of a session, with what another hook left in it first.
function envFile(starts: number, before = ''): string {
  const file = join(scratch(), 'env.sh')
  writeFileSync(file, before)
  for (let start = 0; start < starts; start++) {
    // What a SessionStart hook prints goes into the prompt.
    expect(spawnSync(hook, { env: { ...process.env, CLAUDE_ENV_FILE: file }, encoding: 'utf8' })).toMatchObject({ status: 0, stdout: '', stderr: '' })
  }
  return file
}

describe('the session shell hook', () => {
  it('writes each line once, however often a session starts, after what another hook left', () => {
    const lines = readFileSync(envFile(3, 'export A=1'), 'utf8').split('\n').filter(Boolean)

    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('export A=1')
  })

  // CI's Linux image has no zsh. Its run proves that the lines leave bash alone, with unset variables refused.
  it.each(['/bin/zsh', '/bin/bash'].filter((shell) => existsSync(shell)))(
    'has %s pass on a glob that matches no file, and find a timeout',
    (shell) => {
      const command = `. "${envFile(1)}"; printf '%s ' a.nope*; timeout 9 echo ran`

      expect(spawnSync(shell, ['-euc', command], { cwd: scratch(), encoding: 'utf8' })).toMatchObject({
        status: 0,
        stdout: 'a.nope* ran\n',
        stderr: '',
      })
    },
  )

  it('keeps an installed timeout before its own', () => {
    const path = spawnSync('/bin/bash', ['-c', `. "${envFile(1)}"; printf %s "$PATH"`], { encoding: 'utf8' }).stdout

    expect(path).toBe(`${process.env.PATH}:${join(REPO_ROOT, '.claude/bin')}`)
  })
})

describe('the timeout', () => {
  const run = (...args: string[]) => spawnSync(timeout, args, { encoding: 'utf8' })

  it("exits as the command did, with the command's own flags and output", () => {
    expect(run('1m', 'sh', '-c', 'echo "$0"; exit 7', '-k')).toMatchObject({ status: 7, stdout: '-k\n' })
    expect(run('5', 'no-such-command')).toMatchObject({ status: 127 })
    expect(run('soon', 'true')).toMatchObject({ status: 125 })
  })

  it('ends the command and what it started when the time is up', async () => {
    const pid = join(scratch(), 'pid')

    expect(run('0.5', 'sh', '-c', `sleep 30 & echo $! > ${pid}; wait`).status).toBe(124)
    expect(spawnSync('kill', ['-0', readFileSync(pid, 'utf8').trim()]).status).not.toBe(0)
  })

  it('kills a command that ignores the signal, once the time after it is up', () => {
    expect(run('-k', '0.3', '0.5', 'sh', '-c', 'trap "" TERM; sleep 2; sleep 2; sleep 2').status).toBe(137)
  })
})
