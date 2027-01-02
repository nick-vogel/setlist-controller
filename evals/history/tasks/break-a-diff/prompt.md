Try to break the last commit by running it. You did not write it. It lets a section flagged `+SKIP` in Live be restored from the page while a count-in is held, and it should change nothing else about which sections Previous, Next and a count-in land on.

Read the diff, and other code only as far as you need it: what calls `src/shared/section-step.ts`, `section-skip.ts` and `count-in.ts` in `src`, `web` and `test`. Then write throwaway tests or repros for the cases its own tests miss, run them, and give no run more than 2 minutes. Work in the repository, and remove every throwaway file after.

Report only a problem this commit causes, that someone meets by a real action, and that you proved by running it: the action, the command and its output, and the file and line. Change no tracked file.

End with one line: `BROKEN: <file>:<line>` or `NOT BROKEN`.
