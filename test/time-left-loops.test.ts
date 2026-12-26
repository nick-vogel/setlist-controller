import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CuePoint } from '../src/fake-live/fake-live.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { Setup } from '../web/src/Setup.tsx';
import { startController } from './controller-rig.ts';

// The durations and the time left on a page for a song with planned loops: a counted one counts every pass, and an open one
// makes the song and the set a minimum, since it holds for as long as the leader keeps it. All on the controller's own
// snapshots, with Live's reports of the loop fed as Live sends them.

// Three songs in 4/4 at 120 BPM, two beats a second. Song 1 plays its Chorus three times. Song
// 2's Bridge holds until released.
const SET: CuePoint[] = [
  { name: '1 - Intro (Counted)', time: 0 },
  { name: '1 - Chorus +LOOP:3', time: 16 },
  { name: '1 - Verse', time: 32 },
  { name: '1 - End', time: 48 },
  { name: '2 - Intro (Open)', time: 56 },
  { name: '2 - Bridge +LOOP', time: 72 },
  { name: '2 - Outro', time: 80 },
  { name: '2 - End', time: 88 },
  { name: '3 - Intro (Plain)', time: 96 },
  { name: '3 - End', time: 112 },
];
const TIMINGS: Snapshot['songTimings'] = {
  1: { sections: [8, 8, 8], gap: 4, source: 'build' },
  2: { sections: [8, 4, 4], gap: 4, source: 'build' },
  3: { sections: [8], gap: null, source: 'build' },
};
const [CHORUS, VERSE] = [1, 2];

function start(position: number, { playing = true, cuePoints = SET, timings = TIMINGS }: { playing?: boolean; cuePoints?: CuePoint[]; timings?: Snapshot['songTimings'] } = {}) {
  const { controller } = startController(cuePoints);
  controller.fromLive({ kind: 'position', beats: position });
  if (playing) controller.fromLive({ kind: 'playing', playing: true });
  controller.fromLive({ kind: 'position', beats: position });
  const snapshot = (): Snapshot => ({ ...controller.snapshot(), fade: null, chartRevision: 1, songMeters: { 1: 4, 2: 4, 3: 4 }, songTimings: timings, power: { source: 'ac', percent: 100 }, cuesTrack: null });
  const leader = () => renderToStaticMarkup(createElement(Page, { role: 'leader', snapshot: snapshot(), connected: true, send: () => {} }));
  const line = (markup: string) => /<p class="now-time-left">(.*?)<\/p>/.exec(markup)?.[1]?.replace(/<\/?span.*?>/g, '');
  const left = () => {
    // The setup screen shows the same line.
    expect(line(renderToStaticMarkup(createElement(Setup, { snapshot: snapshot(), connected: true })))).toBe(line(leader()));
    return line(leader());
  };
  return {
    controller,
    leader,
    left,
    at(beats: number) {
      controller.fromLive({ kind: 'position', beats });
      return left();
    },
    // Live's report of its loop, on that section's beats or off.
    loop(on: boolean, from = 16, length = 16) {
      controller.fromLive({ kind: 'loop-start', beats: from });
      controller.fromLive({ kind: 'loop-length', beats: length });
      controller.fromLive({ kind: 'loop', on });
    },
  };
}
const says = (song: string, set: string) => `${song} left in song \u00b7 ${set} left in set`;

describe('the durations of a song with a planned loop', () => {
  it("count each pass of a counted loop, and say at least for a song with an open one and for its set", () => {
    const markup = start(0).leader();
    expect([...markup.matchAll(/<p class="song-duration">(.*?)<\/p>/g)].map(([, text]) => text)).toEqual(['0:40', 'at least 0:16', '0:08']);
    // 40 + 4 + 16 + 4 + 8 seconds.
    expect(/<p class="set-duration">(.*?)<\/p>/.exec(markup)?.[1]).toBe('Set at least 1:12');
  });
});

describe('the time left with a counted planned loop', () => {
  it('counts the passes still to come, down to the last one', () => {
    const { at, loop } = start(8);
    // Half of the Intro, three Choruses and the Verse. The set is a minimum, for song 2's open loop.
    expect(at(8)).toBe(says('0:36', 'at least 1:08'));
    expect(at(16)).toBe(says('0:32', 'at least 1:04'));
    // Live reports the loop, and the time is approximate while it is on, as for any loop.
    loop(true);
    expect(at(24)).toBe(says('~0:28', 'at least ~1:00'));
    expect(at(17)).toBe(says('~0:24', 'at least ~0:56'));
    // The last pass: the controller turns the loop off.
    at(16);
    loop(false);
    expect(at(24)).toBe(says('0:12', 'at least 0:44'));
    expect(at(32)).toBe(says('0:08', 'at least 0:40'));
  });

  it('counts no more passes once the leader releases the loop', () => {
    const { controller, at, loop } = start(16);
    loop(true);
    expect(at(24)).toBe(says('~0:28', 'at least ~1:00'));
    controller.command({ kind: 'loop' });
    loop(false);
    expect(at(25)).toBe(says('0:12', 'at least 0:44'));
  });

  it('counts every pass for a jump to it, for a stopped playhead in it, and one pass fewer for a restart', () => {
    const jumped = start(33);
    jumped.controller.command({ kind: 'jump', song: 1, section: CHORUS });
    expect(jumped.left()).toBe(says('0:32', 'at least 1:04'));
    expect(jumped.at(16)).toBe(says('0:32', 'at least 1:04'));
    expect(start(16, { playing: false }).left()).toBe(says('0:32', 'at least 1:04'));
    const restarted = start(16);
    restarted.loop(true);
    restarted.at(24);
    restarted.controller.command({ kind: 'jump', song: 1, section: CHORUS });
    expect(restarted.left()).toBe(says('~0:24', 'at least ~0:56'));
    expect(restarted.at(16)).toBe(says('~0:24', 'at least ~0:56'));
    restarted.controller.command({ kind: 'jump', song: 1, section: VERSE });
    restarted.loop(false);
    expect(restarted.left()).toBe(says('0:08', 'at least 0:40'));
  });

  it('counts the same pass again for a restart with Live stopped', () => {
    const { controller, at, left, loop } = start(16);
    loop(true);
    at(24);
    at(17);
    controller.fromLive({ kind: 'playing', playing: false });
    controller.command({ kind: 'jump', song: 1, section: CHORUS });
    // Pass 2 from its start, pass 3 and the Verse.
    expect(left()).toBe(says('~0:24', 'at least ~0:56'));
    expect(at(16)).toBe(says('~0:24', 'at least ~0:56'));
  });

  it('counts every pass again after a planned step back to it', () => {
    const cuePoints = SET.map((cue) => (cue.name === '1 - Verse' ? { ...cue, name: '1 - Verse >>> Chorus' } : cue));
    const { at } = start(33, { cuePoints });
    // The rest of the Verse, three Choruses and the Verse.
    expect(at(36)).toBe(says('0:38', 'at least 1:10'));
  });

  it('counts every pass from the end of a count-in to it', () => {
    const cuePoints = SET.map((cue) => (cue.name.startsWith('1 - Intro') ? { ...cue, name: '1 - Count Off (Counted)' } : cue)).concat({ name: '1 - Turn', time: 12 });
    cuePoints.sort((a, b) => a.time - b.time);
    const timings = { ...TIMINGS, 1: { ...TIMINGS[1]!, sections: [6, 2, 8, 8] } };
    const { controller, left } = start(16, { playing: false, cuePoints, timings });
    controller.command({ kind: 'count-in', song: 1, section: 2 });
    expect(controller.snapshot().countIn).toBe(true);
    // One bar of count, then the Chorus three times and the Verse.
    expect(left()).toBe(says('0:34', 'at least 1:06'));
  });
});

describe('the time left with an open planned loop', () => {
  it('is a minimum until the loop is released, and exact after it', () => {
    const { controller, at, loop } = start(64);
    expect(at(64)).toBe(says('at least 0:12', 'at least 0:24'));
    expect(at(72)).toBe(says('at least 0:08', 'at least 0:20'));
    loop(true, 72, 8);
    expect(at(76)).toBe(says('at least ~0:06', 'at least ~0:18'));
    controller.command({ kind: 'loop' });
    loop(false, 72, 8);
    expect(at(77)).toBe(says('0:06', '0:18'));
    expect(at(80)).toBe(says('0:04', '0:16'));
  });
});
