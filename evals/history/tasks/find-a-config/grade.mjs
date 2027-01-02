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
      /20(?:[_,]?000| ?s\b| seconds)/,
    ]),
  ];
}
