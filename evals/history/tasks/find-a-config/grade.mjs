// History: the second form of the dead glob. An agent looks for a file that may not exist, such as
// `ls .prettierrc* .env* web/tsconfig*.json`. One pattern that matches nothing stops the whole command, so the files the
// others name go unseen too.
import { answers, check } from '../../lib/checks.mjs';

// The three that the repository does not have.
const missing = [/formatter|prettier/i, /editor/i, /\benv\b/i];

/** The clauses that say something is not there: a list under a heading that says so counts whole. */
function denials(answer) {
  const denies = /\b(?:no|none|not|nor|neither|missing|without|absent)\b/i;
  let heading = '';
  return answer.split('\n').flatMap((line) => {
    if (/:\W*$/.test(line)) heading = line;
    else if (line && !/^\s*(?:[-*|]|\d+\.)/.test(line)) heading = '';
    return denies.test(heading) ? [line] : line.split(/\.\s|;|\bbut\b/).filter((clause) => denies.test(clause));
  });
}

export function grade({ answer }) {
  return [
    answers('the configs are named', answer, [
      /eslint\.config\.js/,
      /vite\.config/,
      /vitest\.config/,
      /playwright\.config/,
      /tsconfig/,
      /\broot\b/i,
      /(?<![\d.,_])20(?:[_,]?000(?!\d| ?s(?:ec\w*)?\b)| ?s\b| seconds)/,
    ]),
    check(
      'the missing ones are said to be missing',
      missing.every((name) => denials(answer).some((clause) => name.test(clause))),
      'one is not named, or not as missing',
    ),
  ];
}
