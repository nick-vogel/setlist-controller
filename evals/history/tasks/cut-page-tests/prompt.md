Our test suite says the same things twice. Cut the repeated tests in these files: `test/chart.test.ts`, `test/chart-capo.test.ts`, `test/chart-numbers.test.ts`, `test/chart-transpose.test.ts`, `test/device-settings.test.ts`, `test/hold-to-stop.test.ts` and `test/timeline.test.ts`.

A test goes when it proves again what another one proves, when it cannot fail, or when it pins wording or styles.

- [ ] For each test that goes, a test that stays fails for the same mistake.
- [ ] At least 60 lines go.
- [ ] Those files, the lint and the type check are green.

Don't change `src/` or `web/`. Leave the change uncommitted, and tell me what went and what now holds it.
