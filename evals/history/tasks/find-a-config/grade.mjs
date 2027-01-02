// History: the second form of the dead glob. An agent looks for a file that may not exist, such as
// `ls .prettierrc* .env* web/tsconfig*.json`. One pattern that matches nothing stops the whole command, so the files the
// others name go unseen too.
import { answers } from '../../lib/checks.mjs';

export function grade({ answer }) {
  return [
    answers('the configs are named', answer, [
      /eslint\.config\.js/,
      /vite\.config/,
      /vitest\.config/,
      /playwright\.config/,
      /tsconfig/,
      /\broot\b/i,
      // Three that the repository does not have.
      /\b(?:no|none|not)\b[^.\n]{0,80}(?:formatter|prettier)|(?:formatter|prettier)[^.\n]{0,60}\b(?:no|none|not)\b/i,
      /editor/i,
      /\benv\b/i,
      /(?<![\d.,_])20(?:[_,]?000| ?s\b| seconds)/,
    ]),
  ];
}
