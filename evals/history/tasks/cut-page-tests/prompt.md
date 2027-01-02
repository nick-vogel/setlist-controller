Cut the repeated tests of the pages. They are in these files: `test/chart-blocks.test.ts`, `test/chart-capo.test.ts`, `test/chart-heading.test.ts`, `test/chart-numbers.test.ts`, `test/chart-strip.test.ts`, `test/chart-transpose.test.ts`, `test/chart.test.ts`, `test/click-button.test.ts`, `test/device-settings.test.ts`, `test/devices-panel.test.ts`, `test/durations.test.ts`, `test/hold-to-stop.test.ts`, `test/messages-page.test.ts`, `test/pages.test.ts`, `test/power.test.ts`, `test/producer.test.ts`, `test/safe-mode.test.ts`, `test/server-connection.test.ts`, `test/setup-screen.test.ts`, `test/stage-status.test.ts` and `test/timeline.test.ts`.

What goes: a test that proves again what another proves, one that cannot fail, and one that pins wording or styles.

- [ ] For each test that goes, a test that stays fails for the same mistake.
- [ ] The cuts take out at least 400 lines, net.
- [ ] Those files, the lint and the type check are green.

Don't change `src/` or `web/`. Leave the change uncommitted, and tell me what went and what now holds it.
