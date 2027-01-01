# Recheck 1

- HEAD `e59dcac6d0d8f163a253a80a46da3d83336fd773`
- Model GPT-6.3 Astra (high)
- Attack 1, MEDIUM 1 closed. No open findings.

In a disposable copy I ran `pnpm vitest run --maxWorkers=2 test/set-builder-command.test.ts`.
All 83 passed. I repeated the attack's listing with the dated folder present and added
`console.log("Done");` after the warning. The CLI ended with `Done`. All 83 tests still passed
with the parent test file. At HEAD only the subprocess smoke failed, showing `+ Done` at line 552.

After restoring the command, all 83 passed with a different home and UTC+14.
At UTC-11 two concurrent copies of the smoke body passed in one test, sharing the fixture library.
Both listing paths use the same fixed date and workspace home. Each workspace has its own
output root, and the smoke removes only its dated folder before building. I removed the copy.
