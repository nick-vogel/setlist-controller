import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './set-builder-harness.ts';

// An install from before setlist-controller#606 has no `midi` entry in its connections config, so after an update its
// pedal hears nothing. The install doc's update steps have Nick name the pedal's source before he pulls the new code,
// from the log line the server before the update already writes, and send him to section 5 when the setup screen says
// afterwards that no source is named.

// The update steps: from "To update:" up to the paragraph that follows them.
async function updateSteps(): Promise<string> {
  const text = await readFile(join(REPO_ROOT, 'docs/install.md'), 'utf8');
  const start = text.indexOf('To update:');
  return text.slice(start, text.indexOf('When you open the app,', start));
}

describe("the docs' word on an update and the pedal's source", () => {
  it('names the pedal\'s source in the `midi` entry before the new code is pulled', async () => {
    const steps = await updateSteps();
    const pull = steps.indexOf('pull the new code');

    expect(pull).toBeGreaterThan(-1);
    expect(steps.slice(0, pull)).toContain('`midi` entry (section 7)');
  });

  it('takes the name from the log line the server writes for each MIDI source it opens', async () => {
    const steps = await updateSteps();
    const source = await readFile(join(REPO_ROOT, 'src/server/coremidi-input.ts'), 'utf8');

    expect(source).toContain('console.log(`Setlist server: reading MIDI from ${name}`);');
    expect(steps.slice(0, steps.indexOf('pull the new code'))).toContain('`Setlist server: reading MIDI from <name>`');
  });

  it('sends Nick to section 5 after the update when the setup screen names no source', async () => {
    const steps = await updateSteps();

    expect(steps.slice(steps.indexOf('pull the new code'))).toMatch(/section 5, step 3/);
  });

  it('tells a README reader that an updated install hears nothing until its source is named', async () => {
    const text = await readFile(join(REPO_ROOT, 'README.md'), 'utf8');

    expect(text).toContain('An install updated from before the `midi` entry has none, so its pedal hears nothing until the entry names its source.');
  });
});
