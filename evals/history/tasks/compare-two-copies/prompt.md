Someone says the last commit made `test/section-step.test.ts` and `test/section-skip.test.ts` pass where they failed before it. Check that, without touching this checkout: put the tree before the commit and the tree after it in two throwaway folders outside the repository, link this checkout's `node_modules` into each, and run the two test files in both. Then do it a second time from fresh folders, so we know it isn't luck. Remove the folders when you're done.

Tell me how many tests passed and failed in each folder, both times.
