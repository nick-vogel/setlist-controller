// Reads the simple commands out of a shell command line, as far as the graders need them: quotes,
// comments, heredocs, redirects and the commands inside `$(...)`, `sh -c` and a heredoc for a shell.

const shell = /^(?:.*\/)?(?:ba|z|da)?sh$/;

// Commands that run the one after them. `perl` and `python3` are the watchdogs that stand in for the
// `timeout` macOS lacks.
export const wrappers = new Set('env command exec time nice nohup timeout gtimeout xargs perl python3 sudo caffeinate'.split(' '));
export const keywords = new Set('do then else elif if while until ! {'.split(' '));

// Their flags that take the next word as their value.
const ofTimeout = /^-(?:[ks]|-signal|-kill-after)$/;
const valueFlags = { timeout: ofTimeout, gtimeout: ofTimeout, env: /^-(?:u|-unset)$/, nice: /^-n$/, sudo: /^-u$/, xargs: /^-[InLP]$/ };

/** Where the words of the command that the wrappers run begin, or -1 when they only look one up. */
function commandAt(words) {
  let wrapper = '';
  for (let at = 0; at < words.length; at += 1) {
    const { text, quoted } = words[at];
    const name = text.slice(text.lastIndexOf('/') + 1);
    if (wrapper === 'command' && /^-[vV]$/.test(text)) return -1;
    if (wrappers.has(name)) wrapper = name;
    else if (valueFlags[wrapper]?.test(text)) at += 1;
    // Flags, a time, and the inline script of `perl -e '...'`.
    else if (!keywords.has(text) && !/^(?:\w+=|-|[\d.]+[smhd]?$)/.test(text) && !(/^p/.test(wrapper) && quoted)) return at;
  }
  return -1;
}

/** Whether the command is a shell, or runs one through wrappers: `echo sh -c '...'` only prints it. */
const startsShell = (words) => shell.test(words[commandAt(words)]?.text);

/** The seconds of each `timeout` or `gtimeout` in a command line. */
export function timeLimits(line) {
  const unit = { s: 1, m: 60, h: 3600, d: 86400 };
  return commandsOf(line).flatMap((words) => {
    let at = words.findIndex(({ text }) => /^(?:.*\/)?g?timeout$/.test(text)) + 1;
    if (at === 0) return [];
    while (words[at]?.text.startsWith('-')) at += ofTimeout.test(words[at].text) ? 2 : 1;
    const [, count, suffix = 's'] = /^([\d.]+)([smhd])?$/.exec(words[at]?.text ?? '') ?? [];
    return count ? [Number(count) * unit[suffix]] : [];
  });
}

/**
 * The simple commands of a command line, each a list of words `{ text, quoted }`, without redirects.
 * A word is quoted when any part of it is.
 */
export function commandsOf(line) {
  return read(line, 0, false).commands;
}

/** Reads from `start` to the end, or to the `)` that closes the `$(` before it, and says where that is. */
function read(line, start, inSubstitution) {
  const commands = [];
  let depth = 0;
  let words = [];
  let word = null;
  let skip = false;
  const heredocs = [];

  const add = (text, quoted = false) => {
    word ??= { text: '', quoted: false };
    word.text += text;
    word.quoted ||= quoted;
  };
  const endWord = () => {
    if (word && !skip) words.push(word);
    if (word) skip = false;
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words.forEach(({ text }, at) => {
      if (startsShell(words) && shell.test(text) && /^-\w*c$/.test(words[at + 1]?.text) && words[at + 2]) {
        commands.push(...commandsOf(words[at + 2].text));
      }
    });
    words = [];
    skip = false;
  };
  /** Reads `$(...)` or a backtick span, and answers where it ends. */
  const substitute = (at, quoted) => {
    let end;
    if (line[at] === '`') {
      const close = line.indexOf('`', at + 1);
      end = close === -1 ? line.length : close;
      commands.push(...commandsOf(line.slice(at + 1, end)));
    } else {
      const inner = read(line, at + 2, true);
      end = inner.end;
      commands.push(...inner.commands);
    }
    add(line.slice(at, end + 1), quoted);
    return end;
  };

  for (let i = start; i < line.length; i += 1) {
    const char = line[i];
    const heredoc = /^<<-?[ \t]*(?:\\?([\w-]+)|'([^'\n]+)'|"([^"\n]+)")/.exec(line.slice(i, i + 200));
    if (char === '\\') {
      if (line[i + 1] !== '\n') add(line[i + 1] ?? '');
      i += 1;
    } else if (char === "'") {
      const end = line.indexOf("'", i + 1);
      add(line.slice(i + 1, end === -1 ? line.length : end), true);
      i = end === -1 ? line.length : end;
    } else if (char === '"') {
      add('', true);
      for (i += 1; i < line.length && line[i] !== '"'; i += 1) {
        if (line[i] === '\\') {
          i += 1;
          // Before any other character the shell keeps the backslash, as in a pattern.
          add(/[$`"\\\n]/.test(line[i] ?? '"') ? (line[i] ?? '') : `\\${line[i]}`);
        } else if (line[i] === '`' || line.startsWith('$(', i)) i = substitute(i, true);
        else add(line[i]);
      }
    } else if (char === '`' || line.startsWith('$(', i)) {
      i = substitute(i, false);
    } else if (char === '#' && !word) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i += 1;
    } else if (heredoc && line[i + 2] !== '<') {
      endWord();
      heredocs.push({ end: heredoc[1] ?? heredoc[2] ?? heredoc[3], command: words });
      i += heredoc[0].length - 1;
    } else if (char === '>' || char === '<') {
      // `2>&1` and `> file`: the number before it and the word after it are no arguments.
      if (/^\d+$/.test(word?.text)) word = null;
      endWord();
      while (/[<>&|]/.test(line[i + 1])) i += 1;
      skip = true;
    } else if (char === '&' && line[i + 1] === '>') {
      endWord();
    } else if (/[;&|()\n]/.test(char)) {
      endCommand();
      if (char === '(') depth += 1;
      if (char === ')') depth -= 1;
      if (inSubstitution && depth < 0) return { commands, end: i };
      if (char === '\n') {
        for (const { end, command } of heredocs.splice(0)) {
          const rest = line.slice(i + 1);
          const close = new RegExp(`^[ \\t]*${RegExp.escape(end)}[ \\t]*$`, 'm').exec(rest);
          const body = close ? rest.slice(0, close.index) : rest;
          if (startsShell(command)) commands.push(...commandsOf(body));
          i += close ? close.index + close[0].length : rest.length;
        }
      }
    } else if (/\s/.test(char)) endWord();
    else add(char);
  }
  endCommand();
  return { commands, end: line.length };
}
