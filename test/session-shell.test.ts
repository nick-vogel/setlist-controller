import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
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

  /** The PATH that a shell has after the hook, in a session with that PATH. */
  const pathAfter = (path: string, file = envFile(1)) =>
    spawnSync('/bin/bash', ['-c', `. "${file}"; printf %s "$PATH"`], { env: { PATH: path }, encoding: 'utf8' }).stdout

  it('leaves the PATH alone where a timeout is installed, as on Linux, and adds its own last where none is', () => {
    const [installed, bare] = [scratch(), scratch()]
    writeFileSync(join(installed, 'timeout'), '', { mode: 0o755 })

    expect(pathAfter(installed)).toBe(installed)
    const unusable = scratch()
    writeFileSync(join(unusable, 'timeout'), '', { mode: 0o644 })

    expect(pathAfter(unusable)).toBe(`${unusable}:${join(REPO_ROOT, '.claude/bin')}`)
    expect(pathAfter(bare)).toBe(`${bare}:${join(REPO_ROOT, '.claude/bin')}`)
  })

  it('adds no PATH for a checkout whose path holds the separator, which no quoting escapes', () => {
    const copy = join(scratch(), 'two::files')
    cpSync(join(REPO_ROOT, '.claude/hooks'), join(copy, 'hooks'), { recursive: true })
    cpSync(join(REPO_ROOT, '.claude/bin'), join(copy, 'bin'), { recursive: true })
    const file = join(scratch(), 'env.sh')
    spawnSync(join(copy, 'hooks/session-shell.sh'), { env: { ...process.env, CLAUDE_ENV_FILE: file } })

    expect(readFileSync(file, 'utf8')).toContain('NO_NOMATCH')
    expect(pathAfter('/nowhere', file)).toBe('/nowhere')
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

  const isAlive = (pid: string) => spawnSync('kill', ['-0', readFileSync(pid, 'utf8').trim()]).status === 0

  it('leaves nothing that ignores the signal behind, once the command itself has ended', async () => {
    const pid = join(scratch(), 'pid')

    expect(run('0.5', 'sh', '-c', `sh -c 'trap "" TERM; sleep 5; sleep 5' >/dev/null 2>&1 & echo $! > ${pid}; wait`).status).toBe(124)
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false))
  })

  it('gives what the command started the rest of the time after the signal', () => {
    const done = join(scratch(), 'done')
    const worker = `trap 'sleep 0.3; echo done > ${done}; exit' TERM; while :; do sleep 0.05; done`

    expect(run('-k', '5', '0.5', 'sh', '-c', '"$@" >/dev/null 2>&1 & wait', 'sh', 'sh', '-c', worker).status).toBe(124)
    expect(existsSync(done)).toBe(true)
  })

  it('sends no second signal to what cleans up after a signal that was passed on', async () => {
    const [ready, signals] = [join(scratch(), 'ready'), join(scratch(), 'signals')]
    const worker = `trap 'echo TERM >> ${signals}' TERM; echo > ${ready}; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do sleep 0.1; done`
    const wrapper = spawn(timeout, ['-k', '2', '1.5', 'sh', '-c', '"$@" & wait', 'sh', 'sh', '-c', worker], { stdio: 'ignore' })
    const ended = new Promise((resolve) => wrapper.on('close', resolve))
    await vi.waitFor(() => expect(existsSync(ready)).toBe(true), 1400)
    wrapper.kill('SIGTERM')
    await ended

    expect(readFileSync(signals, 'utf8')).toBe('TERM\n')
  })

  it.each(['SIGINT', 'SIGQUIT'] as const)('passes %s on, and leaves nothing that the command started', async (signal) => {
    const pid = join(scratch(), 'pid')
    const wrapper = spawn(timeout, ['20', 'sh', '-c', `sleep 20 & echo $! > ${pid}; wait`], { stdio: 'ignore' })
    await vi.waitFor(() => expect(existsSync(pid) && readFileSync(pid, 'utf8')).toMatch(/\d+\n/), 5000)
    const ended = new Promise((resolve) => wrapper.on('close', resolve))
    wrapper.kill(signal)
    await ended

    await vi.waitFor(() => expect(isAlive(pid)).toBe(false))
  })

  it('waits out a time longer than a timer can hold', () => {
    expect(run('-k', '30d', '0.2', 'sh', '-c', 'trap "" TERM; sleep 0.5; exit 3')).toMatchObject({ status: 124, stderr: '' })
    expect(run('30d', 'true')).toMatchObject({ status: 0, stderr: '' })
  })

  it('kills a command that ignores the signal, once the time after it is up', () => {
    expect(run('-k', '0.3', '0.5', 'sh', '-c', 'trap "" TERM; sleep 2; sleep 2; sleep 2').status).toBe(137)
  })
})
