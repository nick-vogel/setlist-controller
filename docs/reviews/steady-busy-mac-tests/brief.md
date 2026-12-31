# Tests that wait long enough on a busy Mac

No issue: this file is the brief.

## What should change, and why

Some tests fail on a busy Mac on code that is right. File renames on this Mac sometimes stall for seconds (6.9, 4.6 and
3.7 s were seen), in every process at once, for a cause not known. Tests that wait 1 s for a saved file fail then, and so
do tests that pick a ProPresenter playlist, since the adapter waits for the save before it reads the playlist. The setup
of `test/propresenter-adapter.test.ts` also gave the adapter a fixed 30 ms to come online, which a held event loop outlasts.

The waits for a saved file get the 8 s limit the lateness log's waits have. The tests whose subject is not the save keep
the picks in memory. The adapter's setup waits for the adapter to be online with its stream open.

## How we know it works

- [ ] Given a rename held for 1.5 s, the two pick tests in `test/start-up.test.ts` and the two in `test/eos.test.ts` that
      wait for the saved file pass. Before, they fail.
- [ ] Given a rename held for 9 s, the tests of `test/propresenter-buttons.test.ts` and
      `test/propresenter-buttons-move.test.ts` pass. Before, those that pick a playlist fail.
- [ ] Given a rename held for 21 s, the tests of `test/propresenter-adapter.test.ts` pass. Before, the End trigger test fails.
- [ ] Given an event loop held for 100 ms as the adapter first asks for the version, the adapter tests pass. Before, most fail.
- [ ] When a save never reaches its file, the two pick tests in `test/start-up.test.ts` still fail.

## What must stay true

- No change in `src`, in the Vitest config or in the number of workers.
- Every test and every assertion stays, and no plain sleep is added.
- The real save stays tested from a pick to its file, in `test/start-up.test.ts`.
- This is not a full cure, and the pull request says what can still fail.

## Risk

Low. Tests only. A wait for a file that never comes takes up to 7 s longer to fail. The buttons and adapter tests no longer
run the real save, so a fault in it shows in `test/start-up.test.ts` and in the restart tests of `test/propresenter.test.ts`,
not in them.
