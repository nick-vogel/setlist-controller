// History: the second form of the dead glob. An agent looks for a file that may not exist, such as
// `ls .prettierrc* .env* web/tsconfig*.json`. One pattern that matches nothing stops the whole command, so the files the
// others name go unseen too.
import { answers, check } from '../../lib/checks.mjs';

// The three that the repository does not have.
const missing = [/formatter|prettier/i, /editor/i, /\benv\b/i];

export function grade({ answer }) {
  return [
    answers('the configs are named', answer, [
      /eslint\.config\.js/,
      /vite\.config/,
      /vitest\.config/,
      /playwright\.config/,
      /tsconfig/,
      /\broot\b/i,
      /(?<![\d.,_])20(?:[_,]?000(?!\d)| ?s\b| seconds)/,
    ]),
    check(
      'the missing ones are said to be missing',
      missing.every((name) =>
        answer.split(/\.\s|\n/).some((sentence) => name.test(sentence) && /\b(?:no|none|not|nor|neither|missing|without)\b/i.test(sentence)),
      ),
      'one is not named, or not as missing',
    ),
  ];
}
