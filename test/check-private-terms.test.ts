import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REPO_ROOT } from './set-builder-harness.ts';

// scripts/check-private-terms.mjs against a scratch git repository and a scratch terms file. The terms here are made up:
// the real list stays outside the repository, since it names what it guards (.claude/rules/public-repository.md).
const SCRIPT = join(REPO_ROOT, 'scripts/check-private-terms.mjs');
const TERMS = ['# a comment', '', 'Example Fellowship', 'word:EXF', 'retired-host-01'].join('\n');

let dir: string;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

function git(...args: string[]) {
  const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

async function scratch(email = 'maintainer@users.noreply.github.com') {
  await mkdir(join(REPO_ROOT, 'dist'), { recursive: true });
  dir = await mkdtemp(join(REPO_ROOT, 'dist/private-terms-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Maintainer');
  git('config', 'user.email', email);
  await writeFile(join(dir, 'terms.txt'), TERMS);
  await writeFile(join(dir, 'README.md'), 'A setlist controller.\n');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'First commit');
  return git('rev-parse', 'HEAD');
}

async function commit(file: string, text: string | Uint8Array, message = 'A change') {
  await writeFile(join(dir, file), text);
  git('add', file);
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}

function check(args: string[], { terms = join(dir, 'terms.txt'), input }: { terms?: string; input?: string } = {}) {
  return spawnSync('node', [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', input, env: { ...process.env, PRIVATE_TERMS_FILE: terms } });
}

describe('pnpm check:private', () => {
  it('passes a tree and a range that hold no private term', async () => {
    const first = await scratch();
    await commit('notes.md', 'The Sunday set, with an EXFIL line that is no whole word.\n');
    expect(check([]).status).toBe(0);
    expect(check(['--range', `${first}..HEAD`]).status).toBe(0);
  });

  it('fails a tracked file that holds a term, in any letter case, and names the file and the line', async () => {
    await scratch();
    await commit('notes.md', 'one\nPlayback at example fellowship.\n');
    const result = check([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('notes.md:2');
  });

  it('reads a tracked file whose name is not ASCII', async () => {
    await scratch();
    await commit('café.md', 'clean\n');
    expect(check([]).status).toBe(0);
    await commit('café.md', 'clean\nExample Fellowship\n');
    const result = check([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('café.md:2 holds the term on line 3');
  });

  it('matches a word: term as a whole word only', async () => {
    await scratch();
    await commit('notes.md', 'Ready for the EXF band.\n');
    const result = check([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('notes.md:1 holds the term on line 4');
  });

  it('reads a word: line with a space after the colon as the same whole-word term', async () => {
    const first = await scratch();
    await writeFile(join(dir, 'terms.txt'), 'word: EXF');
    await commit('notes.md', 'Ready for the EXF band.\n', 'Ready for the EXF band');
    const tree = check([]);
    expect(tree.status).toBe(1);
    expect(tree.stderr).toContain('notes.md:1 holds the term on line 1');
    const range = check(['--range', `${first}..HEAD`]);
    expect(range.status).toBe(1);
    expect(range.stderr).toContain("'s message holds the term on line 1");
    expect(range.stderr).toContain(', notes.md holds the term on line 1');
    expect(check(['--stdin'], { input: 'Ready for the EXF band.' }).status).toBe(1);
    expect(check(['--stdin'], { input: 'Ready for the EXFIL band.' }).status).toBe(0);
  });

  it.for([{ line: 'word:' }, { line: 'word:   ' }, { line: 'word: \u00a0\t' }])(
    'refuses a list line $line with no term after the colon, with exit 2 and the line number, and checks nothing',
    async ({ line }) => {
      await scratch();
      await writeFile(join(dir, 'terms.txt'), `${TERMS}\n${line}`);
      await commit('notes.md', 'Example Fellowship\n');
      for (const result of [check([]), check(['--stdin'], { input: 'Example Fellowship' })]) {
        expect(result.status).toBe(2);
        expect(result.stderr).toMatch(/^check:private: line 6 of .* has "word:" with no term after it/);
        expect(result.stderr).not.toContain('holds the term');
      }
    },
  );

  // A term of more than one word, written the ways a hard wrap, an editor or a paste can part its words. `line` is the
  // line the term starts on, which the tree finding names; `term` is its line in the terms file.
  const SPLIT = [
    { file: 'break.md', text: 'one\nPlayback at Example\nFellowship tonight.\n', line: 2, term: 3 },
    { file: 'spaces.md', text: 'At Example  Fellowship.\n', line: 1, term: 3 },
    { file: 'tab.md', text: 'At Example\tFellowship.\n', line: 1, term: 3 },
    { file: 'nbsp.md', text: 'At Example\u00a0Fellowship.\n', line: 1, term: 3 },
    { file: 'trailing.md', text: 'At Example \nFellowship.\n', line: 1, term: 3 },
    { file: 'crlf.md', text: 'one\r\ntwo\r\nAt Example\r\nFellowship.\r\n', line: 3, term: 3 },
    { file: 'quote.md', text: '> At Example\n> Fellowship.\n', line: 1, term: 3 },
    { file: 'nested.md', text: '> > - At Example\n> >   Fellowship.\n', line: 1, term: 3 },
    { file: 'list.md', text: '* At Example\n* Fellowship.\n', line: 1, term: 3 },
    { file: 'numbered.md', text: '1. At Example\n2) Fellowship.\n', line: 1, term: 3 },
    { file: 'comment.ts', text: 'const a = 1;\n// At Example\n// Fellowship.\n', line: 2, term: 3 },
    { file: 'block.ts', text: '/**\n * At Example\n * Fellowship.\n */\n', line: 2, term: 3 },
    { file: 'shell.sh', text: '# At Example\n## Fellowship.\n', line: 1, term: 3 },
    { file: 'hyphen.md', text: 'On retired-\nhost-01.\n', line: 1, term: 5 },
    { file: 'three.md', text: 'x\nOn retired-\nhost-\n01.\n', line: 2, term: 5 },
    { file: 'words.md', text: 'x\nWith Alder\nBirch\n  Cedar.\n', line: 2, term: 6 },
  ];

  it('finds a term of more than one word parted by a line break or other white space, in the tree, a range and a message', async () => {
    const first = await scratch();
    await writeFile(join(dir, 'terms.txt'), `${TERMS}\nAlder Birch Cedar`);
    for (const { file, text } of SPLIT) await writeFile(join(dir, file), text);
    git('add', ...SPLIT.map(({ file }) => file));
    // Each of the three terms is in the message once, split.
    const message = ['break.md', 'three.md', 'words.md'].map((name) => SPLIT.find(({ file }) => file === name)?.text).join('\n');
    const sha = (await commit('README.md', 'A setlist controller, wrapped.\n', `A change\n\n${message}`)).slice(0, 7);

    const tree = check([]);
    expect(tree.status).toBe(1);
    for (const { file, line, term } of SPLIT) expect(tree.stderr).toContain(`check:private: ${file}:${line} holds the term on line ${term} `);

    const range = check(['--range', `${first}..HEAD`]);
    expect(range.status).toBe(1);
    for (const term of [3, 5, 6]) expect(range.stderr).toContain(`commit ${sha}'s message holds the term on line ${term} `);
    for (const { file, term } of SPLIT) expect(range.stderr).toContain(`commit ${sha}, ${file} holds the term on line ${term} `);
  });

  it('finds a term of more than one word parted by a line break or other white space on stdin', async () => {
    await scratch();
    await writeFile(join(dir, 'terms.txt'), `${TERMS}\nAlder Birch Cedar`);
    for (const { text, term } of SPLIT) {
      const stdin = check(['--stdin'], { input: text });
      expect(stdin.status).toBe(1);
      expect(stdin.stderr).toContain(`stdin holds the term on line ${term} `);
    }
  });

  it('finds, in a range, a split term whose one part a commit adds beside parts it leaves unchanged, and only that one', async () => {
    await scratch();
    await writeFile(join(dir, 'terms.txt'), `${TERMS}\nAlder Birch Cedar`);
    await commit('notes.md', 'the\nFellowship meets.\n');
    await commit('words.md', 'With Alder\nBirch\nlater.\n');
    await commit('old.md', 'first\nAt Example\nFellowship.\nkeep\n');
    await commit('joined.md', 'At Example\nlater\nFellowship.\n');
    const before = git('rev-parse', 'HEAD');
    // old.md held its split term before the range, and loses lines only around it, so only notes.md and words.md, by
    // their new lines, and joined.md, by the line it loses, make one here.
    await writeFile(join(dir, 'old.md'), 'At Example\nFellowship.\nchanged\n');
    await writeFile(join(dir, 'words.md'), 'With Alder\nBirch\nCedar.\n');
    await writeFile(join(dir, 'joined.md'), 'At Example\nFellowship.\n');
    git('add', 'old.md', 'words.md', 'joined.md');
    const sha = (await commit('notes.md', 'Example\nFellowship meets.\n')).slice(0, 7);
    const result = check(['--range', `${before}..HEAD`]);
    expect(result.status).toBe(1);
    expect(result.stderr.trim().split('\n').sort()).toEqual([
      `check:private: commit ${sha}, joined.md holds the term on line 3 of ${join(dir, 'terms.txt')}`,
      `check:private: commit ${sha}, notes.md holds the term on line 3 of ${join(dir, 'terms.txt')}`,
      `check:private: commit ${sha}, words.md holds the term on line 6 of ${join(dir, 'terms.txt')}`,
    ]);
  });

  it('finds, in a range, a term that starts inside an unchanged copy of itself and ends on an added line', async () => {
    await scratch();
    await writeFile(join(dir, 'terms.txt'), `${TERMS}\nAlder Birch Cedar\nEcho Echo`);
    await commit('echo.md', 'Echo\nEcho\nx\n');
    const before = git('rev-parse', 'HEAD');
    const sha = (await commit('echo.md', 'Echo\nEcho\nEcho\n')).slice(0, 7);
    const result = check(['--range', `${before}..HEAD`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`commit ${sha}, echo.md holds the term on line 7 `);
  });

  it("finds a split term that a merge commit's own conflict resolution joins by dropping the line between its parts", async () => {
    await scratch();
    await commit('notes.md', 'a\nAt Example\nb\nFellowship.\n');
    git('checkout', '-q', '-b', 'side');
    await commit('notes.md', 'a\nAt Example\nside\nFellowship.\n');
    git('checkout', '-q', 'main');
    await commit('notes.md', 'a\nAt Example\nmain\nFellowship.\n');
    expect(spawnSync('git', ['merge', '-q', 'side'], { cwd: dir }).status).not.toBe(0);
    const merge = (await commit('notes.md', 'a\nAt Example\nFellowship.\n', 'Merge side')).slice(0, 7);
    const result = check(['--range', 'HEAD^!']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`commit ${merge}, notes.md holds the term on line 3 `);
  });

  it('fails a range in which one commit adds a term and a later one removes it, since the history is public too', async () => {
    const first = await scratch();
    await commit('notes.md', 'retired-host-01.local\n');
    await commit('notes.md', 'the production Mac\n');
    expect(check([]).status).toBe(0);
    const result = check(['--range', `${first}..HEAD`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('notes.md');
  });

  it('reads an added line that starts with "++ " as a line, not as a file header', async () => {
    const first = await scratch();
    await commit('notes.md', '++ Example Fellowship\nthe EXF band\n');
    const result = check(['--range', `${first}..HEAD`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(', notes.md holds the term on line 3');
    expect(result.stderr).toContain(', notes.md holds the term on line 4');
  });

  it('fails a tracked file whose name holds a term, a binary one too', async () => {
    await scratch();
    await commit('retired-host-01.png', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
    const result = check([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('path retired-host-01.png holds the term on line 5');
  });

  it('fails a range that adds a file, or renames one, to a name that holds a term', async () => {
    const first = await scratch();
    await commit('Example Fellowship.md', 'clean body\n');
    const added = check(['--range', `${first}..HEAD`]);
    expect(added.status).toBe(1);
    expect(added.stderr).toContain(', path Example Fellowship.md holds the term on line 3');

    const before = git('rev-parse', 'HEAD');
    git('mv', 'README.md', 'retired-host-01.md');
    git('commit', '-q', '-m', 'Rename');
    const renamed = check(['--range', `${before}..HEAD`]);
    expect(renamed.status).toBe(1);
    expect(renamed.stderr).toContain(', path retired-host-01.md holds the term on line 5');
  });

  it('passes a range that deletes a file whose name holds a term', async () => {
    await scratch();
    await commit('retired-host-01.md', 'clean\n');
    const before = git('rev-parse', 'HEAD');
    git('rm', '-q', 'retired-host-01.md');
    git('commit', '-q', '-m', 'Remove the old note');
    expect(check(['--range', `${before}..HEAD`]).status).toBe(0);
  });

  it('reads the lines of a root commit even where git is set not to show one', async () => {
    const root = await scratch();
    await writeFile(join(dir, 'terms.txt'), `${TERMS}\nsetlist controller`);
    const result = spawnSync('node', [SCRIPT, '--range', root], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, PRIVATE_TERMS_FILE: join(dir, 'terms.txt'), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'log.showRoot', GIT_CONFIG_VALUE_0: 'false' },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(', README.md holds the term on line 6');
  });

  it('fails a range whose commit message holds a term', async () => {
    const first = await scratch();
    await commit('notes.md', 'clean\n', 'Lights for Example Fellowship');
    const result = check(['--range', `${first}..HEAD`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("'s message holds the term on line 3");
  });

  it('fails a range with a commit whose author or committer address holds a term', async () => {
    const first = await scratch();
    git('config', 'user.email', 'me@retired-host-01.example');
    await commit('notes.md', 'clean\n');
    const author = check(['--range', `${first}..HEAD`]);
    expect(author.status).toBe(1);
    expect(author.stderr).toContain("'s author and committer holds the term on line 5");

    git('config', 'user.email', 'maintainer@users.noreply.github.com');
    const before = git('rev-parse', 'HEAD');
    const committed = spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'Clean'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_EMAIL: 'ops@retired-host-01.example' } });
    expect(committed.status).toBe(0);
    const committer = check(['--range', `${before}..HEAD`]);
    expect(committer.status).toBe(1);
    expect(committer.stderr).toContain("'s author and committer holds the term on line 5");
  });

  it('fails text on stdin that holds a term, for a pull request title and body', async () => {
    await scratch();
    const dirty = check(['--stdin'], { input: 'Fix the cue lights\n\nFor Example Fellowship.' });
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain('stdin holds the term on line 3');
    expect(check(['--stdin'], { input: 'Fix the cue lights' }).status).toBe(0);
  });

  it.for([
    { args: ['--', '--stdin'] },
    { args: ['--', '--range', 'HEAD~1..HEAD'] },
    { args: ['--rang', 'HEAD~1..HEAD'] },
    { args: ['--stdin', '--range', 'HEAD~1..HEAD'] },
    { args: ['--range', ''] },
    { args: ['--range=--stdin'] },
    { args: ['--range=--branches=nope'] },
    { args: ['--range', 'HEAD~1..HEAD', '--range', 'HEAD..HEAD'] },
    { args: ['--stdin', '--stdin'] },
    { args: ['--'] },
    { args: ['--range', 'no-such-ref..HEAD'] },
  ])(
    'refuses $args with exit 2 and checks nothing, even with no terms file',
    async ({ args }) => {
      await scratch();
      await commit('notes.md', 'clean\n');
      const result = check(args, { terms: join(dir, 'no-such-terms.txt') });
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/^check:private: /);
      expect(result.stderr).not.toContain('no private terms file');
    },
  );

  it('reads --range=<range> as --range <range>', async () => {
    const first = await scratch();
    await commit('notes.md', 'retired-host-01\n');
    await commit('notes.md', 'clean\n');
    const result = check([`--range=${first}..HEAD`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('notes.md holds the term on line 5');
  });

  it('skips with a note, exit 0, where no terms file exists, as in a contributor clone', async () => {
    await scratch();
    await commit('notes.md', 'Example Fellowship\n');
    const result = check([], { terms: join(dir, 'no-such-terms.txt') });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('no private terms file');
  });
});

// The check that needs no list: IP addresses. The addresses it refuses are built here at runtime, so this file passes
// the check itself. All are made up.
describe('pnpm check:private on IP addresses', () => {
  const tailnet = [100, 64, 0, 7].join('.');
  const tailnetIPv6 = ['fd7a', '115c', 'a1e0', '', '4a'].join(':');
  const IPV4 = 'holds an IPv4 address outside the ranges the rule allows';
  const IPV6 = 'holds an IPv6 address outside the ranges the rule allows';
  const lines = (stderr: string, holds: string) => stderr.split('\n').flatMap((line) => (line.endsWith(` ${holds}`) ? [Number(line.match(/:(\d+) holds/)?.[1])] : []));
  /** What the tree check finds of one kind, as the text of each line it names, so a miss shows by name. */
  const named = async (texts: string[], holds: string) => {
    await scratch();
    await commit('hosts.md', texts.join('\n'));
    const result = check([]);
    return { ...result, texts: lines(result.stderr, holds).map((line) => texts[line - 1]) };
  };

  it('passes the ranges the rule allows, version numbers and the made-up addresses the tests need', async () => {
    const allowed = [
      'Hosts 192.0.2.10, 198.51.100.7 and 203.0.113.255, in 192.0.2.0/24.',
      'The stage network is 10.255.255.255, 172.16.0.1, 172.31.255.255 and http://192.168.10.50:8080/leader.',
      'The app on 127.0.0.1:3000 listens on 0.0.0.0, with the subnet mask 255.255.255.0 or 255.0.0.0.',
      'tcp4  0  0  192.168.1.20.52311  192.0.2.10.443  ESTABLISHED',
      'http://stage-2.192.0.2.10.nip.io:8080/leader, worker-2.192.168.1.20, app_1.10.0.0.5.443 and stage-2.192.0.2.10.1-a.nip.io.',
      'The shares \\\\v2.192.0.2.10\\sets and "\\n2.192.0.2.10".',
      'A log says "up\\n192.168.1.20\\t10.0.0.5\\n".',
      'Versions 1.2.3, 3.12, 1.2.3.4.5.6, v10.0.0.1, v11.2.3.4.5, V3.3.11.2, v1.10.0.0.1-beta and 300.1.1.1.',
      'Mozilla/5.0 Chrome/141.0.0.0 Safari/537.36',
      'Eos 3.3.10.28 refuses 8.8.8.8, 8.8.4.4, 1.2.3.4, 8.0.0.1, 172.15.0.1 and 172.32.0.1, and 169.254.12.34 is self-assigned.',
      'Hosts 2001:db8::7, [2001:DB8:0:1::2]:443 and 2001:db8:1:2:3:4:5:6, in 2001:db8::/32.',
      'The app on http://[::1]:3000 listens on ::, and fe80::1%lo0 is loopback, ::ffff a prefix.',
      'A phone at ::ffff:192.168.1.20, ::ffff:127.0.0.1 or ::ffff:192.0.2.10.',
      'A string "web 2001:db8::7\\n2001:db8::8\\n" and echo "::add-mask::$TOKEN".',
      'li::before, a::after, std::fs, $1::uuid[] and now()::date, at 12:34:56, with a MAC 00:00:5e:00:53:01.',
    ];
    // The last line shows that the check reads these lines at all.
    expect((await named([...allowed, tailnet], IPV4)).stderr.trim()).toBe(`check:private: hosts.md:${allowed.length + 1} ${IPV4}`);
    const first = git('rev-parse', 'HEAD');
    const text = allowed.join('\n');
    await commit('notes.md', text, text);
    expect(check(['--range', `${first}..HEAD`])).toMatchObject({ status: 0, stderr: '' });
    expect(check(['--stdin'], { input: text })).toMatchObject({ status: 0, stderr: '' });
  });

  it('fails an address the rule keeps out in the tree, a range and stdin, and never prints it', async () => {
    const first = await scratch();
    await commit('hosts.md', `clean\nThe box is on ${tailnet}.\nAnd on ${tailnetIPv6}.\n`, `Reach ${tailnet} or ${tailnetIPv6}`);
    await commit('hosts.md', 'clean\n');
    const sha = git('rev-parse', '--short=7', 'HEAD~1');
    const range = check(['--range', `${first}..HEAD`]);
    git('checkout', '-q', 'HEAD~1');
    const tree = check([]);
    const stdin = check(['--stdin'], { input: `Fix the chart\n\nSee http://${tailnet}:8080 and http://[${tailnetIPv6}]:80` });
    expect(tree.stderr.trim().split('\n')).toEqual([`check:private: hosts.md:2 ${IPV4}`, `check:private: hosts.md:3 ${IPV6}`]);
    expect(range.stderr.trim().split('\n').sort()).toEqual([
      `check:private: commit ${sha}'s message ${IPV4}`,
      `check:private: commit ${sha}'s message ${IPV6}`,
      `check:private: commit ${sha}, hosts.md ${IPV4}`,
      `check:private: commit ${sha}, hosts.md ${IPV6}`,
    ]);
    expect(stdin.stderr.trim().split('\n')).toEqual([`check:private: stdin ${IPV4}`, `check:private: stdin ${IPV6}`]);
    for (const result of [tree, range, stdin]) expect(result.status).toBe(1);
  });

  it('fails an address just outside each allowed range', async () => {
    const outside = [
      [9, 255, 255, 255], [11, 0, 0, 1], [100, 127, 255, 254], [126, 0, 0, 1], [128, 0, 0, 1], [169, 254, 12, 35], [172, 15, 0, 2], [172, 32, 0, 2],
      [192, 0, 3, 1], [192, 167, 0, 1], [192, 169, 0, 1], [198, 51, 101, 1], [203, 0, 114, 1], [8, 8, 8, 9], [0, 0, 0, 1],
    ].map((octets) => octets.join('.'));
    expect((await named(outside, IPV4)).texts).toEqual(outside);
  });

  it('fails an IPv4 address however it is written: after a written \\n, in a URL or a path, or beside a word', async () => {
    const texts = [
      `up\\n${tailnet}`,
      `"up\\n${tailnet}\\n"`,
      `up\\r\\n${tailnet}\\tdown`,
      `up\\u000a${tailnet}`,
      `up\\x0a${tailnet}`,
      `up\\\\n${tailnet}`,
      `http://${tailnet}:8080/leader`,
      `const d = "ssh root@${tailnet}"`,
      `hosts/${tailnet}`,
      `docs/${tailnet}-notes.md`,
      `${tailnet}.log`,
      `The box is ${tailnet}.Restart it.`,
      `host_${tailnet}`,
      `${tailnet}_prod`,
      `host.${tailnet}`,
      `https://node1.${tailnet}.nip.io/api`,
      `https://v2.${tailnet}.nip.io`,
      `https://worker-2.${tailnet}.nip.io`,
      `https://${tailnet}.1-a.nip.io`,
      `${tailnet}.3s`,
      `nodé1.${tailnet}`,
      `\\\\v2.${tailnet}\\share`,
      `tcp4  0  0  192.168.1.20.52311  ${tailnet}.443  ESTABLISHED`,
      `IP ${tailnet}.51234 > 192.168.1.20.8000: UDP, length 24`,
      `worker-2.${tailnet}.443`,
      `up\\n${tailnet}.22`,
    ];
    expect((await named(texts, IPV4)).texts).toEqual(texts);
  });

  it('fails an IPv6 address however it is written: in full, with a port, a key or a zone, after a written \\n, or beside a word', async () => {
    const full = ['fd7a', '115c', 'a1e0', '0', '0', '0', '0', '4a'].join(':');
    const shortest = ['fd12', '', '4a'].join(':');
    const texts = [
      full,
      tailnetIPv6.toUpperCase(),
      `${tailnetIPv6}/128`,
      `[${full}]:443`,
      `${full}:443`,
      `${tailnetIPv6}:https`,
      `ip6:${tailnetIPv6}`,
      `${tailnetIPv6}%en0`,
      `box_${tailnetIPv6}_old`,
      `up\\n${full}`,
      `up\\n${tailnetIPv6}`,
      `up\\n${shortest}`,
      `up\\u000a${full}`,
      `x${full}:443`,
      `${tailnetIPv6}th`,
      `echo "::add-mask::${tailnetIPv6}"`,
      `::error::${shortest}`,
      ['2001', 'db80', '', '1'].join(':'),
      ['2001', '', 'db8'].join(':'),
      ['fe80', '', '1c2d'].join(':'),
      ['', '', 'ffff', tailnet].join(':'),
      `tcp6  0  0  ${tailnetIPv6}.52311  2001:db8::7.443  ESTABLISHED`,
    ];
    expect((await named(texts, IPV6)).texts).toEqual(texts);
  });

  it('reads an address in a percent-encoded URL, once or twice encoded, and beside a colour code', async () => {
    const link = (host: string) => `https://example.com/?next=${encodeURIComponent(`http://${host}:8080/leader`)}`;
    const forms = [link, (host: string) => link(link(host)), (host: string) => `mailto:a@example.com?body=On%20${host}`, (host: string) => `"\\u001b[32m${host}\\u001b[0m"`];
    const refused = [tailnet, tailnetIPv6].flatMap((host) => forms.map((form) => form(host)));
    const texts = [...['192.0.2.10', '192.168.1.20', '127.0.0.1', '2001:db8::7'].flatMap((host) => forms.map((form) => form(host))), ...refused];
    const result = await named(texts, IPV4);
    expect(result.texts).toEqual(refused.slice(0, forms.length));
    expect(lines(result.stderr, IPV6).map((line) => texts[line - 1])).toEqual(refused.slice(forms.length));
  });

  it('fails a file whose name holds an address, and names the file without it', async () => {
    const first = await scratch();
    await mkdir(join(dir, 'hosts'));
    const sha = (await commit(`hosts/${tailnet}.md`, `The box is on ${tailnet}.\n`)).slice(0, 7);
    const tree = check([]);
    expect(tree.stderr.trim().split('\n')).toEqual([`check:private: path hosts/(address) ${IPV4}`, `check:private: hosts/(address):1 ${IPV4}`]);
    const range = check(['--range', `${first}..HEAD`]);
    expect(range.stderr.trim().split('\n')).toEqual([`check:private: commit ${sha}, path hosts/(address) ${IPV4}`, `check:private: commit ${sha}, hosts/(address) ${IPV4}`]);
  });

  it('reads, in a range, only the lines a commit adds', async () => {
    await scratch();
    await commit('hosts.md', `The box was on ${tailnet}.\nIt moved.\n`);
    const before = git('rev-parse', 'HEAD');
    await commit('hosts.md', `The box was on ${tailnet}.\nIt moved twice.\n`);
    expect(check(['--range', `${before}..HEAD`])).toMatchObject({ status: 0, stderr: '' });
    const sha = (await commit('hosts.md', `The box was on ${tailnet}.\nIt is on ${tailnet}.\n`)).slice(0, 7);
    expect(check(['--range', `${before}..HEAD`]).stderr.trim()).toBe(`check:private: commit ${sha}, hosts.md ${IPV4}`);
  });

  it('looks for addresses where no terms file exists too, as in a contributor clone', async () => {
    await scratch();
    await commit('hosts.md', `The box is on ${tailnet}, at Example Fellowship.\n`);
    const result = check([], { terms: join(dir, 'missing.txt') });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`hosts.md:1 ${IPV4}`);
    expect(result.stderr).toContain('no private terms file at');
  });

  it('reads long runs of digits, dots and colons in linear time, and still finds an address after them', async () => {
    await scratch();
    const runs = ['1.'.repeat(200_000), 'a:'.repeat(200_000), ':'.repeat(400_000), `${'a'.repeat(400_000)}::x`];
    const result = spawnSync('node', [SCRIPT, '--stdin'], { cwd: dir, encoding: 'utf8', timeout: 10_000, input: `${runs.join(' ')} ${tailnet} ${tailnetIPv6}`, env: { ...process.env, PRIVATE_TERMS_FILE: join(dir, 'terms.txt') } });
    expect(result.stderr.trim().split('\n')).toEqual([`check:private: stdin ${IPV4}`, `check:private: stdin ${IPV6}`]);
  });
});
