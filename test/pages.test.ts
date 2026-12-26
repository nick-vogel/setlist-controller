import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Command, PageCommand } from '../src/shared/command.ts';
import { MESSAGE_PRESETS } from '../src/shared/messages.ts';
import { controls, leaderPagePath, leaderSocketPath, pageRole, producerPagePath, producerSocketPath, type Role } from '../src/shared/routes.ts';
import { activeSong } from '../src/shared/safe-mode.ts';
import type { ConnectionsStatus, FlagsStatus, PedalStatus } from '../src/shared/setup.ts';
import type { Connection, ProducerSnapshot, SetList, Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { chartBlocks } from '../web/src/chart-blocks.ts';
import { PARTS, type Part } from '../web/src/device-settings.ts';
import { ConnectionsPanel, PickQuestion } from '../web/src/ConnectionsPanel.tsx';
import { ConnectionsSetup } from '../web/src/ConnectionsSetup.tsx';
import { AUTO_LOCK_TIP } from '../web/src/AutoLockTip.tsx';
import { CountInButton } from '../web/src/CountInButton.tsx';
import { FadeOutButton } from '../web/src/FadeOutButton.tsx';
import { FlagsSetup } from '../web/src/FlagsSetup.tsx';
import { NowPlaying } from '../web/src/NowPlaying.tsx';
import { PedalSetup } from '../web/src/PedalSetup.tsx';
import { onChoice, openQuestion } from '../web/src/pick-question.ts';
import { PlayButton } from '../web/src/PlayButton.tsx';
import { PlayFromStartButton } from '../web/src/PlayFromStartButton.tsx';
import { RefreshButton } from '../web/src/RefreshButton.tsx';
import { SectionControls } from '../web/src/SectionControls.tsx';
import { marksOf, sectionState } from '../web/src/section-state.ts';
import { Setup } from '../web/src/Setup.tsx';
import { SongHeading } from '../web/src/SongHeading.tsx';
import { SongStepButton } from '../web/src/SongStepButton.tsx';
import { contrast, readStylesheet, type Element } from './css.ts';

// The pages, rendered without a browser.

const SET: SetList = {
  songs: [
    {
      number: 1,
      title: null,
      sections: [
        { name: 'Verse', time: 0, end: 16, cue: 0 },
        { name: 'A chorus with a name long enough to wrap on a phone', time: 16, end: 32, cue: 1 },
      ],
      end: 32,
      endCue: 2,
    },
  ],
  warnings: [],
};
const PLAYING: Snapshot['now'] = { song: 1, section: 0, next: 1, bar: 2, bars: 4, fraction: 0.25 };
const WAITING: Snapshot['jump'] = { song: 1, section: 1 };
// The jump Next makes from a song's last section, to the song's End, while it waits.
const END_JUMP: Snapshot['jump'] = { song: 1, section: 'end' };
// The playhead on the song's last section, from which Next goes to End.
const LAST: Snapshot['now'] = { song: 1, section: 1, next: 'end', bar: 2, bars: 4, fraction: 0.25 };
const LOOPING: Snapshot['loop'] = { start: 0, length: 16, section: { song: 1, section: 0 } };
// A brace set by hand at the laptop, on no section.
const HAND_LOOP: Snapshot['loop'] = { start: 4, length: 8, section: null };
// A song with no End locator, and the playhead on its last section.
const NO_END_SET: SetList = {
  songs: [
    {
      number: 1,
      title: null,
      sections: [
        { name: 'Verse', time: 0, end: 16, cue: 0 },
        { name: 'Chorus', time: 16, end: null, cue: 1 },
      ],
      end: null,
      endCue: null,
    },
  ],
  warnings: [],
};
const NO_END_LAST: Snapshot['now'] = { song: 1, section: 1, next: 'end', bar: 2, bars: null, fraction: null };
// Song 1 opens on a Count Off and ends on a Pad before its End. Song 2 has no Count Off.
const COUNT_IN_SET: SetList = {
  songs: [
    {
      number: 1,
      title: 'Build My Life',
      sections: [
        { name: 'Count Off', time: 0, end: 8, cue: 0 },
        { name: 'Intro', time: 8, end: 24, cue: 1 },
        { name: 'Verse', time: 24, end: 40, cue: 2 },
        { name: 'Bridge', time: 40, end: 48, cue: 3 },
        { name: 'Pad', time: 48, end: 56, cue: 4 },
      ],
      end: 56,
      endCue: 5,
    },
    {
      number: 2,
      title: 'Goodness of God',
      sections: [
        { name: 'Intro', time: 64, end: 72, cue: 6 },
        { name: 'Verse', time: 72, end: 80, cue: 7 },
      ],
      end: 80,
      endCue: 8,
    },
  ],
  warnings: [],
};
const onSection = (song: number, section: number): Snapshot['now'] => ({ song, section, next: section + 1, bar: 1, bars: 2, fraction: 0 });
// A song that opens on a Count Off and runs from its last section straight to its End, with no Pad.
const COUNT_OFF_TO_END_SET: SetList = {
  songs: [
    {
      number: 1,
      title: 'Way Maker',
      sections: [
        { name: 'Count Off', time: 0, end: 8, cue: 0 },
        { name: 'Intro', time: 8, end: 24, cue: 1 },
        { name: 'Chorus', time: 24, end: 40, cue: 2 },
      ],
      end: 40,
      endCue: 3,
    },
  ],
  warnings: [],
};
// The same song with no End locator.
const COUNT_OFF_NO_END_SET: SetList = {
  songs: [
    {
      ...COUNT_OFF_TO_END_SET.songs[0]!,
      sections: COUNT_OFF_TO_END_SET.songs[0]!.sections.map((section) => (section.name === 'Chorus' ? { ...section, end: null } : section)),
      end: null,
      endCue: null,
    },
  ],
  warnings: [],
};

const nowPlaying = (
  now: Snapshot['now'],
  jump: Snapshot['jump'],
  live: Snapshot['live'] = 'connected',
  loop: Snapshot['loop'] = null,
  countIn = false,
) => renderToStaticMarkup(createElement(NowPlaying, { live, set: SET, now, jump, countIn, countInNext: undefined, loop, timings: {}, position: null, playing: false, jumpsMade: undefined, jumpMakes: undefined, countInBeats: undefined, passesLeft: undefined }));
// The text a page shows, without its markup.
const text = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
// A pre-service check's problem lines, and the names under its Cannot match:, as the markup holds them.
const problemLines = (markup: string) => [...markup.matchAll(/<li class="check-problem">([^<]*)<\/li>/g)].map(([, line]) => line);
const unmatchedNames = (markup: string) => [...markup.matchAll(/<li class="check-unmatched-name">([^<]*)<\/li>/g)].map(([, name]) => name);
// The classes on each element, in document order.
const classes = (markup: string) => [...markup.matchAll(/class="([^"]*)"/g)].map(([, names = '']) => names.split(' '));
// The elements and their attributes, without the text in them.
const shape = (markup: string) => markup.replace(/>[^<]*</g, '><');

describe('the now-playing block', () => {
  // The leader's tap targets sit under it, so a line that comes and goes would move them under the
  // leader's finger.
  it('keeps the same elements whether or not a jump waits', () => {
    expect(shape(nowPlaying(PLAYING, WAITING))).toBe(shape(nowPlaying(PLAYING, null)));
    expect(shape(nowPlaying(null, WAITING))).toBe(shape(nowPlaying(null, null)));
  });

  it('says "Count in to" the waiting jump while it is a count-in, and "Jumping to" it otherwise, in the same place', () => {
    const chorus = SET.songs[0]!.sections[1]!.name;
    expect(text(nowPlaying(PLAYING, WAITING, 'connected', null, true))).toContain(`Count in to ${chorus}.`);
    expect(text(nowPlaying(PLAYING, WAITING, 'connected', null, true))).not.toContain('Jumping to');
    expect(text(nowPlaying(PLAYING, WAITING))).toContain(`Jumping to ${chorus}.`);
    expect(text(nowPlaying(PLAYING, WAITING))).not.toContain('Count in to');
    expect(shape(nowPlaying(PLAYING, WAITING, 'connected', null, true))).toBe(shape(nowPlaying(PLAYING, null)));
  });

  it('says "Jumping to End." while the jump to End waits, in the same place as any other jump', () => {
    expect(text(nowPlaying(LAST, END_JUMP))).toContain('Jumping to End.');
    expect(text(nowPlaying(null, END_JUMP))).toContain('Jumping to End.');
    expect(shape(nowPlaying(LAST, END_JUMP))).toBe(shape(nowPlaying(LAST, null)));
    expect(shape(nowPlaying(null, END_JUMP))).toBe(shape(nowPlaying(null, null)));
  });

  it('shows no Next on the last section of a song with no End, and keeps the line in its place', () => {
    const markup = renderToStaticMarkup(createElement(NowPlaying, { live: 'connected', set: NO_END_SET, now: NO_END_LAST, jump: null, countIn: false, countInNext: undefined, loop: null, timings: {}, position: null, playing: false, jumpsMade: undefined, jumpMakes: undefined, countInBeats: undefined, passesLeft: undefined }));
    expect(text(markup)).not.toContain('Next');
    expect(text(nowPlaying(PLAYING, null))).toContain('Next');
    expect(markup).toContain('class="now-next"');
  });

  // During a count-in the Count Off plays, but the band comes in on the target, so the Next line names
  // the section after the target, in the target's song, which the server sends.
  it("names the section after a count-in's target on the Next line, and the one after the playhead for a tap", () => {
    const markup = (set: SetList, section: number, next?: number | 'end') =>
      renderToStaticMarkup(createElement(NowPlaying, { live: 'connected', set, now: onSection(1, 0), jump: { song: 1, section }, countIn: next !== undefined, countInNext: next, loop: null, timings: {}, position: null, playing: false, jumpsMade: undefined, jumpMakes: undefined, countInBeats: undefined, passesLeft: undefined }));
    const nextLine = (set: SetList, section: number, next?: number | 'end') => text(/<p class="now-next">(.*?)<\/p>/.exec(markup(set, section, next))?.[1] ?? 'missing');
    expect(nextLine(COUNT_IN_SET, 1, 2)).toBe('Next Verse');
    expect(nextLine(COUNT_IN_SET, 2, 3)).toBe('Next Bridge');
    expect(nextLine(COUNT_IN_SET, 3, 4)).toBe('Next Pad');
    expect(nextLine(COUNT_OFF_TO_END_SET, 2, 'end')).toBe('Next End');
    expect(nextLine(COUNT_OFF_NO_END_SET, 2, 'end')).toBe('');
    expect(markup(COUNT_OFF_NO_END_SET, 2, 'end')).toContain('class="now-next"');
    for (const section of [1, 2, 3]) {
      expect(nextLine(COUNT_IN_SET, section), `tap to ${section}`).toBe('Next Intro');
      expect(shape(markup(COUNT_IN_SET, section, section + 1))).toBe(shape(markup(COUNT_IN_SET, section)));
    }
    expect(nextLine(COUNT_OFF_NO_END_SET, 2)).toBe('Next Intro');
  });
});

describe('the loop line', () => {
  // Like the jump line, it sits above the leader's controls, so it never comes and goes.
  it('keeps the same elements whether or not a loop is on', () => {
    for (const loop of [LOOPING, HAND_LOOP]) {
      expect(shape(nowPlaying(PLAYING, null, 'connected', loop))).toBe(shape(nowPlaying(PLAYING, null)));
      expect(shape(nowPlaying(null, null, 'connected', loop))).toBe(shape(nowPlaying(null, null)));
    }
  });

  it('names the looped section, or says a loop is on when the brace matches no section', () => {
    expect(text(nowPlaying(PLAYING, null, 'connected', LOOPING))).toContain('Looping Verse.');
    expect(text(nowPlaying(null, null, 'connected', LOOPING))).toContain('Looping Verse.');
    expect(text(nowPlaying(PLAYING, null, 'connected', HAND_LOOP))).toContain('Loop on.');
    expect(text(nowPlaying(PLAYING, null))).not.toMatch(/Loop/);
  });

  it("counts a planned loop's passes still to come after the one playing, and says nothing more for an open loop", () => {
    expect(text(nowPlaying(PLAYING, null, 'connected', { ...LOOPING, left: 2 }))).toContain('Looping Verse, 2 more passes.');
    expect(text(nowPlaying(PLAYING, null, 'connected', { ...LOOPING, left: 1 }))).toContain('Looping Verse, 1 more pass.');
    expect(text(nowPlaying(PLAYING, null, 'connected', LOOPING))).toContain('Looping Verse.');
    expect(shape(nowPlaying(PLAYING, null, 'connected', { ...LOOPING, left: 2 }))).toBe(shape(nowPlaying(PLAYING, null)));
  });
});

describe('the section controls', () => {
  const controls = (now: Snapshot['now'], loop: Snapshot['loop'], set: SetList = SET, jump: Snapshot['jump'] = null, countInNext?: number | 'end') =>
    renderToStaticMarkup(createElement(SectionControls, { set, now, jump, countIn: countInNext !== undefined, countInNext, loop, available: true, send: () => {} }));
  // Each button's label and whether it is pressed and disabled, in order.
  const buttons = (markup: string) =>
    [...markup.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attributes = '', label]) => ({
      label,
      pressed: /aria-pressed="true"/.test(attributes),
      disabled: /disabled=""/.test(attributes),
    }));

  it('offers Previous, Loop and Next, with Loop pressed while a loop is on', () => {
    expect(buttons(controls(PLAYING, null))).toEqual([
      { label: 'Previous', pressed: false, disabled: false },
      { label: 'Loop', pressed: false, disabled: false },
      { label: 'Next', pressed: false, disabled: false },
    ]);
    expect(buttons(controls(PLAYING, LOOPING)).map((button) => button.pressed)).toEqual([false, true, false]);
    expect(buttons(controls(PLAYING, HAND_LOOP)).map((button) => button.pressed)).toEqual([false, true, false]);
  });

  it('disables them with no section playing, but lets the leader release a loop that is on', () => {
    expect(buttons(controls(null, null)).map((button) => button.disabled)).toEqual([true, true, true]);
    expect(buttons(controls(null, HAND_LOOP)).map((button) => button.disabled)).toEqual([true, false, true]);
  });

  it('disables Next and Loop on the last section of a song with no End, where the server ignores both', () => {
    expect(buttons(controls(NO_END_LAST, null, NO_END_SET)).map((button) => button.disabled)).toEqual([false, true, true]);
    expect(buttons(controls(NO_END_LAST, HAND_LOOP, NO_END_SET)).map((button) => button.disabled)).toEqual([false, false, true]);
    expect(buttons(controls({ ...NO_END_LAST, section: 0, next: 1 }, null, NO_END_SET)).map((button) => button.disabled)).toEqual([false, false, false]);
  });

  it('enables Loop by the section a waiting jump goes to, which the server braces in place of the one playing', () => {
    const loopDisabled = (now: Snapshot['now'], jump: Snapshot['jump']) => buttons(controls(now, null, NO_END_SET, jump))[1]?.disabled;
    expect(loopDisabled(NO_END_LAST, { song: 1, section: 0 })).toBe(false);
    expect(loopDisabled({ ...NO_END_LAST, section: 0, next: 1 }, { song: 1, section: 1 })).toBe(true);
  });

  it('disables Loop while the jump to End waits, which the server refuses', () => {
    expect(buttons(controls(LAST, null, SET, END_JUMP))[1]?.disabled).toBe(true);
    expect(buttons(controls(LAST, null, SET, null))[1]?.disabled).toBe(false);
  });

  // During a count-in the server moves its target with Next and Previous, and ignores either where the
  // target cannot move: Previous on the section right after the Count Off, Next on the last section
  // before a Pad or End.
  it('enables Previous and Next during a count-in from its target, as the server judges them', () => {
    const disabled = (set: SetList, section: number, next: number | 'end') => buttons(controls(onSection(1, 0), null, set, { song: 1, section }, next)).map((button) => button.disabled);
    expect(disabled(COUNT_IN_SET, 1, 2), 'Intro').toEqual([true, false, false]);
    expect(disabled(COUNT_IN_SET, 2, 3), 'Verse').toEqual([false, false, false]);
    expect(disabled(COUNT_IN_SET, 3, 4), 'Bridge, before the Pad').toEqual([false, false, true]);
    expect(disabled(COUNT_OFF_TO_END_SET, 2, 'end'), 'Chorus, before End').toEqual([false, false, true]);
  });

  it('enables Previous and Next from the section playing for a tap, as it does outside a count-in', () => {
    for (const [set, section] of [
      [COUNT_IN_SET, 1],
      [COUNT_IN_SET, 2],
      [COUNT_IN_SET, 3],
      [COUNT_OFF_TO_END_SET, 2],
    ] as const) {
      expect(buttons(controls(onSection(1, 0), null, set, { song: 1, section })).map((button) => button.disabled), `section ${section}`).toEqual([false, false, false]);
    }
  });

  it('follows a count-in\'s target on the leader and producer pages', () => {
    const snapshot = (section: number): ProducerSnapshot => ({
      ...SNAPSHOT,
      set: COUNT_IN_SET,
      endToggles: { 1: 'stop', 2: 'stop' },
      playing: true,
      now: onSection(1, 0),
      jump: { song: 1, section },
      countIn: true,
      countInNext: section + 1,
      connections: [],
      connectionProblems: [],
      devices: [],
      activeMessages: [],
    });
    const onPage = (role: Role, section: number) => {
      const markup = renderToStaticMarkup(createElement(Page, { role, snapshot: snapshot(section), connected: true, send: () => {} }));
      return buttons(/<section class="section-controls"[^>]*>(.*?)<\/section>/.exec(markup)?.[1] ?? '').map((button) => [button.label, button.disabled]);
    };
    for (const role of ['leader', 'producer'] as const) {
      expect(onPage(role, 1), role).toEqual([
        ['Previous', true],
        ['Loop', false],
        ['Next', false],
      ]);
      expect(onPage(role, 3), role).toEqual([
        ['Previous', false],
        ['Loop', false],
        ['Next', true],
      ]);
    }
  });

  // The jump targets on a page, each by its label and whether it is disabled, in order.
  const jumpTargets = (role: Role, set: SetList, now: Snapshot['now'], jump: Snapshot['jump'], countIn: boolean) => {
    const snapshot: ProducerSnapshot = {
      ...SNAPSHOT,
      set,
      endToggles: { 1: 'stop', 2: 'stop' },
      playing: true,
      now,
      jump,
      countIn,
      connections: [],
      connectionProblems: [],
      devices: [],
      activeMessages: [],
    };
    const markup = renderToStaticMarkup(createElement(Page, { role, snapshot, connected: true, send: () => {} }));
    return buttons(/<section class="jump-targets"[^>]*>(.*?)<\/section>/.exec(markup)?.[1] ?? '').map((button) => [button.label, button.disabled]);
  };

  // During a count-in the server takes a tap in its song only onto a section the count can land on,
  // and ignores a tap on the Count Off, anything before it, or a Pad (playback-controller.ts, the
  // jump command's count-in branch). The leader's and producer's tap targets are enabled the same
  // way.
  it("disables the tap targets of a count-in's song that the server ignores, on the leader and producer pages", () => {
    for (const role of ['leader', 'producer'] as const) {
      expect(jumpTargets(role, COUNT_IN_SET, onSection(1, 0), { song: 1, section: 3 }, true), role).toEqual([
        ['Count Off', true],
        ['Intro', false],
        ['Verse', false],
        ['Bridge', false],
        ['Pad', true],
      ]);
    }
  });

  it('enables every tap target outside a count-in', () => {
    for (const role of ['leader', 'producer'] as const) {
      expect(jumpTargets(role, COUNT_IN_SET, onSection(1, 0), { song: 1, section: 3 }, false), role).toEqual([
        ['Count Off', false],
        ['Intro', false],
        ['Verse', false],
        ['Bridge', false],
        ['Pad', false],
      ]);
    }
  });

  // The server takes a tap in a song other than the count-in's as an ordinary jump.
  it("enables every tap target of a song other than the count-in's", () => {
    const set: SetList = {
      ...COUNT_IN_SET,
      songs: [
        COUNT_IN_SET.songs[0]!,
        {
          number: 2,
          title: 'Goodness of God',
          sections: [
            { name: 'Count Off', time: 64, end: 72, cue: 6 },
            { name: 'Intro', time: 72, end: 80, cue: 7 },
            { name: 'Verse', time: 80, end: 88, cue: 8 },
          ],
          end: 88,
          endCue: 9,
        },
      ],
    };
    for (const role of ['leader', 'producer'] as const) {
      expect(jumpTargets(role, set, onSection(1, 0), { song: 2, section: 2 }, true), role).toEqual([
        ['Count Off', false],
        ['Intro', false],
        ['Verse', false],
        ['Bridge', false],
        ['Pad', false],
      ]);
    }
  });
});

describe('the looped section', () => {
  const VERSE = { song: 1, section: 0 };
  const CHORUS = { song: 1, section: 1 };

  it('is marked as looping in the setlist and the tap targets, and no other section is', () => {
    expect(sectionState(VERSE, PLAYING, null, LOOPING).classes.split(' ')).toContain('looping');
    expect(sectionState(CHORUS, PLAYING, null, LOOPING).classes.split(' ')).not.toContain('looping');
    expect(sectionState(VERSE, PLAYING, null, HAND_LOOP).classes.split(' ')).not.toContain('looping');
    expect(sectionState(VERSE, PLAYING, null, null).classes.split(' ')).not.toContain('looping');
  });
});

describe('the Live not connected state', () => {
  const lost = nowPlaying(null, null, 'not-connected');
  const stopped = nowPlaying(null, null);

  it('says Live is not connected where the song would be, and not that the set is between songs', () => {
    expect(text(lost)).toContain('Live not connected');
    expect(text(lost)).not.toContain('Between songs.');
    expect(text(stopped)).not.toContain('Live not connected');
  });
});

const NO_PEDAL: PedalStatus = {
  configPath: null,
  config: 'missing',
  problems: ['No pedal config file was given. The pedal does nothing.'],
  mappings: [],
  input: { kind: 'none' },
  source: null,
  sourceMissing: false,
  sourceProblems: [],
  monitor: [],
};
const SNAPSHOT: Snapshot = {
  live: 'connected',
  set: SET,
  playing: false,
  position: 0,
  now: PLAYING,
  jump: null,
  countIn: false,
  starting: false,
  endToggles: { 1: 'stop' },
  fade: null,
  loop: null,
  safeMode: true,
  metronome: true,
  chartRevision: 1,
  songMeters: { 1: 4 },
  songTimings: {},
  power: { source: 'ac', percent: 100 },
  cuesTrack: 'found',
};
const setup = (snapshot: Snapshot | null) => text(renderToStaticMarkup(createElement(Setup, { snapshot, connected: true })));
// The text of the setup screen's status line alone, apart from the now-playing panel under it.
const liveStatus = (snapshot: Snapshot) =>
  /<p class="live-status[^"]*">([^<]*)<\/p>/.exec(renderToStaticMarkup(createElement(Setup, { snapshot, connected: true })))?.[1];

describe('the setup screen', () => {
  it("lists every warning about the set's locators", () => {
    const set: SetList = {
      ...SET,
      warnings: [
        { kind: 'unparseable-locator', locator: 'Bridge', message: 'The locator "Bridge" does not read as "<song number> - <section name>".' },
        { kind: 'song-number-gap', song: 2, message: 'There is no song 2.' },
      ],
    };
    const markup = renderToStaticMarkup(createElement(Setup, { snapshot: { ...SNAPSHOT, set }, connected: true }));

    const list = /<ul class="warnings">(.*?)<\/ul>/.exec(markup)?.[1] ?? '';
    expect([...list.matchAll(/<li>([^<]*)<\/li>/g)].map(([, item]) => item)).toEqual([
      'The locator &quot;Bridge&quot; does not read as &quot;&lt;song number&gt; - &lt;section name&gt;&quot;.',
      'There is no song 2.',
    ]);
  });

  it('says so when the set has no warnings', () => {
    expect(setup(SNAPSHOT)).toContain('No warnings.');
  });

  const NO_CUES = 'The set in Live has no CUES track, so no spoken cue plays. Build the set again from a template with a CUES track.';

  it('warns, as one more line, when the set in Live has no CUES track', () => {
    const set: SetList = { ...SET, warnings: [{ kind: 'missing-end', song: 1, message: 'Song 1 has no End locator.' }] };
    const items = (snapshot: Snapshot) => {
      const list = /<ul class="warnings">(.*?)<\/ul>/.exec(renderToStaticMarkup(createElement(Setup, { snapshot, connected: true })))?.[1] ?? '';
      return [...list.matchAll(/<li>([^<]*)<\/li>/g)].map(([, item]) => item);
    };

    expect(items({ ...SNAPSHOT, set, cuesTrack: 'missing' })).toEqual(['Song 1 has no End locator.', NO_CUES]);
    expect(items({ ...SNAPSHOT, cuesTrack: 'missing' })).toEqual([NO_CUES]);
    expect(setup({ ...SNAPSHOT, cuesTrack: 'missing' })).not.toContain('No warnings.');
  });

  it('warns, as one more line, when the set in Live has no GUIDE track, and says nothing of it otherwise', () => {
    const NO_GUIDE = 'The set in Live has no GUIDE track, so the guide cannot be muted. Build the set again from a template with a GUIDE track.';
    const lines = (snapshot: Snapshot) => {
      const list = /<ul class="warnings">(.*?)<\/ul>/.exec(renderToStaticMarkup(createElement(Setup, { snapshot, connected: true })))?.[1] ?? '';
      return [...list.matchAll(/<li>([^<]*)<\/li>/g)].map(([, item]) => item);
    };

    expect(lines({ ...SNAPSHOT, guideMissing: true })).toEqual([NO_GUIDE]);
    expect(lines({ ...SNAPSHOT, cuesTrack: 'missing', guideMissing: true })).toEqual([NO_CUES, NO_GUIDE]);
    expect(setup({ ...SNAPSHOT, guideMissing: false })).toContain('No warnings.');
    expect(setup(SNAPSHOT)).toContain('No warnings.');
    expect(setup({ ...SNAPSHOT, set: null, guideMissing: true })).not.toContain('GUIDE');
  });

  it('gives no CUES warning while the set has the track, or before Live has named its tracks', () => {
    expect(setup({ ...SNAPSHOT, cuesTrack: 'found' })).toContain('No warnings.');
    expect(setup({ ...SNAPSHOT, cuesTrack: null })).toContain('No warnings.');
    expect(setup({ ...SNAPSHOT, cuesTrack: null })).not.toContain('CUES');
  });

  it('warns, as one more line, when the cue clips in Live do not match the locators, says what to run, and gives no such warning while they match', () => {
    const items = (snapshot: Snapshot) => {
      const list = /<ul class="warnings">(.*?)<\/ul>/.exec(renderToStaticMarkup(createElement(Setup, { snapshot, connected: true })))?.[1] ?? '';
      return [...list.matchAll(/<li>([^<]*)<\/li>/g)].map(([, item]) => item);
    };

    expect(items({ ...SNAPSHOT, cuesTrack: 'found', cueClips: { missing: ['1 - Verse 2', '2 - Tag'], unused: ['1 - Bridge'] } })).toEqual([
      'The cue clips on the CUES track do not match the locators. No cue clip for 1 - Verse 2 and 2 - Tag, so they play no spoken cue. No locator for the cue clip 1 - Bridge. Save and close the set in Live, then run pnpm build-set edit --cues to make the spoken cues again.',
    ]);
    expect(items({ ...SNAPSHOT, cuesTrack: 'found', cueClips: { missing: ['1 - Verse 2'], unused: [] } })).toEqual([
      'The cue clips on the CUES track do not match the locators. No cue clip for 1 - Verse 2, so it plays no spoken cue. Save and close the set in Live, then run pnpm build-set edit --cues to make the spoken cues again.',
    ]);
    expect(items({ ...SNAPSHOT, cuesTrack: 'found', cueClips: { missing: [], unused: ['1 - Chorus', '2 - Bridge'] } })).toEqual([
      'The cue clips on the CUES track do not match the locators. No locator for the cue clips 1 - Chorus and 2 - Bridge. Save and close the set in Live, then run pnpm build-set edit --cues to make the spoken cues again.',
    ]);
    expect(items({ ...SNAPSHOT, cuesTrack: 'found', cueClips: { missing: [], unused: [] } })).toEqual([]);
    expect(setup({ ...SNAPSHOT, cuesTrack: 'found', cueClips: { missing: [], unused: [] } })).toContain('No warnings.');
    expect(setup({ ...SNAPSHOT, cuesTrack: null, cueClips: null })).toContain('No warnings.');
  });

  it('warns when Live never sent the names of the cue clips', () => {
    expect(setup({ ...SNAPSHOT, cuesTrack: 'found', cueClips: 'failed' })).toContain(
      'Live did not send the names of the clips on the CUES track, so no spoken cue plays. The server asks again while Live is stopped.',
    );
  });

  it("shows Live's connection status as its own line", () => {
    expect(liveStatus(SNAPSHOT)).toBe('Live connected');
    expect(liveStatus({ ...SNAPSHOT, live: 'not-connected', now: null, position: null })).toBe('Live not connected');
  });

  it('keeps the warnings in view while Live is not connected', () => {
    const set: SetList = { ...SET, warnings: [{ kind: 'missing-end', song: 1, message: 'Song 1 has no End locator.' }] };

    expect(setup({ ...SNAPSHOT, live: 'not-connected', set, now: null, position: null })).toContain('Song 1 has no End locator.');
  });
});

describe("the setup screen's pedal section", () => {
  const LOADED: PedalStatus = {
    configPath: '/Users/nick/Library/Application Support/setlist-controller/pedal.json',
    config: 'loaded',
    problems: [],
    mappings: [
      { switch: 1, message: 'B0 50 7F', action: 'loop' },
      { switch: 2, message: 'B0 51 7F', action: 'next' },
      { switch: 3, message: 'B0 52 7F', action: 'previous' },
    ],
    input: { kind: 'ready' },
    source: 'MIDI Commander',
    sourceMissing: false,
    sourceProblems: [],
    monitor: [],
  };
  // The setup screen reads the pedal status on its own route, so the section is drawn from it directly.
  const pedalMarkup = (pedal: PedalStatus) => renderToStaticMarkup(createElement(PedalSetup, { pedal }));
  // The text of each item in the list with that class, in order.
  const items = (markup: string, list: string) =>
    [...(new RegExp(`<ul class="${list}">(.*?)</ul>`).exec(markup)?.[1] ?? '').matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(([, item = '']) => text(item));

  it('holds the foot pedal section, loading its status, before and after the first snapshot', () => {
    for (const snapshot of [null, SNAPSHOT]) {
      const markup = renderToStaticMarkup(createElement(Setup, { snapshot, connected: true }));
      expect(markup).toContain('<h2 id="pedal">Foot pedal</h2>');
      expect(text(markup)).toContain('Loading the foot pedal.');
    }
  });

  it('lists each problem with the pedal config file, and the path it read', () => {
    const pedal: PedalStatus = {
      ...LOADED,
      config: 'invalid',
      problems: ['Switch 2 is mapped to Stop. Stop can never be on the pedal, so the pedal config is not used.', 'There is a second problem.'],
      mappings: [],
    };
    const markup = pedalMarkup(pedal);

    expect(items(markup, 'pedal-problems')).toEqual(pedal.problems);
    expect(text(markup)).toContain(LOADED.configPath);
    expect(text(markup)).toContain('Pedal config rejected');
  });

  it('says when there is no pedal config file', () => {
    expect(text(pedalMarkup(NO_PEDAL))).toContain('No pedal config file was given. The pedal does nothing.');
  });

  it('shows each switch with its message and action', () => {
    const markup = pedalMarkup(LOADED);

    expect(text(markup)).toContain('Pedal config loaded');
    expect(items(markup, 'pedal-mappings')).toEqual([
      'Switch 1 B0 50 7F Loop',
      'Switch 2 B0 51 7F Next section',
      'Switch 3 B0 52 7F Previous section',
    ]);
  });

  it('shows every message of a switch that alternates between messages, each in a monospaced face', () => {
    const markup = pedalMarkup({
      ...LOADED,
      mappings: [
        { switch: 1, message: ['B0 50 7F', 'B0 50 00'], action: 'loop' },
        { switch: 2, message: 'B0 51 7F', action: 'next' },
      ],
    });

    expect(items(markup, 'pedal-mappings')).toEqual(['Switch 1 B0 50 7F B0 50 00 Loop', 'Switch 2 B0 51 7F Next section']);
    expect(markup).toContain('<code>B0 50 7F</code> <code>B0 50 00</code>');
  });

  it("shows the MIDI input's state", () => {
    expect(text(pedalMarkup(LOADED))).toContain('MIDI input ready.');
    expect(text(pedalMarkup(NO_PEDAL))).toContain('No MIDI input.');
    expect(text(pedalMarkup({ ...LOADED, input: { kind: 'unavailable', message: 'CoreMIDI did not load.' } }))).toContain(
      'MIDI input unavailable: CoreMIDI did not load.',
    );
  });

  it("names the MIDI source the pedal hears, or says it hears nothing when none is named", () => {
    expect(text(pedalMarkup(LOADED))).toContain('Pedal source: MIDI Commander.');
    expect(text(pedalMarkup(NO_PEDAL))).toContain('No pedal source is named in the connections config, so the pedal hears nothing.');
    expect(text(pedalMarkup(NO_PEDAL))).not.toContain('Pedal source:');
  });

  it('says the server cannot find the source it names, after any problem with the MIDI entry', () => {
    const NOT_FOUND = 'The server cannot find the pedal source MIDI Commander. Plug the pedal in, or check its name in the connections config.';

    expect(items(pedalMarkup({ ...LOADED, sourceMissing: true }), 'pedal-source-problems')).toEqual([NOT_FOUND]);
    expect(items(pedalMarkup({ ...LOADED, sourceMissing: true, sourceProblems: ['There is a problem.'] }), 'pedal-source-problems')).toEqual(['There is a problem.', NOT_FOUND]);
    expect(text(pedalMarkup(LOADED))).not.toContain('cannot find');
  });

  it("lists each problem with the connections config's MIDI entry", () => {
    // The text helper does not unescape entities, so these carry no quotes.
    const sourceProblems = ['The MIDI entry needs to be an object.', 'There is a second problem.'];
    const markup = pedalMarkup({ ...NO_PEDAL, sourceProblems });

    expect(items(markup, 'pedal-source-problems')).toEqual(sourceProblems);
    expect(pedalMarkup(LOADED)).not.toContain('pedal-source-problems');
  });

  it('shows the MIDI monitor newest first, each message with its source, as hex, in words, and the action it ran', () => {
    const markup = pedalMarkup({
      ...LOADED,
      monitor: [
        { id: 1, source: 'MIDI Commander', message: 'B0 50 7F', description: 'Control change 80, value 127, channel 1', action: 'loop' },
        { id: 2, source: 'MIDI Commander', message: 'B0 50 00', description: 'Control change 80, value 0, channel 1', action: null },
        { id: 3, source: 'IAC Driver Bus 1', message: 'B0 50 7F', description: 'Control change 80, value 127, channel 1', action: null },
      ],
    });

    expect(items(markup, 'midi-monitor')).toEqual([
      'IAC Driver Bus 1 B0 50 7F Control change 80, value 127, channel 1 ignored',
      'MIDI Commander B0 50 00 Control change 80, value 0, channel 1 unmapped',
      'MIDI Commander B0 50 7F Control change 80, value 127, channel 1 Loop',
    ]);
  });

  it('marks every message ignored when the pedal hears no source', () => {
    const markup = pedalMarkup({
      ...NO_PEDAL,
      monitor: [{ id: 1, source: 'MIDI Commander', message: 'B0 50 7F', description: 'Control change 80, value 127, channel 1', action: null }],
    });

    expect(items(markup, 'midi-monitor')).toEqual(['MIDI Commander B0 50 7F Control change 80, value 127, channel 1 ignored']);
  });

  it('asks for a press while the MIDI monitor is empty', () => {
    expect(text(pedalMarkup(LOADED))).toContain('Press a pedal switch to see its message.');
  });
});

describe("the setup screen's connections section", () => {
  const ROW: Connection = {
    name: 'propresenter',
    label: 'ProPresenter',
    configured: true,
    problems: [],
    connection: 'online',
    arm: 'disarmed',
    pause: null,
    movedTo: null,
    check: { kind: 'matched', passText: 'Every song and section matches.', notes: [] },
    buttons: [],
    pick: null,
    state: [],
    list: [],
    listCurrent: null,
    indicator: null,
    lateness: { last: null, median: null, acted: null, actedMedian: null },
  };
  const LOADED_CONFIG: ConnectionsStatus = { configPath: '/config/connections.json', config: 'loaded', problems: [], connections: [] };
  const setupOf = (status: ConnectionsStatus) => renderToStaticMarkup(createElement(ConnectionsSetup, { status }));
  const checks = (connections: Connection[]) => setupOf({ ...LOADED_CONFIG, connections });
  const LIST_HEAD = 'Connections Connections config loaded. File: /config/connections.json';

  it('holds the connections section, loading the checks, after the foot pedal and before the join codes', () => {
    for (const snapshot of [null, SNAPSHOT]) {
      const markup = renderToStaticMarkup(createElement(Setup, { snapshot, connected: true }));
      expect(markup).toContain('<h2 id="setup-connections">Connections</h2>');
      expect(text(markup)).toContain('Loading the connections.');
      expect(markup.indexOf('id="pedal"')).toBeLessThan(markup.indexOf('id="setup-connections"'));
      expect(markup.indexOf('id="setup-connections"')).toBeLessThan(markup.indexOf('id="join"'));
    }
  });

  it("lists each target's label and its pre-service check", () => {
    const markup = checks([
      { ...ROW, check: { kind: 'unmatched', names: ['Chorus'], problems: [], notes: [] } },
      { ...ROW, name: 'lights', label: 'Lights' },
      { ...ROW, name: 'stream', label: 'Stream', connection: 'offline', check: { kind: 'not-checked' } },
    ]);

    expect(text(markup)).toBe(
      `${LIST_HEAD} ProPresenter Online Cannot match: Chorus Lights Online Every song and section matches. Stream Offline Not checked.`,
    );
    expect(text(markup)).not.toContain('Problems:');
  });

  it("lists a matched target with the pass text its check carries, not another target's", () => {
    const markup = checks([{ ...ROW, name: 'eos', label: 'Lights', check: { kind: 'matched', passText: 'Every song has a cue.', notes: [] } }]);

    expect(text(markup)).toBe(`${LIST_HEAD} Lights Online Every song has a cue.`);
    expect(text(markup)).not.toContain('Every song and section matches.');
  });

  it("lists a target's own problems under Problems:, before the songs and sections it cannot match", () => {
    const mixed = checks([
      { ...ROW, check: { kind: 'unmatched', names: ['There Is Freedom: no presentation or playlist item of its name'], problems: ['House of the Lord: not authorized in ProPresenter'], notes: [] } },
    ]);
    const unpicked = checks([{ ...ROW, check: { kind: 'unmatched', names: [], problems: ['no playlist picked'], notes: [] } }]);

    expect(text(mixed)).toBe(`${LIST_HEAD} ProPresenter Online Problems: House of the Lord: not authorized in ProPresenter Cannot match: There Is Freedom: no presentation or playlist item of its name`);
    expect(text(unpicked)).toBe(`${LIST_HEAD} ProPresenter Online Problems: no playlist picked`);
  });

  it("lists a target's notes under Notes:, last, whether its check matched or not", () => {
    const notes = ['There Is Freedom: no group Count Off, shows slide 1', 'There Is Freedom: no group Outro, clears'];
    const matchedWithNotes = checks([{ ...ROW, check: { kind: 'matched', passText: 'Every song and section matches.', notes } }]);
    const unmatchedWithNotes = checks([
      { ...ROW, check: { kind: 'unmatched', names: ['Prayer: no presentation or playlist item of its name'], problems: ['House of the Lord: not authorized in ProPresenter'], notes } },
    ]);

    expect(text(matchedWithNotes)).toBe(
      `${LIST_HEAD} ProPresenter Online Every song and section matches. Notes: There Is Freedom: no group Count Off, shows slide 1 There Is Freedom: no group Outro, clears`,
    );
    expect(text(unmatchedWithNotes)).toBe(
      `${LIST_HEAD} ProPresenter Online Problems: House of the Lord: not authorized in ProPresenter Cannot match: Prayer: no presentation or playlist item of its name Notes: There Is Freedom: no group Count Off, shows slide 1 There Is Freedom: no group Outro, clears`,
    );
    for (const markup of [matchedWithNotes, unmatchedWithNotes]) {
      expect([...markup.matchAll(/<li class="check-note">([^<]*)<\/li>/g)].map(([, line]) => line)).toEqual(notes);
    }
    expect(text(checks([ROW]))).not.toContain('Notes:');
  });

  it("lists a check's problems that are not a failed match under Problems:, before Cannot match:, and no Cannot match: for problems alone", () => {
    const markup = checks([
      {
        ...ROW,
        name: 'eos',
        label: 'Lights',
        check: { kind: 'unmatched', names: ['Great Are You Lord: no cue Tag'], problems: ['Goodness of God: cue 11 never fires, cue 3 has the same label'], notes: [] },
      },
      { ...ROW, name: 'eos2', label: 'Lights 2', check: { kind: 'unmatched', names: [], problems: ['Cue list 2 is not in the show file, or holds no cues.'], notes: [] } },
    ]);

    expect(text(markup)).toBe(
      `${LIST_HEAD} Lights Online Problems: Goodness of God: cue 11 never fires, cue 3 has the same label Cannot match: Great Are You Lord: no cue Tag Lights 2 Online Problems: Cue list 2 is not in the show file, or holds no cues.`,
    );
    expect(problemLines(markup)).toEqual(['Goodness of God: cue 11 never fires, cue 3 has the same label', 'Cue list 2 is not in the show file, or holds no cues.']);
    expect(unmatchedNames(markup)).toEqual(['Great Are You Lord: no cue Tag']);
  });

  it("lists a device check's notes and problems, and no song or section line", () => {
    const markup = checks([
      {
        ...ROW,
        name: 'atem',
        label: 'ATEM',
        check: { kind: 'device', problems: ['Camera is input 9, which this ATEM does not have.'], notes: ['Model: ATEM Mini, firmware 8.1.1.'] },
      },
    ]);

    expect(text(markup)).toBe(`${LIST_HEAD} ATEM Online Model: ATEM Mini, firmware 8.1.1. Camera is input 9, which this ATEM does not have.`);
    expect([...markup.matchAll(/<li class="check-problem">([^<]*)<\/li>/g)].map(([, line]) => line)).toEqual(['Camera is input 9, which this ATEM does not have.']);
  });

  it('says so when no connections are configured', () => {
    expect(text(checks([]))).toBe(`${LIST_HEAD} No connections are configured.`);
  });

  it('shows a target the config disabled as not configured, with its problems and no check', () => {
    const markup = checks([
      ROW,
      { ...ROW, name: 'lights', label: 'Lights', configured: false, problems: ['The port must be a number.', 'The host is missing.'], connection: 'offline', check: { kind: 'not-checked' } },
    ]);

    expect(text(markup)).toBe(
      `${LIST_HEAD} ProPresenter Online Every song and section matches. Lights Not configured The port must be a number. The host is missing.`,
    );
    expect([...markup.matchAll(/<li class="connection-problem">([^<]*)<\/li>/g)].map(([, problem]) => problem)).toEqual([
      'The port must be a number.',
      'The host is missing.',
    ]);
  });

  it("lists a configured target's reported problem beside its check, and no problem list when it has none", () => {
    const PROBLEM = 'The ATEM could not connect: Could not start the socket process.';
    const markup = checks([{ ...ROW, name: 'atem', label: 'ATEM', connection: 'offline', check: { kind: 'not-checked' }, problems: [PROBLEM] }]);

    expect(text(markup)).toBe(`${LIST_HEAD} ATEM Offline Not checked. ${PROBLEM}`);
    expect([...markup.matchAll(/<li class="connection-problem">([^<]*)<\/li>/g)].map(([, problem]) => problem)).toEqual([PROBLEM]);
    expect(checks([ROW])).not.toContain('connection-problems');
  });

  it('says when there is no connections config file', () => {
    expect(text(setupOf({ configPath: '/config/connections.json', config: 'missing', problems: [], connections: [] }))).toBe(
      'Connections No connections config. File: /config/connections.json No connections are configured.',
    );
  });

  it.each([
    {
      file: 'connections-production.json',
      config: 'loaded',
      problems: [],
      shown: 'Connections Connections config loaded. Production connections No connections are configured.',
    },
    { file: 'connections-dev.json', config: 'loaded', problems: [], shown: 'Connections Connections config loaded. Dev connections No connections are configured.' },
    {
      file: 'connections-production.json',
      config: 'invalid',
      problems: ['The file is not valid JSON.'],
      shown: 'Connections Connections config rejected. Production connections The file is not valid JSON.',
    },
  ] as const)('names the connections in place of the path when the server read $file, $config', ({ file, config, problems, shown }) => {
    const markup = setupOf({ configPath: `/Users/Shared/setlist-controller/${file}`, config, problems: [...problems], connections: [] });

    expect(text(markup)).toBe(shown);
  });

  it("shows the file's own problem when the config was rejected, in place of the empty list", () => {
    const markup = setupOf({ configPath: '/config/connections.json', config: 'invalid', problems: ['The file is not valid JSON.'], connections: [] });

    expect(text(markup)).toBe('Connections Connections config rejected. File: /config/connections.json The file is not valid JSON.');
  });
});

describe("the setup screen's flags section", () => {
  const flagsOf = (status: FlagsStatus) => renderToStaticMarkup(createElement(FlagsSetup, { status }));
  const RELEASE = { name: 'release_sample_feature', kind: 'release', value: true, epic: 'setlist-controller#1' } as const;
  const OPS = { name: 'ops_sample_switch', kind: 'ops', value: false } as const;

  it('holds the flags section, loading the flags, after the connections and before the devices', () => {
    for (const snapshot of [null, SNAPSHOT]) {
      const markup = renderToStaticMarkup(createElement(Setup, { snapshot, connected: true }));
      expect(markup).toContain('<h2 id="setup-flags">Flags</h2>');
      expect(text(markup)).toContain('Loading the flags.');
      expect(markup.indexOf('id="setup-connections"')).toBeLessThan(markup.indexOf('id="setup-flags"'));
      expect(markup.indexOf('id="setup-flags"')).toBeLessThan(markup.indexOf('id="devices"'));
    }
  });

  it('lists every flag with its name, its kind and its value, and a release flag its epic', () => {
    const markup = flagsOf({ flags: [RELEASE, OPS], problems: [] });

    expect(text(markup)).toBe('Flags release_sample_feature Release, setlist-controller#1 On ops_sample_switch Ops Off');
    expect([...markup.matchAll(/<li class="flag (on|off)" aria-label="([^"]*)">/g)].map(([, value, name]) => `${name} ${value}`)).toEqual([
      'release_sample_feature on',
      'ops_sample_switch off',
    ]);
    expect(markup).not.toContain('flag-problems');
  });

  it('lists each problem with the features block under the flags', () => {
    const problems = ['"release_retired_feature" in the "features" block is not a flag this server knows, so it is not used.', 'A second problem.'];
    const markup = flagsOf({ flags: [OPS], problems });

    expect(text(markup)).toBe(`Flags ops_sample_switch Ops Off ${problems.join(' ')}`.replaceAll('"', '&quot;'));
    expect([...markup.matchAll(/<li class="flag-problem">([^<]*)<\/li>/g)].map(([, problem = '']) => problem.replaceAll('&quot;', '"'))).toEqual(problems);
  });

  it('says so when the registry holds no flag, with any problem still listed', () => {
    expect(text(flagsOf({ flags: [], problems: [] }))).toBe('Flags No flags are defined.');
    expect(text(flagsOf({ flags: [], problems: ['A problem.'] }))).toBe('Flags No flags are defined. A problem.');
  });
});

describe('the song heading', () => {
  const song = SET.songs[0]!;
  const heading = (role: 'leader' | 'viewer', end: number | null) =>
    text(
      renderToStaticMarkup(
        createElement(SongHeading, { song: { ...song, end }, toggle: 'stop', role, available: true, playable: true, playing: false, countIn: false, starting: false, now: PLAYING, total: null, safeMode: true, activeSong: 1, send: () => {} }),
      ),
    );

  it('shows the end toggle on every page for a song with an End', () => {
    expect(heading('viewer', 32)).toContain('Stop at end');
    expect(heading('leader', 32)).toContain('Stop at end');
    expect(heading('leader', 32)).toContain('Continue into next song');
  });

  it('shows no end toggle for a song with no End, since it never stops there', () => {
    for (const role of ['viewer', 'leader'] as const) {
      expect(heading(role, null)).toContain('No End locator');
      expect(heading(role, null)).not.toContain('Stop at end');
      expect(heading(role, null)).not.toContain('Continue into next song');
    }
    expect(heading('leader', null)).toContain('Play from start');
  });
});

describe('the Count in button', () => {
  const [SONG_1, SONG_2] = COUNT_IN_SET.songs as [SetList['songs'][number], SetList['songs'][number]];
  const ON_BRIDGE = onSection(1, 3);
  const props = {
    song: SONG_1,
    toggle: 'stop' as const,
    role: 'leader' as Role,
    available: true,
    playable: true,
    playing: false,
    countIn: false,
    starting: false,
    now: ON_BRIDGE,
    total: null,
    send: (() => {}) as (command: Command) => void,
  };
  const heading = (changes: Partial<typeof props> = {}) => {
    const shown = { ...props, ...changes };
    return renderToStaticMarkup(createElement(SongHeading, { ...shown, safeMode: true, activeSong: activeSong(false, null, shown.now) }));
  };
  // The Count in button's attributes and its text, or undefined when the heading has none.
  const countInButton = (markup: string) => {
    const found = [...markup.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, attributes = '']) => /class="count-in/.test(attributes));
    return found && { attributes: found[1] ?? '', label: text(found[2] ?? ''), disabled: /disabled=""/.test(found[1] ?? '') };
  };

  it("sits beside Play from start in the song's heading, on the leader and producer pages", () => {
    for (const role of ['leader', 'producer'] as const) {
      const controlsRow = /<div class="song-controls">(.*?)<div class="end-toggle"/.exec(heading({ role }))?.[1] ?? '';
      expect(text(controlsRow)).toBe('Play from start Count in');
    }
  });

  it('is not on the view-only page', () => {
    expect(countInButton(heading({ role: 'viewer' }))).toBeUndefined();
    expect(text(heading({ role: 'viewer' }))).not.toContain('Count in');
  });

  it('is enabled while Live is connected and stopped with the playhead in a section of this song it can count in to', () => {
    for (const section of [0, 1, 2, 3]) {
      expect(countInButton(heading({ now: onSection(1, section) }))?.disabled, `section ${section}`).toBe(false);
    }
    expect(countInButton(heading())?.attributes).toMatch(/class="count-in"/);
  });

  it('is disabled while Live plays, while Live is not connected, between songs or on End, on a Pad, and in a song the playhead is not in', () => {
    expect(countInButton(heading({ playing: true }))?.disabled).toBe(true);
    expect(countInButton(heading({ playable: false }))?.disabled).toBe(true);
    expect(countInButton(heading({ now: null }))?.disabled).toBe(true);
    expect(countInButton(heading({ now: onSection(1, 4) }))?.disabled).toBe(true);
    expect(countInButton(heading({ now: onSection(2, 1) }))?.disabled).toBe(true);
    expect(countInButton(heading({ playing: true }))?.attributes).toMatch(/class="count-in unavailable"/);
  });

  it('is disabled while a start waits for Live to report it, and while a count-in is held before Live starts', () => {
    for (const waits of [{ starting: true }, { countIn: true }]) {
      expect(countInButton(heading(waits))?.disabled, JSON.stringify(waits)).toBe(true);
      expect(countInButton(heading(waits))?.attributes, JSON.stringify(waits)).toMatch(/class="count-in unavailable"/);
    }
  });

  it('is disabled with the reason for a song with no Count Off', () => {
    const button = countInButton(heading({ song: SONG_2, now: onSection(2, 1) }));
    expect(button?.disabled).toBe(true);
    expect(button?.label).toBe('Count in No Count Off');
    expect(countInButton(heading())?.label).toBe('Count in');
  });

  it('sends a count-in for the section the playhead is in', () => {
    const sent: Command[] = [];
    // The heading's buttons, found in the rendered tree without a browser.
    const buttonsIn = (node: unknown): { props: { className?: string; onClick?: () => void; children?: unknown } }[] => {
      if (!node || typeof node !== 'object') return [];
      if (Array.isArray(node)) return node.flatMap(buttonsIn);
      const { type, props } = node as { type: unknown; props: { children?: unknown } };
      if (typeof type === 'function') return buttonsIn((type as (props: unknown) => unknown)(props));
      return type === 'button' ? [node as { props: { className?: string; onClick?: () => void } }] : buttonsIn(props?.children);
    };
    const element = createElement(SongHeading, { ...props, total: null, safeMode: true, activeSong: 1, send: (command: Command) => sent.push(command) });

    buttonsIn(element).find((button) => button.props.className === 'count-in')?.props.onClick?.();

    expect(sent).toEqual([{ kind: 'count-in', song: 1, section: 3 }]);
  });

  it('reads "Count in to" the target on every page while the count-in waits', () => {
    for (const role of ['leader', 'viewer'] as const) {
      const snapshot: Snapshot = { ...SNAPSHOT, set: COUNT_IN_SET, endToggles: { 1: 'stop', 2: 'stop' }, playing: true, now: onSection(1, 0), jump: { song: 1, section: 3 }, countIn: true };
      const markup = renderToStaticMarkup(createElement(Page, { role, snapshot, connected: true, send: () => {} }));
      expect(text(markup), role).toContain('Count in to Bridge.');
      expect(classes(markup).flat(), role).toContain('waiting');
    }
  });
});

describe('the top Count in', () => {
  const COUNT_IN_SNAPSHOT: Snapshot = { ...SNAPSHOT, set: COUNT_IN_SET, endToggles: { 1: 'stop', 2: 'stop' }, playing: false, now: onSection(1, 3) };
  const props = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) => ({
    role,
    snapshot: { ...COUNT_IN_SNAPSHOT, ...changes },
    connected,
    send: (() => {}) as (command: PageCommand) => void,
  });
  const page = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) =>
    renderToStaticMarkup(createElement(Page, props(changes, role, connected)));
  const transport = (markup: string) => /<section class="transport"[^>]*>(.*?)<\/section>/.exec(markup)?.[1];
  // The transport row's Count in: its attributes, its text and whether it is disabled, or undefined when there is none.
  const topCountIn = (markup: string) => {
    const found = [...(transport(markup) ?? '').matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, attributes = '']) => /class="count-in/.test(attributes));
    return found && { attributes: found[1] ?? '', label: text(found[2] ?? ''), disabled: /disabled=""/.test(found[1] ?? '') };
  };

  it('sits in the transport row after Fade out on the leader and producer pages, and not on the view-only page', () => {
    for (const role of ['leader', 'producer'] as const) {
      expect(text(transport(page({}, role)) ?? ''), role).toBe('Stop Hold to stop Fade out Count in Play from start Play Previous song Next song Click: On');
    }
    expect(transport(page({}, 'viewer'))).toBeUndefined();
    expect(text(page({}, 'viewer'))).not.toContain('Count in');
  });

  it('is enabled while the server and Live are connected and Live is stopped, with the playhead on a section it can count in to', () => {
    for (const section of [0, 1, 2, 3]) {
      expect(topCountIn(page({ now: onSection(1, section) }))?.disabled, `section ${section}`).toBe(false);
    }
    expect(topCountIn(page())?.attributes).toMatch(/class="count-in"/);
  });

  it('is disabled while Live plays, while the server or Live is not connected, on End or between songs, and on a Pad', () => {
    const disabled = [
      page({ playing: true }),
      page({}, 'leader', false),
      page({ live: 'not-connected' }),
      page({ now: null }),
      page({ now: onSection(1, 4) }),
    ];
    for (const markup of disabled) {
      expect(topCountIn(markup)?.disabled).toBe(true);
      expect(topCountIn(markup)?.attributes).toMatch(/class="count-in unavailable"/);
    }
  });

  it("is disabled, as the song headings' are, while a start waits for Live to report it, and while a count-in is held before Live starts", () => {
    for (const waits of [{ starting: true }, { countIn: true, jump: { song: 1, section: 3 } }]) {
      const markup = page(waits);
      expect(topCountIn(markup)?.disabled, JSON.stringify(waits)).toBe(true);
      expect([...markup.matchAll(/<button[^>]*class="count-in"/g)], JSON.stringify(waits)).toEqual([]);
    }
  });

  it('is disabled with the reason in a song with no Count Off, and with no reason in no song', () => {
    const noCountOff = topCountIn(page({ now: onSection(2, 1) }));
    expect(noCountOff?.disabled).toBe(true);
    expect(noCountOff?.label).toBe('Count in No Count Off');
    expect(topCountIn(page({ now: null }))?.label).toBe('Count in');
    expect(topCountIn(page())?.label).toBe('Count in');
  });

  it('sends a count-in for the section the playhead is in', () => {
    const sent: PageCommand[] = [];
    // The transport row's Count in, found in the tree the page returns without a browser.
    type Node = { type: unknown; props: { className?: string; children?: unknown } };
    const find = (node: unknown, match: (node: Node) => boolean): Node | undefined => {
      if (!node || typeof node !== 'object') return undefined;
      if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
      const element = node as Node;
      return match(element) ? element : find(element.props?.children, match);
    };
    const tree = Page({ ...props(), send: (command) => sent.push(command) });
    const row = find(tree, (node) => node.type === 'section' && node.props.className === 'transport');
    const countIn = find(row?.props.children, (node) => node.type === CountInButton);
    const button = countIn && (CountInButton(countIn.props as Parameters<typeof CountInButton>[0]).props as { onClick(): void });

    button?.onClick();

    expect(sent).toEqual([{ kind: 'count-in', song: 1, section: 3 }]);
  });

  it("leaves the song heading's Count in beside Play from start", () => {
    const markup = page();
    // One in the transport row, and one in each of the set's two songs' headings.
    expect(classes(markup).filter((names) => names.includes('count-in'))).toHaveLength(3);
    expect(topCountIn(markup)).toBeDefined();
    const song = /<section class="song">(.*?)<\/section>/.exec(markup)?.[1] ?? '';
    expect(text(/<div class="song-controls">(.*?)<div class="end-toggle"/.exec(song)?.[1] ?? '')).toBe('Play from start Count in');
  });
});

describe('the top Play from start', () => {
  const PLAY_SNAPSHOT: Snapshot = { ...SNAPSHOT, set: COUNT_IN_SET, endToggles: { 1: 'stop', 2: 'stop' }, playing: false, now: onSection(1, 3) };
  const props = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) => ({
    role,
    snapshot: { ...PLAY_SNAPSHOT, ...changes },
    connected,
    send: (() => {}) as (command: PageCommand) => void,
  });
  const page = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) =>
    renderToStaticMarkup(createElement(Page, props(changes, role, connected)));
  const transport = (markup: string) => /<section class="transport"[^>]*>(.*?)<\/section>/.exec(markup)?.[1];
  // The transport row's Play from start: its attributes and whether it is disabled, or undefined when there is none.
  const topPlayFromStart = (markup: string) => {
    const found = [...(transport(markup) ?? '').matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, attributes = '']) => /class="play-from-start/.test(attributes));
    return found && { attributes: found[1] ?? '', label: text(found[2] ?? ''), disabled: /disabled=""/.test(found[1] ?? '') };
  };

  it('sits in the transport row after the top Count in on the leader and producer pages, and not on the view-only page', () => {
    for (const role of ['leader', 'producer'] as const) {
      expect(text(transport(page({}, role)) ?? ''), role).toBe('Stop Hold to stop Fade out Count in Play from start Play Previous song Next song Click: On');
    }
    expect(transport(page({}, 'viewer'))).toBeUndefined();
    expect(text(page({}, 'viewer'))).not.toContain('Play from start');
  });

  it('is enabled while the server and Live are connected with the playhead in a song, Live stopped or playing', () => {
    for (const section of [0, 1, 2, 3, 4]) {
      for (const playing of [false, true]) {
        expect(topPlayFromStart(page({ now: onSection(1, section), playing }))?.disabled, `section ${section}, playing ${playing}`).toBe(false);
      }
    }
    expect(topPlayFromStart(page())?.attributes).toMatch(/class="play-from-start"/);
    expect(topPlayFromStart(page())?.label).toBe('Play from start');
  });

  it('is disabled while the server or Live is not connected, and with the playhead in no song', () => {
    const disabled = [page({}, 'leader', false), page({ live: 'not-connected' }), page({ now: null }), page({ now: null, playing: true })];
    for (const markup of disabled) {
      expect(topPlayFromStart(markup)?.disabled).toBe(true);
      expect(topPlayFromStart(markup)?.attributes).toMatch(/class="play-from-start unavailable"/);
    }
  });

  it('sends a play-from-start for the song the playhead is in', () => {
    const sent: PageCommand[] = [];
    // The transport row's Play from start, found in the tree the page returns without a browser.
    type Node = { type: unknown; props: { className?: string; children?: unknown } };
    const find = (node: unknown, match: (node: Node) => boolean): Node | undefined => {
      if (!node || typeof node !== 'object') return undefined;
      if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
      const element = node as Node;
      return match(element) ? element : find(element.props?.children, match);
    };
    // The playhead in song 2, so a press for the first song would show.
    const tree = Page({ ...props({ now: onSection(2, 1) }), send: (command) => sent.push(command) });
    const row = find(tree, (node) => node.type === 'section' && node.props.className === 'transport');
    const playFromStart = find(row?.props.children, (node) => node.type === PlayFromStartButton);
    const button = playFromStart && (PlayFromStartButton(playFromStart.props as Parameters<typeof PlayFromStartButton>[0]).props as { onClick(): void });

    button?.onClick();

    expect(sent).toEqual([{ kind: 'play-from-start', song: 2 }]);
  });

  it("sends the same command from a song heading's Play from start, for that heading's song", () => {
    const sent: Command[] = [];
    // Song 2's heading, with the playhead in song 1.
    const heading = SongHeading({ song: COUNT_IN_SET.songs[1]!, toggle: 'stop', role: 'leader', available: true, playable: true, playing: false, countIn: false, starting: false, now: onSection(1, 3), total: null, safeMode: true, activeSong: 1, send: (command) => sent.push(command) });
    type Node = { type: unknown; props: { children?: unknown } };
    const find = (node: unknown): Node | undefined => {
      if (!node || typeof node !== 'object') return undefined;
      if (Array.isArray(node)) return node.map(find).find(Boolean);
      const element = node as Node;
      return element.type === PlayFromStartButton ? element : find(element.props?.children);
    };
    const playFromStart = find(heading);
    const button = playFromStart && (PlayFromStartButton(playFromStart.props as Parameters<typeof PlayFromStartButton>[0]).props as { onClick(): void });

    button?.onClick();

    expect(sent).toEqual([{ kind: 'play-from-start', song: 2 }]);
  });

  it("leaves the song heading's Play from start beside Count in", () => {
    const markup = page();
    // One in the transport row, and one in each of the set's two songs' headings.
    expect(classes(markup).filter((names) => names.includes('play-from-start'))).toHaveLength(3);
    expect(topPlayFromStart(markup)).toBeDefined();
    for (const song of [...markup.matchAll(/<section class="song">(.*?)<\/section>/g)].map(([, body = '']) => body)) {
      expect(text(/<div class="song-controls">(.*?)<div class="end-toggle"/.exec(song)?.[1] ?? '')).toMatch(/^Play from start Count in/);
    }
  });
});

describe('the Play button', () => {
  const PLAY_SNAPSHOT: Snapshot = { ...SNAPSHOT, set: COUNT_IN_SET, endToggles: { 1: 'stop', 2: 'stop' }, playing: false, now: onSection(1, 3) };
  const props = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) => ({
    role,
    snapshot: { ...PLAY_SNAPSHOT, ...changes },
    connected,
    send: (() => {}) as (command: PageCommand) => void,
  });
  const page = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) =>
    renderToStaticMarkup(createElement(Page, props(changes, role, connected)));
  const transport = (markup: string) => /<section class="transport"[^>]*>(.*?)<\/section>/.exec(markup)?.[1];
  // The transport row's plain Play: its attributes, label and whether it is disabled, or undefined when there is none.
  const playButton = (markup: string) => {
    const found = [...(transport(markup) ?? '').matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, attributes = '']) => /class="play(?:\s|")/.test(attributes));
    return found && { attributes: found[1] ?? '', label: text(found[2] ?? ''), disabled: /disabled=""/.test(found[1] ?? '') };
  };

  it('sits in the transport row next to Play from start on the leader and producer pages, and not on the view-only page', () => {
    for (const role of ['leader', 'producer'] as const) {
      expect(text(transport(page({}, role)) ?? ''), role).toBe('Stop Hold to stop Fade out Count in Play from start Play Previous song Next song Click: On');
      expect(playButton(page({}, role))?.label, role).toBe('Play');
    }
    expect(transport(page({}, 'viewer'))).toBeUndefined();
    expect(text(page({}, 'viewer'))).not.toMatch(/\bPlay\b/);
  });

  it('is enabled while the server and Live are connected and Live is stopped, in any section or between songs', () => {
    for (const now of [onSection(1, 0), onSection(1, 3), onSection(1, 4), null]) {
      const button = playButton(page({ now, playing: false }));
      expect(button?.disabled, JSON.stringify(now)).toBe(false);
      expect(button?.attributes, JSON.stringify(now)).toMatch(/class="play"/);
    }
  });

  it('is disabled while Live plays, during a count-in before Live starts, while a start waits for its report, while the server is not connected, and while Live is not connected', () => {
    const disabled = {
      playing: page({ playing: true }),
      'playing between songs': page({ playing: true, now: null }),
      'count-in before Live starts': page({ countIn: true, jump: { song: 1, section: 3 } }),
      'a start Live has not reported': page({ starting: true }),
      'server not connected': page({}, 'leader', false),
      'Live not connected': page({ live: 'not-connected', now: null, position: null }),
    };
    for (const [why, markup] of Object.entries(disabled)) {
      expect(playButton(markup)?.disabled, why).toBe(true);
      expect(playButton(markup)?.attributes, why).toMatch(/class="play unavailable"/);
    }
  });

  it('sends a play command when tapped', () => {
    const sent: PageCommand[] = [];
    type Node = { type: unknown; props: { className?: string; children?: unknown } };
    const find = (node: unknown, match: (node: Node) => boolean): Node | undefined => {
      if (!node || typeof node !== 'object') return undefined;
      if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
      const element = node as Node;
      return match(element) ? element : find(element.props?.children, match);
    };
    const tree = Page({ ...props(), send: (command) => sent.push(command) });
    const row = find(tree, (node) => node.type === 'section' && node.props.className === 'transport');
    const play = find(row?.props.children, (node) => node.type === PlayButton);
    const button = play && (PlayButton(play.props as Parameters<typeof PlayButton>[0]).props as { onClick(): void });

    button?.onClick();

    expect(sent).toEqual([{ kind: 'play' }]);
  });
});

describe('the Previous song and Next song buttons', () => {
  // Three songs, numbered 1, 2 and 4: a gap at 3, so the set's order and the song numbers differ.
  const THREE_SONG_SET: SetList = {
    ...COUNT_IN_SET,
    songs: [
      ...COUNT_IN_SET.songs,
      {
        number: 4,
        title: 'Way Maker',
        sections: [
          { name: 'Intro', time: 88, end: 96, cue: 9 },
          { name: 'Chorus', time: 96, end: 104, cue: 10 },
        ],
        end: 104,
        endCue: 11,
      },
    ],
  };
  const STEP_SNAPSHOT: Snapshot = { ...SNAPSHOT, set: THREE_SONG_SET, endToggles: { 1: 'stop', 2: 'stop', 4: 'stop' }, playing: false, countIn: false, now: onSection(1, 3) };
  const props = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) => ({
    role,
    snapshot: { ...STEP_SNAPSHOT, ...changes },
    connected,
    send: (() => {}) as (command: PageCommand) => void,
  });
  const page = (changes: Partial<Snapshot> = {}, role: Role = 'leader', connected = true) =>
    renderToStaticMarkup(createElement(Page, props(changes, role, connected)));
  const transport = (markup: string) => /<section class="transport"[^>]*>(.*?)<\/section>/.exec(markup)?.[1];
  // The transport row's Previous song or Next song: its attributes and whether it is disabled, or
  // undefined when there is none.
  const stepButton = (markup: string, label: 'Previous song' | 'Next song') => {
    const found = [...(transport(markup) ?? '').matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(
      ([, attributes = '', inner = '']) => /class="song-step/.test(attributes) && text(inner) === label,
    );
    return found && { attributes: found[1] ?? '', disabled: /disabled=""/.test(found[1] ?? '') };
  };
  const previous = (markup: string) => stepButton(markup, 'Previous song');
  const next = (markup: string) => stepButton(markup, 'Next song');

  it('sit in the transport row after Play on the leader and producer pages, and not on the view-only page', () => {
    for (const role of ['leader', 'producer'] as const) {
      expect(text(transport(page({}, role)) ?? ''), role).toBe('Stop Hold to stop Fade out Count in Play from start Play Previous song Next song Click: On');
      expect(previous(page({}, role)), role).toBeDefined();
      expect(next(page({}, role)), role).toBeDefined();
    }
    expect(transport(page({}, 'viewer'))).toBeUndefined();
    expect(text(page({}, 'viewer'))).not.toContain('Previous song');
    expect(text(page({}, 'viewer'))).not.toContain('Next song');
  });

  it("disable Previous song on the set's first song and Next song on its last, while Live is stopped", () => {
    // Song 1 is the set's first: every section of it, the Pad included.
    for (const section of [0, 1, 2, 3, 4]) {
      const markup = page({ now: onSection(1, section) });
      expect(previous(markup)?.disabled, `song 1, section ${section}`).toBe(true);
      expect(next(markup)?.disabled, `song 1, section ${section}`).toBe(false);
    }
    expect(previous(page({ now: onSection(2, 1) }))?.disabled).toBe(false);
    expect(next(page({ now: onSection(2, 1) }))?.disabled).toBe(false);
    // Song 4 is the set's last.
    expect(previous(page({ now: onSection(4, 0) }))?.disabled).toBe(false);
    expect(next(page({ now: onSection(4, 0) }))?.disabled).toBe(true);
  });

  // From song 2 both have a song to move to, so only the rule under test can disable them.
  it('are both disabled while Live plays, during a count-in, with the playhead in no song, and while the server or Live is not connected', () => {
    const inSong2 = { now: onSection(2, 1) };
    const disabled = {
      playing: page({ ...inSong2, playing: true }),
      'count-in before Live starts': page({ ...inSong2, countIn: true, jump: { song: 2, section: 0 } }),
      'count-in while Live plays': page({ ...inSong2, countIn: true, jump: { song: 2, section: 0 }, playing: true }),
      'no song': page({ now: null }),
      'server not connected': page(inSong2, 'leader', false),
      'Live not connected': page({ ...inSong2, live: 'not-connected' }),
    };
    for (const [why, markup] of Object.entries(disabled)) {
      expect(previous(markup)?.disabled, why).toBe(true);
      expect(next(markup)?.disabled, why).toBe(true);
      expect(previous(markup)?.attributes, why).toMatch(/class="song-step unavailable"/);
      expect(next(markup)?.attributes, why).toMatch(/class="song-step unavailable"/);
    }
  });

  // A song that is only an End locator has no section to jump to, and the server ignores a jump to
  // one that is not there.
  it('disable Next song when the song after has no sections, and Previous song when the song before has none', () => {
    const [song1, song2, song4] = THREE_SONG_SET.songs as [SetList['songs'][number], SetList['songs'][number], SetList['songs'][number]];
    const set: SetList = { ...THREE_SONG_SET, songs: [song1, { ...song2, sections: [] }, song4] };
    expect(next(page({ set, now: onSection(1, 3) }))?.disabled).toBe(true);
    expect(previous(page({ set, now: onSection(4, 0) }))?.disabled).toBe(true);
  });

  it("send an ordinary jump to the first section of the song before or after, in the set's order", () => {
    // The transport row's Previous song or Next song, found in the tree the page returns without a
    // browser, and pressed.
    type Node = { type: unknown; props: { className?: string; step?: string; children?: unknown } };
    const find = (node: unknown, match: (node: Node) => boolean): Node | undefined => {
      if (!node || typeof node !== 'object') return undefined;
      if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
      const element = node as Node;
      return match(element) ? element : find(element.props?.children, match);
    };
    const press = (step: 'previous' | 'next') => {
      const sent: PageCommand[] = [];
      const tree = Page({ ...props({ now: onSection(2, 1) }), send: (command) => sent.push(command) });
      const row = find(tree, (node) => node.type === 'section' && node.props.className === 'transport');
      const element = find(row?.props.children, (node) => node.type === SongStepButton && node.props.step === step);
      const button = element && (SongStepButton(element.props as Parameters<typeof SongStepButton>[0]).props as { onClick(): void });
      button?.onClick();
      return sent;
    };

    // Song 4 follows song 2 in the set: there is no song 3.
    expect(press('next')).toEqual([{ kind: 'jump', song: 4, section: 0 }]);
    expect(press('previous')).toEqual([{ kind: 'jump', song: 1, section: 0 }]);
  });

  it('are marked unavailable while disabled, and only then', () => {
    const markup = page({ now: onSection(1, 3) });
    expect(previous(markup)?.attributes).toMatch(/class="song-step unavailable"/);
    expect(next(markup)?.attributes).toMatch(/class="song-step"/);
  });
});

describe('the jump to End', () => {
  const page = (role: Role, jump: Snapshot['jump']) =>
    renderToStaticMarkup(createElement(Page, { role, snapshot: { ...SNAPSHOT, playing: true, now: LAST, jump }, connected: true, send: () => {} }));

  // End is not a section, so no row in the setlist and no tap target stands for it.
  it('marks no section as waiting on the leader page or the view-only page', () => {
    for (const role of ['leader', 'viewer'] as const) {
      const markup = page(role, END_JUMP);
      expect(text(markup)).toContain('Jumping to End.');
      expect(classes(markup).flat()).not.toContain('waiting');
      expect(markup).not.toMatch(/class="jump-target[^"]*" aria-pressed="true"/);
      // A jump to a section marks it on the same page.
      expect(classes(page(role, WAITING)).flat()).toContain('waiting');
      if (role === 'leader') expect(page(role, WAITING)).toMatch(/class="jump-target[^"]*" aria-pressed="true"/);
    }
  });
});

describe('the Refresh button', () => {
  const refresh = (live: Snapshot['live'], playing: boolean) =>
    renderToStaticMarkup(createElement(RefreshButton, { live, playing, available: true, send: () => {} }));

  it('is labelled Refresh', () => {
    expect(text(refresh('connected', false))).toBe('Refresh');
  });

  // The server reads the set only while Live is connected and stopped, and ignores a Refresh otherwise.
  it('is enabled only while Live is connected and stopped', () => {
    expect(refresh('connected', false)).not.toMatch(/disabled/);
    expect(refresh('connected', true)).toMatch(/disabled=""/);
    expect(refresh('not-connected', false)).toMatch(/disabled=""/);
  });

  it('sends a refresh command when tapped', () => {
    const sent: Command[] = [];
    const button = RefreshButton({ live: 'connected', playing: false, available: true, send: (command) => sent.push(command) });
    (button.props as { onClick(): void }).onClick();
    expect(sent).toEqual([{ kind: 'refresh' }]);
  });

  it('shows on the leader page and the setup screen, and not on the view-only page', () => {
    const page = (role: Role) => text(renderToStaticMarkup(createElement(Page, { role, snapshot: SNAPSHOT, connected: true, send: () => {} })));
    expect(page('leader')).toContain('Refresh');
    expect(page('viewer')).not.toContain('Refresh');
    expect(setup(SNAPSHOT)).toContain('Refresh');
  });
});

describe('the Fade out button', () => {
  const page = (connected: boolean, snapshot: Partial<Snapshot>, role: Role = 'leader') =>
    renderToStaticMarkup(createElement(Page, { role, snapshot: { ...SNAPSHOT, ...snapshot }, connected, send: () => {} }));
  // The Fade out button's attributes on the leader page, or undefined when there is none.
  const fadeOut = (connected: boolean, snapshot: Partial<Snapshot>) =>
    [...page(connected, snapshot).matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find(([, , label = '']) => text(label) === 'Fade out')?.[1];

  it('is labelled Fade out', () => {
    expect(fadeOut(true, { playing: true })).toBeDefined();
  });

  // The server fades only while Live is connected and plays, and ignores a Fade out otherwise.
  it('is enabled only while the server and Live are connected and Live plays', () => {
    expect(fadeOut(true, { playing: true })).not.toMatch(/disabled/);
    expect(fadeOut(true, { playing: false })).toMatch(/disabled=""/);
    expect(fadeOut(false, { playing: true })).toMatch(/disabled=""/);
    expect(fadeOut(true, { playing: true, live: 'not-connected' })).toMatch(/disabled=""/);
  });

  it('is marked unavailable while it is disabled, and only then', () => {
    expect(fadeOut(true, { playing: true })).toMatch(/class="fade-out"/);
    expect(fadeOut(true, { playing: false })).toMatch(/class="fade-out unavailable"/);
  });

  it('sends a fade-out command when tapped', () => {
    const sent: Command[] = [];
    const button = FadeOutButton({ available: true, playing: true, fade: null, send: (command) => sent.push(command) });
    (button.props as { onClick(): void }).onClick();
    expect(sent).toEqual([{ kind: 'fade-out' }]);
  });

  // The button's label and attributes on the leader page.
  const fadeButton = (snapshot: Partial<Snapshot>) => {
    const [, attributes = '', label = ''] = /<button([^>]*class="fade-out[^"]*"[^>]*)>(.*?)<\/button>/.exec(page(true, snapshot)) ?? [];
    return { label: text(label), attributes };
  };

  it('reads Fade in while the music is silent, and is enabled', () => {
    const { label, attributes } = fadeButton({ playing: true, fade: 'silent' });
    expect(label).toBe('Fade in');
    expect(attributes).not.toMatch(/disabled/);
  });

  it('is disabled while the music steps out, and while it steps back in', () => {
    expect(fadeButton({ playing: true, fade: 'out' })).toEqual({ label: 'Fade out', attributes: expect.stringMatching(/disabled=""/) });
    expect(fadeButton({ playing: true, fade: 'in' })).toEqual({ label: 'Fade in', attributes: expect.stringMatching(/disabled=""/) });
  });

  it('sends a fade-in command when tapped while the music is silent', () => {
    const sent: Command[] = [];
    const button = FadeOutButton({ available: true, playing: true, fade: 'silent', send: (command) => sent.push(command) });
    (button.props as { onClick(): void }).onClick();
    expect(sent).toEqual([{ kind: 'fade-in' }]);
  });

  it("sits beside Stop in the leader's transport row, and not on the view-only page", () => {
    const transport = /<section class="transport"[^>]*>(.*?)<\/section>/.exec(page(true, { playing: true }))?.[1] ?? '';
    // The song has no Count Off, so the Count in after Fade out carries its reason, and Play from
    // start, Play, Previous song, Next song and Click come after it.
    expect(text(transport)).toBe('Stop Hold to stop Fade out Count in No Count Off Play from start Play Previous song Next song Click: On');
    expect(text(page(true, { playing: true }, 'viewer'))).not.toContain('Fade out');
  });
});

describe('the server connection', () => {
  const page = (role: Role, connected: boolean, snapshot: Snapshot = SNAPSHOT) =>
    renderToStaticMarkup(createElement(Page, { role, snapshot, connected, send: () => {} }));
  const buttons = (markup: string) =>
    [...markup.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes = '', label = '']) => ({
      label: text(label),
      disabled: /disabled=""/.test(attributes),
    }));

  it('says on every page that the server is out of reach while it is, and not once it is back', () => {
    for (const role of ['leader', 'viewer'] as const) {
      expect(text(page(role, false))).toContain('Reconnecting to the server.');
      expect(text(page(role, true))).not.toContain('Reconnecting to the server.');
    }
    expect(text(page('viewer', false, { ...SNAPSHOT, set: null }))).toContain('Reconnecting to the server.');
    expect(text(page('viewer', false, { ...SNAPSHOT, set: null, live: 'not-connected' }))).toContain('Reconnecting to the server.');
    expect(setup(SNAPSHOT)).not.toContain('Reconnecting to the server.');
    expect(text(renderToStaticMarkup(createElement(Setup, { snapshot: SNAPSHOT, connected: false })))).toContain('Reconnecting to the server.');
  });

  it("disables every one of the leader's controls while the server is out of reach", () => {
    const down = buttons(page('leader', false));
    expect(down.filter((button) => button.label === 'Setlist' || button.label === 'Timeline')).toEqual([
      { label: 'Setlist', disabled: false },
      { label: 'Timeline', disabled: false },
    ]);
    const serverControls = down.filter((button) => button.label !== 'Setlist' && button.label !== 'Timeline');
    expect(serverControls.map((button) => button.label)).toEqual(
      expect.arrayContaining(['Stop Hold to stop', 'Fade out', 'Previous', 'Loop', 'Next', 'Verse', 'Play from start', 'Play', 'Count in No Count Off', 'Previous song', 'Next song', 'Stop at end', 'Continue into next song', 'Refresh']),
    );
    expect(serverControls.filter((button) => !button.disabled)).toEqual([]);

    // Back in reach, only what Live's transport rules out stays disabled: Fade out while Live is
    // stopped, and Play and Refresh while it plays. Both Count in buttons, the transport row's and
    // the song heading's, stay disabled too, since the song has no Count Off. Both Play from start
    // buttons, the transport row's and the song heading's, are enabled whenever Live is connected,
    // since the playhead is in the song. Previous song and Next song stay disabled too, since a
    // one-song set has no song before or after.
    const disabledLabels = (snapshot: Snapshot) => buttons(page('leader', true, snapshot)).filter((button) => button.disabled).map((button) => button.label);
    expect(disabledLabels({ ...SNAPSHOT, playing: false })).toEqual(['Fade out', 'Count in No Count Off', 'Previous song', 'Next song', 'Count in No Count Off']);
    expect(disabledLabels({ ...SNAPSHOT, playing: true })).toEqual(['Count in No Count Off', 'Play', 'Previous song', 'Next song', 'Refresh', 'Count in No Count Off']);
  });

  it('disables Stop, Fade out, Play and Play from start while Live is not connected, and leaves the end toggles usable', () => {
    const lost = buttons(page('leader', true, { ...SNAPSHOT, live: 'not-connected', now: null, position: null }));
    const disabled = (label: string) => lost.find((button) => button.label === label)?.disabled;
    expect(disabled('Stop Hold to stop')).toBe(true);
    expect(disabled('Fade out')).toBe(true);
    expect(disabled('Play from start')).toBe(true);
    expect(disabled('Play')).toBe(true);
    expect(disabled('Stop at end')).toBe(false);
    expect(disabled('Continue into next song')).toBe(false);
  });

  it('marks the disabled controls as unavailable', () => {
    const marked = classes(page('leader', false)).filter((names) => names.includes('unavailable'));
    for (const name of ['stop', 'fade-out', 'section-control', 'jump-target', 'play-from-start', 'play', 'count-in', 'song-step', 'end-choice', 'refresh']) {
      expect(marked.some((names) => names.includes(name))).toBe(true);
    }
  });
});

describe('the producer page', () => {
  const page = (role: Role, snapshot: Snapshot | ProducerSnapshot) =>
    renderToStaticMarkup(createElement(Page, { role, snapshot, connected: true, send: () => {} }));
  const PRODUCER: ProducerSnapshot = { ...SNAPSHOT, connections: [], connectionProblems: [], devices: [], activeMessages: [] };
  const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(([, label = '']) => text(label));

  it('shows the Connections panel, which says no connections are configured', () => {
    const markup = page('producer', PRODUCER);

    expect(markup).toMatch(/<section[^>]*class="connections"/);
    expect(text(markup)).toContain('Connections No connections are configured.');
  });

  it('shows the Connections panel while Live has not reported a set', () => {
    expect(text(page('producer', { ...PRODUCER, set: null }))).toContain('No connections are configured.');
  });

  it("shows every leader control", () => {
    const leaderAll = buttons(page('leader', SNAPSHOT));
    // Clear offline is the Devices panel's, and the quick messages, Send and Clear messages are the
    // message panel's, the producer's own.
    const producerOnly = new Set<string>(['Clear offline', ...MESSAGE_PRESETS, 'Send', 'Clear messages']);
    const producerButtons = buttons(page('producer', PRODUCER)).filter((label) => !producerOnly.has(label));
    expect(leaderAll).toEqual(expect.arrayContaining(['Setlist', 'Timeline']));
    expect(producerButtons).not.toContain('Setlist');
    expect(producerButtons).not.toContain('Timeline');
    const leader = leaderAll.filter((label) => label !== 'Setlist' && label !== 'Timeline');

    expect(leader.length).toBeGreaterThan(0);
    expect(producerButtons).toEqual(leader);
  });

  it('shows no Connections panel on the leader page or the view-only page', () => {
    for (const role of ['leader', 'viewer'] as const) {
      expect(text(page(role, SNAPSHOT)), role).not.toContain('Connections');
    }
  });

  const ONLINE: Connection = {
    name: 'propresenter',
    label: 'ProPresenter',
    configured: true,
    problems: [],
    connection: 'online',
    arm: 'disarmed',
    pause: null,
    movedTo: null,
    check: { kind: 'matched', passText: 'Every song and section matches.', notes: [] },
    buttons: [],
    pick: null,
    state: [],
    list: [],
    listCurrent: null,
    indicator: null,
    lateness: { last: null, median: null, acted: null, actedMedian: null },
  };
  const WITH_BUTTONS: Connection = {
    ...ONLINE,
    buttons: [
      { id: 'clear', label: 'Clear slides' },
      { id: 'logo', label: 'Show logo' },
    ],
  };
  const NOT_CONFIGURED: Connection = {
    ...ONLINE,
    name: 'lights',
    label: 'Lights',
    configured: false,
    problems: ['The port must be a number.'],
    connection: 'offline',
    check: { kind: 'not-checked' },
  };
  const panel = (connections: Connection[], connected = true, send: (command: PageCommand) => void = () => {}, problems: string[] = [], setKnown = true) =>
    createElement(ConnectionsPanel, { connections, problems, connected, setKnown, send });
  const rowOf = (connection: Connection, connected = true) => renderToStaticMarkup(panel([connection], connected));
  // Each button's label and whether it is disabled, in document order.
  const rowButtons = (markup: string) =>
    [...markup.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes = '', label = '']) => ({
      label: text(label),
      disabled: attributes.includes('disabled'),
    }));

  it("shows a row per target with its label, its state, Arm, Disarm, Fire again and the target's own buttons", () => {
    const markup = page('producer', { ...PRODUCER, connections: [WITH_BUTTONS] });

    expect(text(markup)).toContain('ProPresenter Online Disarmed Arm Disarm Fire again Clear slides Show logo');
    expect(text(markup)).not.toContain('No connections are configured.');
  });

  it("shows the target's read-only state after its check, as plain lines, and nothing when it has none", () => {
    const markup = rowOf({ ...WITH_BUTTONS, state: ['Cue 12', 'Look 3'] });

    expect(text(markup)).toContain('Show logo Every song and section matches. Cue 12 Look 3');
    expect(rowButtons(markup).map(({ label }) => label)).toEqual(['Arm', 'Disarm', 'Fire again', 'Clear slides', 'Show logo']);
    expect(rowOf(ONLINE)).not.toContain('connection-state');
  });

  it("shows the target's read-only list under its state lines, such as the cue list under the live cue, and nothing when it has none", () => {
    const markup = rowOf({ ...ONLINE, state: ['Live cue 6: Verse 1'], list: ['Cue 5: Count Off', 'Cue 6: Verse 1'] });

    expect(text(markup)).toContain('Every song and section matches. Live cue 6: Verse 1 Cue 5: Count Off Cue 6: Verse 1');
    expect(markup).toContain('<ul class="connection-state"><li>Live cue 6: Verse 1</li></ul><ul class="connection-state-list"><li>Cue 5: Count Off</li><li>Cue 6: Verse 1</li></ul>');
    expect(rowOf({ ...ONLINE, state: ['Live cue 6'] })).not.toContain('connection-state-list');
    const listAlone = rowOf({ ...ONLINE, list: ['Cue list 2 has no cues.'] });
    expect(listAlone).toContain('<ul class="connection-state-list"><li>Cue list 2 has no cues.</li></ul>');
    expect(listAlone).not.toContain('class="connection-state"');
  });

  it("shows what the target puts in the row's top bar, such as the ATEM's recording count, and nothing when it puts nothing", () => {
    expect(text(rowOf({ ...ONLINE, indicator: 'Recording 12:34' }))).toContain('ProPresenter Online Disarmed Recording 12:34 Arm');
    expect(rowOf(ONLINE)).not.toContain('connection-indicator');
  });

  it('greys a button the target marks disabled, a held one included, and leaves the rest enabled', () => {
    const markup = rowOf({ ...ONLINE, buttons: [{ id: 'start', label: 'Start recording' }, { id: 'stop', label: 'Stop recording', hold: true, disabled: true }, { id: 'clear', label: 'Clear slides', disabled: true }] });

    expect(rowButtons(markup).slice(3)).toEqual([
      { label: 'Start recording', disabled: false },
      { label: 'Stop recording Hold to stop', disabled: true },
      { label: 'Clear slides', disabled: true },
    ]);
  });

  it("marks the list line the target names as current, such as the live cue's, and no line when it names none", () => {
    const list = ['Cue 5: Count Off', 'Cue 6: Verse 1', 'Cue 7: Chorus'];
    const markup = rowOf({ ...ONLINE, state: ['Live cue 6: Verse 1'], list, listCurrent: 1 });

    expect(markup).toContain('<ul class="connection-state-list"><li>Cue 5: Count Off</li><li class="current" aria-current="true">Cue 6: Verse 1</li><li>Cue 7: Chorus</li></ul>');
    expect(markup.match(/aria-current/g)).toHaveLength(1);
    const unmarked = rowOf({ ...ONLINE, list, listCurrent: null });
    expect(unmarked).not.toContain('aria-current');
    expect(unmarked).not.toContain('class="current"');
  });

  it('shows how late the cues reach the target once one is measured, and how late it acted once it reports it', () => {
    const late = (lateness: Partial<Connection['lateness']>) => rowOf({ ...ONLINE, state: ['Cue 12'], lateness: { ...ONLINE.lateness, ...lateness } });

    expect(text(late({ last: 250.4, median: 239.6 }))).toContain('Cue 12 Late 250 ms, median 240 ms');
    expect(late({ last: 250, median: 240 })).not.toContain('Acted on');
    expect(text(late({ last: 250, median: 240, acted: 370, actedMedian: 360.5 }))).toContain('Late 250 ms, median 240 ms Acted on 370 ms, median 361 ms');
    expect(late({ last: 250, median: 240 })).toContain('connection-lateness');
    expect(rowOf(ONLINE)).not.toContain('connection-lateness');
    expect(text(rowOf(ONLINE))).not.toContain('Late');
  });

  it('enables only the arm button that would change the arm state', () => {
    expect(rowButtons(rowOf(ONLINE))).toEqual([
      { label: 'Arm', disabled: false },
      { label: 'Disarm', disabled: true },
      { label: 'Fire again', disabled: false },
    ]);
    expect(text(rowOf({ ...ONLINE, arm: 'armed' }))).toContain('Armed');
    expect(rowButtons(rowOf({ ...ONLINE, arm: 'armed' }))).toEqual([
      { label: 'Arm', disabled: true },
      { label: 'Disarm', disabled: false },
      { label: 'Fire again', disabled: false },
    ]);
  });

  it("enables Fire again and the target's own buttons on an online row, whatever its arm state", () => {
    const rows: Connection[] = [WITH_BUTTONS, { ...WITH_BUTTONS, arm: 'armed' }, { ...WITH_BUTTONS, arm: 'paused', pause: 'by-hand' }];
    for (const row of rows) {
      expect(rowButtons(rowOf(row)).slice(2), row.arm).toEqual([
        { label: 'Fire again', disabled: false },
        { label: 'Clear slides', disabled: false },
        { label: 'Show logo', disabled: false },
      ]);
    }
  });

  it("disables Fire again and the target's own buttons on an offline row, and while the page is not connected", () => {
    const disabled = (markup: string) => rowButtons(markup).slice(2).map(({ disabled }) => disabled);

    expect(disabled(rowOf({ ...WITH_BUTTONS, connection: 'offline', arm: 'armed' }))).toEqual([true, true, true]);
    expect(disabled(rowOf(WITH_BUTTONS, false))).toEqual([true, true, true]);
    expect(rowOf({ ...WITH_BUTTONS, connection: 'offline' })).toMatch(/class="connection-button unavailable" disabled="">Fire again</);
  });

  it('shows a paused row with its reason, and enables both Arm and Disarm on it', () => {
    const byHand: Connection = { ...ONLINE, arm: 'paused', pause: 'by-hand' };
    const byFade: Connection = { ...ONLINE, arm: 'paused', pause: 'fade-out' };
    const moved: Connection = { ...ONLINE, arm: 'paused', pause: 'moved', movedTo: 'Facetime' };

    expect(text(rowOf(byHand))).toContain('ProPresenter Online Paused by hand Arm Disarm Fire again');
    expect(text(rowOf(byFade))).toContain('ProPresenter Online Paused by Fade out Arm Disarm Fire again');
    expect(text(rowOf(moved))).toContain('ProPresenter Online Paused: moved to Facetime Arm Disarm Fire again');
    for (const row of [byHand, byFade, moved]) {
      expect(rowButtons(rowOf(row))).toEqual([
        { label: 'Arm', disabled: false },
        { label: 'Disarm', disabled: false },
        { label: 'Fire again', disabled: false },
      ]);
      expect(rowButtons(rowOf(row, false)).map(({ disabled }) => disabled)).toEqual([true, true, true]);
    }
  });

  it('disables every button while the page is not connected', () => {
    expect(rowButtons(rowOf(ONLINE, false)).map(({ disabled }) => disabled)).toEqual([true, true, true]);
  });

  it("sends Arm, Disarm and Fire again by the target name, and each of its own buttons by the button's id", () => {
    const sent: PageCommand[] = [];
    const element = panel([WITH_BUTTONS], true, (command) => sent.push(command));
    // The panel's buttons, found in the rendered tree without a browser.
    const buttonsIn = (node: unknown): { props: { children: unknown; onClick?: () => void } }[] => {
      if (!node || typeof node !== 'object') return [];
      if (Array.isArray(node)) return node.flatMap(buttonsIn);
      const { type, props } = node as { type: unknown; props: { children?: unknown } };
      if (typeof type === 'function') return buttonsIn((type as (props: unknown) => unknown)(props));
      return type === 'button' ? [node as { props: { children: unknown; onClick?: () => void } }] : buttonsIn(props?.children);
    };

    for (const button of buttonsIn(element)) button.props.onClick?.();

    expect(sent).toEqual([
      { kind: 'arm', target: 'propresenter' },
      { kind: 'disarm', target: 'propresenter' },
      { kind: 'fire-again', target: 'propresenter' },
      { kind: 'run-button', target: 'propresenter', button: 'clear' },
      { kind: 'run-button', target: 'propresenter', button: 'logo' },
    ]);
  });

  const PLAYLISTS = [
    { id: 'p1', label: 'October 25' },
    { id: 'p2', label: 'October 11' },
  ];
  const WITH_PICK: Connection = { ...ONLINE, pick: { label: 'Playlist', options: PLAYLISTS, picked: null } };
  const PICKED: Connection = { ...ONLINE, pick: { label: 'Playlist', options: PLAYLISTS, picked: PLAYLISTS[1]! } };
  // The row's select: its label, whether it is disabled, its options' labels and the one selected.
  const selectOf = (markup: string) => {
    const select = /<label class="connection-pick"><span class="connection-pick-label">([^<]*)<\/span><select([^>]*)>(.*?)<\/select><\/label>/.exec(markup);
    if (!select) return null;
    const [, label = '', attributes = '', inner = ''] = select;
    const options = [...inner.matchAll(/<option([^>]*)>([^<]*)<\/option>/g)];
    return {
      label,
      disabled: attributes.includes('disabled'),
      options: options.map(([, , text = '']) => text),
      selected: options.filter(([, optionAttributes = '']) => optionAttributes.includes('selected')).map(([, , text = '']) => text),
    };
  };

  it("shows a row's pick as a labelled select of what it offers, after its buttons, with a line naming the pick", () => {
    const picked = rowOf(PICKED);

    expect(selectOf(picked)).toEqual({ label: 'Playlist', disabled: false, options: ['Pick a playlist', 'October 25', 'October 11'], selected: ['October 11'] });
    expect(text(picked)).toContain('Fire again Playlist Pick a playlist October 25 October 11 Playlist: October 11 Every song and section matches.');
  });

  it('says no playlist is picked while none is, with the select on its prompt', () => {
    const none = rowOf(WITH_PICK);

    expect(selectOf(none)?.selected).toEqual(['Pick a playlist']);
    expect(text(none)).toContain('No playlist picked');
  });

  it('shows no select on a row that offers no pick', () => {
    expect(selectOf(rowOf(ONLINE))).toBeNull();
    expect(rowOf(ONLINE)).not.toContain('connection-pick');
  });

  it('disables the select on an offline row and while the page is not connected, and keeps showing the pick', () => {
    expect(selectOf(rowOf({ ...PICKED, connection: 'offline' }))?.disabled).toBe(true);
    expect(selectOf(rowOf(PICKED, false))?.disabled).toBe(true);
    expect(text(rowOf({ ...PICKED, connection: 'offline' }))).toContain('Playlist: October 11');
  });

  it('disables the select while no set is known, and says why in place of naming the pick', () => {
    const markup = renderToStaticMarkup(panel([WITH_PICK], true, () => {}, [], false));

    expect(selectOf(markup)?.disabled).toBe(true);
    expect(text(markup)).toContain('No playlist can be picked until the set is read from Live.');
    expect(text(markup)).not.toContain('No playlist picked');
  });

  it("disables the select on the producer page while the server has read no set from Live, and enables it once one is", () => {
    const producerPage = (set: ProducerSnapshot['set']) =>
      renderToStaticMarkup(createElement(Page, { role: 'producer', snapshot: { ...SNAPSHOT, set, connections: [WITH_PICK], connectionProblems: [], devices: [], activeMessages: [] }, connected: true, send: () => {} }));

    expect(selectOf(producerPage(null))?.disabled).toBe(true);
    expect(selectOf(producerPage(SNAPSHOT.set))?.disabled).toBe(false);
  });

  // Chooses on the row's select, and returns what the page sent. The select is found in the rendered tree
  // without a browser, inside a render of its own, since the pick keeps state.
  type PickSelect = { props: { onChange?: (event: { target: { value: string } }) => void } };
  const choose = (row: Connection, choice: string) => {
    const sent: PageCommand[] = [];
    const selectsIn = (node: unknown): PickSelect[] => {
      if (!node || typeof node !== 'object') return [];
      if (Array.isArray(node)) return node.flatMap(selectsIn);
      const { type, props } = node as { type: unknown; props: { children?: unknown } };
      if (typeof type === 'function') return selectsIn((type as (props: unknown) => unknown)(props));
      return type === 'select' ? [node as PickSelect] : selectsIn(props?.children);
    };
    let selects: PickSelect[] = [];
    const Probe = () => {
      selects = selectsIn(panel([row], true, (command) => sent.push(command)));
      return null;
    };
    renderToStaticMarkup(createElement(Probe));
    expect(selects).toHaveLength(1);
    selects[0]?.props.onChange?.({ target: { value: choice } });
    return sent;
  };

  it('sends the pick by the target name and the choice id when the producer chooses one', () => {
    expect(choose(WITH_PICK, 'p2')).toEqual([{ kind: 'pick', target: 'propresenter', choice: 'p2' }]);
  });

  // A pick that does not depend on the set, such as the lights' Mac, on an offline row.
  const MACS = [
    { id: 'iMac', label: 'iMac' },
    { id: 'Production Mac', label: 'Production Mac' },
  ];
  const LIGHTS_PICK: Connection = { ...ONLINE, name: 'eos', label: 'Lights', connection: 'offline', check: { kind: 'not-checked' }, pick: { label: 'Mac', options: MACS, picked: MACS[0]!, anyTime: true } };

  it('enables the select of a pick that does not depend on the set on an offline row and while no set is known, names the pick, and disables it while the page is not connected', () => {
    const markup = renderToStaticMarkup(panel([LIGHTS_PICK], true, () => {}, [], false));

    expect(selectOf(markup)).toEqual({ label: 'Mac', disabled: false, options: ['Pick a mac', 'iMac', 'Production Mac'], selected: ['iMac'] });
    expect(text(markup)).toContain('Mac: iMac');
    expect(text(markup)).not.toContain('until the set is read from Live');
    expect(selectOf(rowOf(LIGHTS_PICK, false))?.disabled).toBe(true);
  });

  // A pick whose choices carry the question the row asks before it sends one, as the lights' Macs do. What the
  // buttons, Escape and the focus do is in e2e/lights-failover.spec.ts, since only a browser can press them.
  const MOVE = 'Move the lights to Production Mac? Move the Gadget II and open the show file there first.';
  const ASKING_PICK = {
    label: 'Mac',
    options: [
      { id: 'iMac', label: 'iMac', question: 'Move the lights to iMac? Move the Gadget II and open the show file there first.' },
      { id: 'Production Mac', label: 'Production Mac', question: MOVE },
    ],
    picked: { id: 'iMac', label: 'iMac' },
    anyTime: true,
  };

  it('asks before it sends a choice that carries a question, and sends any other choice at once', () => {
    expect(onChoice(ASKING_PICK.options, 'Production Mac')).toBe('ask');
    expect(onChoice(WITH_PICK.pick!.options, 'p2')).toBe('send');
    expect(onChoice(ASKING_PICK.options, '')).toBe('nothing');
    expect(choose({ ...LIGHTS_PICK, pick: ASKING_PICK }, 'Production Mac')).toEqual([]);
    expect(choose(LIGHTS_PICK, 'Production Mac')).toEqual([{ kind: 'pick', target: 'eos', choice: 'Production Mac' }]);
  });

  it("shows the question in the server's words while there is something to ask, and none once the choice is gone or picked", () => {
    expect(openQuestion(ASKING_PICK, null)).toBeNull();
    expect(openQuestion(ASKING_PICK, 'Production Mac')).toBe(MOVE);
    const reworded = { ...ASKING_PICK, options: [{ id: 'Production Mac', label: 'Production Mac', question: 'Move them?' }] };
    expect(openQuestion(reworded, 'Production Mac')).toBe('Move them?');
    expect(openQuestion({ ...ASKING_PICK, options: ASKING_PICK.options.slice(0, 1) }, 'Production Mac')).toBeNull();
    expect(openQuestion({ ...ASKING_PICK, picked: { id: 'Production Mac', label: 'Production Mac' } }, 'Production Mac')).toBeNull();
  });

  it('names the question for a screen reader, and turns Move the lights off, never Cancel, while the pick cannot be made', () => {
    const question = (enabled: boolean) =>
      renderToStaticMarkup(
        createElement(PickQuestion, { asking: { choice: 'Production Mac' }, question: MOVE, enabled, select: { current: null }, onConfirm: () => {}, onCancel: () => {} }),
      );
    const [, id] = /role="dialog" aria-labelledby="([^"]+)"/.exec(question(true)) ?? [];
    expect(question(true)).toContain(`<p id="${id}" class="connection-question-text">${MOVE}</p>`);
    expect(rowButtons(question(true))).toEqual([
      { label: 'Cancel', disabled: false },
      { label: 'Move the lights', disabled: false },
    ]);
    expect(rowButtons(question(false))).toEqual([
      { label: 'Cancel', disabled: false },
      { label: 'Move the lights', disabled: true },
    ]);
  });

  it('shows a row paused by a pick that moved it to another device, naming the device, with Arm to follow the set', () => {
    const switched: Connection = { ...ONLINE, name: 'eos', label: 'Lights', arm: 'paused', pause: 'switched', movedTo: 'Production Mac' };

    expect(text(rowOf(switched))).toContain('Lights Online Paused: moved to Production Mac. Arm to follow the set. Arm Disarm Fire again');
    expect(text(rowOf({ ...switched, movedTo: null }))).toContain('Lights Online Paused: moved. Arm to follow the set. Arm Disarm Fire again');
  });

  it("shows each row's pre-service check", () => {
    expect(text(rowOf(ONLINE))).toContain('Every song and section matches.');
    expect(text(rowOf({ ...ONLINE, connection: 'offline', check: { kind: 'not-checked' } }))).toContain('Not checked.');

    const markup = rowOf({ ...ONLINE, check: { kind: 'unmatched', names: ['Chorus', 'Bridge 2'], problems: [], notes: [] } });
    expect(text(markup)).toContain('Cannot match: Chorus Bridge 2');
    expect(text(markup)).not.toContain('Every song and section matches.');
    expect(text(markup)).not.toContain('Problems:');
    expect(markup).not.toContain('check-problem');
    expect([...markup.matchAll(/<li class="check-unmatched-name">([^<]*)<\/li>/g)].map(([, name]) => name)).toEqual(['Chorus', 'Bridge 2']);
    expect(markup).not.toContain('check-problems');
  });

  it("shows a matched row's pass text as its check carries it, not another target's", () => {
    const markup = rowOf({ ...ONLINE, name: 'eos', label: 'Lights', check: { kind: 'matched', passText: 'Every song has a cue.', notes: [] } });

    expect(text(markup)).toContain('Every song has a cue.');
    expect(text(markup)).not.toContain('Every song and section matches.');
  });

  it("shows a row's check problems that are not a failed match apart from the names it cannot match, never under Cannot match:", () => {
    const markup = rowOf({
      ...ONLINE,
      check: { kind: 'unmatched', names: ['Great Are You Lord: no cue Tag'], problems: ['Goodness of God: cue 11 never fires, cue 3 has the same label'], notes: [] },
    });
    expect(problemLines(markup)).toEqual(['Goodness of God: cue 11 never fires, cue 3 has the same label']);
    expect(unmatchedNames(markup)).toEqual(['Great Are You Lord: no cue Tag']);
    const [before, after] = text(markup).split('Cannot match:');
    expect(before).toContain('Goodness of God: cue 11 never fires, cue 3 has the same label');
    expect(after).not.toContain('never fires');
    expect(after).toContain('Great Are You Lord: no cue Tag');

    const missing = rowOf({ ...ONLINE, check: { kind: 'unmatched', names: [], problems: ['Cue list 2 is not in the show file, or holds no cues.'], notes: [] } });
    expect(problemLines(missing)).toEqual(['Cue list 2 is not in the show file, or holds no cues.']);
    expect(text(missing)).toContain('Cue list 2 is not in the show file, or holds no cues.');
    expect(text(missing)).not.toContain('Cannot match:');
    expect(text(missing)).not.toContain('Every song and section matches.');
    expect(missing).not.toContain('check-unmatched');
  });

  it("shows a row's own problems under Problems:, apart from and before the songs and sections it cannot match", () => {
    const problemLines = (markup: string) => [...markup.matchAll(/<li class="check-problem">([^<]*)<\/li>/g)].map(([, line]) => line);
    const matchLines = (markup: string) => [...markup.matchAll(/<li class="check-unmatched-name">([^<]*)<\/li>/g)].map(([, line]) => line);

    const mixed = rowOf({ ...ONLINE, check: { kind: 'unmatched', names: ['There Is Freedom: no presentation or playlist item of its name'], problems: ['House of the Lord: not authorized in ProPresenter'], notes: [] } });
    expect(text(mixed)).toContain('Problems: House of the Lord: not authorized in ProPresenter Cannot match: There Is Freedom: no presentation or playlist item of its name');
    expect(problemLines(mixed)).toEqual(['House of the Lord: not authorized in ProPresenter']);
    expect(matchLines(mixed)).toEqual(['There Is Freedom: no presentation or playlist item of its name']);

    for (const problem of ['no playlist picked', 'Gone Playlist: could not be read from ProPresenter']) {
      const markup = rowOf({ ...ONLINE, check: { kind: 'unmatched', names: [], problems: [problem], notes: [] } });
      expect(text(markup)).toContain(`Problems: ${problem}`);
      expect(problemLines(markup)).toEqual([problem]);
      expect(matchLines(markup)).toEqual([]);
      expect(text(markup)).not.toContain('Cannot match:');
      expect(text(markup)).not.toContain('Every song and section matches.');
    }
  });

  it("shows a row's notes under Notes:, after what it cannot match, and a check with notes alone as matched", () => {
    const noteLines = (markup: string) => [...markup.matchAll(/<li class="check-note">([^<]*)<\/li>/g)].map(([, line]) => line);
    const notes = ['Holy Forever: 3 sections Chorus 1, 1 group', 'Holy Forever: Verse 1 has 4 slides in 2 bars, changed on beats'];

    const matchedWithNotes = rowOf({ ...ONLINE, check: { kind: 'matched', passText: 'Every song and section matches.', notes } });
    expect(text(matchedWithNotes)).toContain(`Every song and section matches. Notes: ${notes.join(' ')}`);
    expect(text(matchedWithNotes)).not.toContain('Cannot match:');
    expect(noteLines(matchedWithNotes)).toEqual(notes);

    const unmatchedWithNotes = rowOf({ ...ONLINE, check: { kind: 'unmatched', names: ['No Such Song: no presentation or playlist item of its name'], problems: [], notes } });
    expect(text(unmatchedWithNotes)).toContain(`Cannot match: No Such Song: no presentation or playlist item of its name Notes: ${notes.join(' ')}`);
    expect(noteLines(unmatchedWithNotes)).toEqual(notes);
    expect([...unmatchedWithNotes.matchAll(/<li class="check-unmatched-name">([^<]*)<\/li>/g)].map(([, line]) => line)).toEqual(['No Such Song: no presentation or playlist item of its name']);

    for (const markup of [rowOf(ONLINE), rowOf({ ...ONLINE, check: { kind: 'unmatched', names: ['Chorus'], problems: [], notes: [] } })]) {
      expect(text(markup)).not.toContain('Notes:');
      expect(markup).not.toContain('check-notes');
    }
  });

  it("shows a row's device check: its notes, and its problems as the check's problem lines", () => {
    const device = (problems: string[]) => rowOf({ ...ONLINE, name: 'atem', label: 'ATEM', check: { kind: 'device', problems, notes: ['Model: ATEM Mini, firmware 8.1.1.'] } });

    const good = device([]);
    expect(text(good)).toContain('Model: ATEM Mini, firmware 8.1.1.');
    expect(problemLines(good)).toEqual([]);
    expect(good).not.toContain('check-problems');

    const missing = device(['Pro is input 7, which this ATEM does not have.', 'Camera is input 9, which this ATEM does not have.']);
    expect(text(missing)).toContain('Model: ATEM Mini, firmware 8.1.1. Pro is input 7, which this ATEM does not have. Camera is input 9, which this ATEM does not have.');
    expect(problemLines(missing)).toEqual(['Pro is input 7, which this ATEM does not have.', 'Camera is input 9, which this ATEM does not have.']);
    for (const markup of [good, missing]) {
      expect(text(markup)).not.toContain('Every song and section matches.');
      expect(text(markup)).not.toContain('Cannot match:');
      expect(text(markup)).not.toContain('Not checked.');
    }
  });

  it("shows a configured row's reported problem after its buttons and before its check, and no problem list when it has none", () => {
    const PROBLEM = 'The ATEM could not connect: Could not start the socket process.';
    const markup = rowOf({ ...WITH_BUTTONS, name: 'atem', label: 'ATEM', connection: 'offline', check: { kind: 'not-checked' }, problems: [PROBLEM] });

    expect(text(markup)).toBe(`Connections ATEM Offline Disarmed Arm Disarm Fire again Clear slides Show logo ${PROBLEM} Not checked.`);
    expect([...markup.matchAll(/<li class="connection-problem">([^<]*)<\/li>/g)].map(([, problem]) => problem)).toEqual([PROBLEM]);
    expect(rowOf(ONLINE)).not.toContain('connection-problems');
  });

  const rowClasses = (connection: Connection) => classes(rowOf(connection)).find((names) => names.includes('connection')) ?? [];

  it('shows a target the config disabled as not configured, with its problem and no Arm or Disarm', () => {
    const markup = rowOf(NOT_CONFIGURED);

    expect(text(markup)).toBe('Connections Lights Not configured The port must be a number.');
    expect(rowButtons(markup)).toEqual([]);
    expect(rowClasses(NOT_CONFIGURED)).toEqual(['connection', 'not-configured']);
  });

  it("shows the config file's own problem in place of the empty list", () => {
    const markup = renderToStaticMarkup(panel([], true, () => {}, ['The connections config file is not valid JSON.']));

    expect(text(markup)).toBe('Connections The connections config file is not valid JSON.');
  });

  it("passes the producer snapshot's config problems to the panel", () => {
    const markup = page('producer', { ...PRODUCER, connectionProblems: ['The connections config file is not valid JSON.'] });

    expect(text(markup)).toContain('Connections The connections config file is not valid JSON.');
    expect(text(markup)).not.toContain('No connections are configured.');
  });
});

describe('the page role', () => {
  it('gives the leader page, on the leader socket for its secret, with or without a trailing slash', () => {
    expect(pageRole('/leader/abc')).toEqual({ role: 'leader', socketPath: '/ws/leader/abc' });
    expect(pageRole('/leader/abc/')).toEqual({ role: 'leader', socketPath: '/ws/leader/abc' });
  });

  it('gives the producer page, on the producer socket for its secret, with or without a trailing slash', () => {
    expect(pageRole('/producer/abc')).toEqual({ role: 'producer', socketPath: '/ws/producer/abc' });
    expect(pageRole('/producer/abc/')).toEqual({ role: 'producer', socketPath: '/ws/producer/abc' });
  });

  it('gives the view-only page on every other path, the leader and producer paths with no secret included', () => {
    for (const path of ['/', '/leader', '/leader/', '/leaderboard', '/leader/abc/def', '/setup', '/producer', '/producer/', '/producers', '/producer/abc/def']) {
      expect(pageRole(path), path).toEqual({ role: 'viewer', socketPath: '/ws' });
    }
  });

  it('builds the leader page and its socket from the secret', () => {
    expect(leaderPagePath('abc')).toBe('/leader/abc');
    expect(leaderSocketPath('abc')).toBe('/ws/leader/abc');
  });

  it('builds the producer page and its socket from the secret', () => {
    expect(producerPagePath('abc')).toBe('/producer/abc');
    expect(producerSocketPath('abc')).toBe('/ws/producer/abc');
  });

  it('lets the leader and the producer control Live, and never a viewer', () => {
    expect(controls('leader')).toBe(true);
    expect(controls('producer')).toBe(true);
    expect(controls('viewer')).toBe(false);
  });
});

// A set for the chart view: song 1 repeats its Verse and its Chorus, with a one-bar Tag before its
// End, in 4/4 by its locators. Song 2 follows it.
const CHART_SET: SetList = {
  songs: [
    {
      number: 1,
      title: 'Build My Life',
      sections: [
        { name: 'Count Off', time: 0, end: 8, cue: 0 },
        { name: 'Verse', time: 8, end: 24, cue: 1 },
        { name: 'Chorus', time: 24, end: 56, cue: 2 },
        { name: 'Verse', time: 56, end: 72, cue: 3 },
        { name: 'Chorus', time: 72, end: 104, cue: 4 },
        { name: 'Tag', time: 104, end: 108, cue: 5 },
      ],
      end: 108,
      endCue: 6,
    },
    {
      number: 2,
      title: 'Goodness of God',
      sections: [{ name: 'Intro', time: 112, end: 128, cue: 7 }],
      end: 128,
      endCue: 8,
    },
  ],
  warnings: [],
};
// The playhead in song 1's second Chorus. Live counts it in its own signature, 16 bars where the
// locators make 8 bars of 4/4, so the current block shows Live's count.
const SECOND_CHORUS: Snapshot['now'] = { song: 1, section: 4, next: 5, bar: 3, bars: 16, fraction: 0.125 };
const CHART_SNAPSHOT: Snapshot = { ...SNAPSHOT, set: CHART_SET, now: SECOND_CHORUS, endToggles: { 1: 'stop', 2: 'stop' } };

describe('the part picker', () => {
  const page = (role: Role, part?: Part | null, snapshot: Snapshot | ProducerSnapshot = CHART_SNAPSHOT) =>
    renderToStaticMarkup(createElement(Page, { role, snapshot, connected: true, send: () => {}, part, onPart: () => {} }));
  const picker = (markup: string) => /<label class="part-picker">.*?<\/label>/.exec(markup)?.[0];
  const options = (markup: string) => [...(picker(markup) ?? '').matchAll(/<option value="([^"]*)"( selected="")?>([^<]*)<\/option>/g)].map(([, value, selected, label]) => ({ value, selected: !!selected, label }));

  it('is a select labelled Part on the view-only page, first on the page, with No part and then each part', () => {
    const markup = page('viewer', null);
    expect(markup).toMatch(/^<main><label class="part-picker">/);
    expect(text(picker(markup) ?? '')).toMatch(/^Part /);
    expect(options(markup).map(({ label }) => label)).toEqual(['No part', 'Keys', 'Guitar', 'Bass', 'Vocals', 'Drums']);
    expect(options(markup).map(({ label }) => label).slice(1)).toEqual([...PARTS]);
  });

  it('shows the part picked, or No part', () => {
    expect(options(page('viewer', null)).filter(({ selected }) => selected).map(({ label }) => label)).toEqual(['No part']);
    expect(options(page('viewer')).filter(({ selected }) => selected).map(({ label }) => label)).toEqual(['No part']);
    for (const part of PARTS) {
      expect(options(page('viewer', part)).filter(({ selected }) => selected).map(({ label }) => label)).toEqual([part]);
    }
  });

  it('is on the view-only page before the set is known, and while Live is not connected', () => {
    expect(picker(page('viewer', 'Keys', { ...CHART_SNAPSHOT, set: null }))).toBeDefined();
    expect(picker(page('viewer', 'Keys', { ...CHART_SNAPSHOT, live: 'not-connected' }))).toBeDefined();
  });

  it('is not on the leader page or the producer page, which stay as they are with or without a part', () => {
    const producer: ProducerSnapshot = { ...CHART_SNAPSHOT, connections: [], connectionProblems: [], devices: [], activeMessages: [] };
    for (const [role, snapshot] of [
      ['leader', CHART_SNAPSHOT],
      ['producer', producer],
    ] as const) {
      expect(picker(page(role, 'Keys', snapshot))).toBeUndefined();
      expect(page(role, 'Keys', snapshot)).toBe(page(role, undefined, snapshot));
      expect(page(role, 'Keys', snapshot)).not.toContain('chart');
    }
  });

  it('leaves the view-only page as it is below the picker with no part', () => {
    const markup = page('viewer', null);
    const below = markup.replace(picker(markup) ?? '', '');
    expect(page('viewer').replace(picker(page('viewer')) ?? '', '')).toBe(below);
    expect(below).toContain('class="now-playing"');
    expect(classes(below).flat().filter((name) => name === 'song')).toHaveLength(2);
    expect(below).not.toContain('chart');
  });

  it('adds no button to the view-only page, with or without a part', () => {
    for (const part of [null, ...PARTS]) expect(page('viewer', part)).not.toContain('<button');
  });
});

describe('the chart view', () => {
  const page = (part: Part | null, snapshot: Partial<Snapshot> = {}, connected = true) =>
    renderToStaticMarkup(createElement(Page, { role: 'viewer', snapshot: { ...CHART_SNAPSHOT, ...snapshot }, connected, send: () => {}, part, onPart: () => {} }));

  it('replaces the setlist with the chart view and pinned strip when a part is picked, keeping offline status', () => {
    const markup = page('Keys');
    expect(markup).toContain('class="chart-strip"');
    expect(markup).toContain('<h2 class="chart-song">Build My Life</h2>');
    expect(markup).not.toContain('now-playing');
    expect(page(null)).not.toContain('chart-strip');
    expect(text(page('Keys', {}, false))).toContain('Reconnecting to the server.');
    expect(text(page('Keys', { live: 'not-connected', now: null }))).toContain('Live not connected');
  });
});

describe("the current section's stylesheet", () => {
  const stylesheet = readStylesheet(resolve(import.meta.dirname, '../web/src/styles.css'));
  const main: Element[] = [{ tag: 'html' }, { tag: 'body' }, { tag: 'div' }, { tag: 'main' }];
  const row = (classes: string[]): Element[] => [...main, { tag: 'section', classes: ['song'] }, { tag: 'ol', classes: ['sections'] }, { tag: 'li', classes }];
  const block: Element[] = [...main, { tag: 'section', classes: ['chart'] }, { tag: 'ol', classes: ['chart-blocks'] }, { tag: 'li', classes: ['chart-block', 'current'] }];
  const lines: Element = { tag: 'div', classes: ['chart-lines'] };
  // A rule's own `inherit` takes the parent's colour.
  const color = (path: Element[]): string => {
    const found = stylesheet.inherited(path, 'color');
    return found === 'inherit' ? color(path.slice(0, -1)) : found;
  };

  // WCAG 2.1 AA asks 4.5:1 of normal text, and each of these is normal text by its size or weight.
  it.each<{ name: string; surface: Element[]; inside?: Element[] }>([
    { name: 'the setlist row', surface: row(['current']) },
    { name: 'the setlist row of a skipped section a leader called back', surface: row(['current', 'skipped']) },
    { name: "the chart block's lyrics", surface: block, inside: [lines, { tag: 'p', classes: ['chart-line'] }, { tag: 'span', classes: ['chart-lyric'] }] },
    { name: "the chart block's bar count", surface: block, inside: [{ tag: 'span', classes: ['chart-block-bars'] }] },
    { name: "the chart block's notes", surface: block, inside: [lines, { tag: 'p', classes: ['chart-note'] }] },
  ])('keeps $name at 4.5:1 or more on the highlight', ({ surface, inside = [] }) => {
    expect(contrast(color([...surface, ...inside]), stylesheet.value(surface, 'background')!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the Auto-Lock tip', () => {
  const page = (tip: boolean | undefined, part: Part | null, role: Role = 'viewer', snapshot: Snapshot | ProducerSnapshot = CHART_SNAPSHOT) =>
    renderToStaticMarkup(createElement(Page, { role, snapshot, connected: true, send: () => {}, part, onPart: () => {}, tip, onTipShown: () => {} }));
  // As the markup escapes it.
  const TIP = `<p class="auto-lock-tip">${AUTO_LOCK_TIP.replace('&', '&amp;')}</p>`;

  it('tells the band member to set Auto-Lock to Never for the service, and Android its longest Screen timeout', () => {
    expect(AUTO_LOCK_TIP).toBe('Tip: set Auto-Lock to Never for the service (Settings, Display & Brightness, Auto-Lock), so the screen does not lock mid-song. On Android, set Screen timeout to its longest.');
    expect(AUTO_LOCK_TIP).not.toContain('\u2014');
  });

  it('shows on the chart page right after the Font size select', () => {
    const markup = page(true, 'Keys');
    expect(markup).toMatch(/<label class="font-size-picker">.*?<\/label><p class="auto-lock-tip">/);
    expect(markup.replace(TIP, '')).toBe(page(false, 'Keys'));
  });

  it('shows on the view-only page with no part right after the Part select, with a set and before one is known', () => {
    for (const snapshot of [CHART_SNAPSHOT, { ...CHART_SNAPSHOT, set: null }]) {
      const markup = page(true, null, 'viewer', snapshot);
      expect(markup).toMatch(/^<main><label class="part-picker">.*?<\/label><p class="auto-lock-tip">/);
      expect(markup.replace(TIP, '')).toBe(page(false, null, 'viewer', snapshot));
    }
    expect(page(true, 'Keys', 'viewer', { ...CHART_SNAPSHOT, set: null })).toMatch(/^<main><label class="part-picker">.*?<\/label><p class="auto-lock-tip">/);
  });

  it('is not shown once the device has shown it', () => {
    for (const part of [null, 'Keys'] as const) {
      expect(page(false, part)).not.toContain('auto-lock-tip');
      expect(page(undefined, part)).toBe(page(false, part));
    }
  });

  it('is never on the leader page or the producer page', () => {
    const producer: ProducerSnapshot = { ...CHART_SNAPSHOT, connections: [], connectionProblems: [], devices: [], activeMessages: [] };
    for (const [role, snapshot] of [
      ['leader', CHART_SNAPSHOT],
      ['producer', producer],
    ] as const) {
      expect(page(true, 'Keys', role, snapshot), role).not.toContain('auto-lock-tip');
      expect(page(true, null, role, snapshot), role).toBe(page(false, null, role, snapshot));
    }
  });

  it('adds no button: it stays for the visit, with nothing to dismiss', () => {
    for (const part of [null, ...PARTS]) expect(page(true, part)).not.toContain('<button');
  });
});

// A song whose Verse 2 is skipped and whose Bridge jumps back to its Chorus, as the set parser reads `+SKIP` and
// `>>> Chorus`.
const FLAGGED_SET: SetList = {
  songs: [
    {
      number: 1,
      title: 'Build My Life',
      sections: [
        { name: 'Verse 1', time: 0, end: 16, cue: 0 },
        { name: 'Verse 2', time: 16, end: 32, cue: 1, skip: true },
        { name: 'Chorus', time: 32, end: 48, cue: 2 },
        { name: 'Bridge', time: 48, end: 64, cue: 3, jump: 2 },
      ],
      end: 64,
      endCue: 4,
    },
  ],
  warnings: [],
};

describe('a skipped section and a planned jump', () => {
  const page = (role: Role) =>
    renderToStaticMarkup(
      createElement(Page, { role, snapshot: { ...SNAPSHOT, set: FLAGGED_SET, endToggles: { 1: 'stop' }, playing: true, now: { song: 1, section: 0, next: 2, bar: 1, bars: 4, fraction: 0 } }, connected: true, send: () => {} }),
    );
  // Each element's classes and text, for the setlist's items or the tap targets' buttons.
  const items = (markup: string, tag: 'li' | 'button', within: RegExp) =>
    [...(within.exec(markup)?.[1] ?? '').matchAll(new RegExp(`<${tag}([^>]*)>(.*?)</${tag}>`, 'g'))].map(([, attributes = '', inner = '']) => ({
      classes: /class="([^"]*)"/.exec(attributes)?.[1]?.split(' ') ?? [],
      text: text(inner),
      disabled: /disabled=""/.test(attributes),
    }));

  it('marks a skipped section Skip and grey in the setlist, and a section with a planned jump with where it goes', () => {
    const setlist = items(page('viewer'), 'li', /<ol class="sections">(.*?)<\/ol>/);

    expect(setlist.map(({ text }) => text)).toEqual(['Verse 1', 'Verse 2 Skip', 'Chorus', 'Bridge to Chorus']);
    expect(setlist.map(({ classes }) => classes.includes('skipped'))).toEqual([false, true, false, false]);
  });

  it('keeps a skipped tap target enabled, marked Skip and grey, on the leader and producer pages', () => {
    for (const role of ['leader', 'producer'] as const) {
      const targets = items(page(role), 'button', /<section class="jump-targets"[^>]*>(.*?)<\/section>/);
      expect(targets.map(({ text, disabled }) => [text, disabled]), role).toEqual([
        ['Verse 1', false],
        ['Verse 2 Skip', false],
        ['Chorus', false],
        ['Bridge to Chorus', false],
      ]);
      expect(targets[1]?.classes, role).toContain('skipped');
    }
  });

  it('names which of two sections of one name the planned jump goes to, on every page that marks it', () => {
    const set = (jump: number): SetList => ({
      songs: [
        {
          number: 1,
          title: 'Build My Life',
          sections: [
            { name: 'Chorus', time: 0, end: 16, cue: 0 },
            { name: 'Verse', time: 16, end: 32, cue: 1 },
            { name: 'Chorus', time: 32, end: 48, cue: 2 },
            { name: 'Bridge', time: 48, end: 64, cue: 3, jump },
          ],
          end: 64,
          endCue: 4,
        },
      ],
      warnings: [],
    });
    const mark = (view: 'setlist' | 'timeline' | 'chart', jump: number) => {
      const snapshot = { ...SNAPSHOT, set: set(jump), songMeters: { 1: 4 }, endToggles: { 1: 'stop' as const }, now: { song: 1, section: 0, next: 1, bar: 1, bars: 4, fraction: 0 } };
      const props = view === 'chart' ? { role: 'viewer' as const, part: 'Keys' as const } : { role: 'leader' as const, leaderView: view };
      const markup = renderToStaticMarkup(createElement(Page, { snapshot, connected: true, send: () => {}, ...props }));
      return [...markup.matchAll(/<span class="(?:section-mark|timeline-section-badge jump)">(to [^<]*)<\/span>/g)].map(([, found]) => found);
    };

    // The Setlist view marks the section twice: in the setlist and on its tap target.
    expect(mark('setlist', 0)).toEqual(['to Chorus@1', 'to Chorus@1']);
    expect(mark('setlist', 2)).toEqual(['to Chorus@2', 'to Chorus@2']);
    for (const view of ['timeline', 'chart'] as const) {
      expect(mark(view, 0), view).toEqual(['to Chorus@1']);
      expect(mark(view, 2), view).toEqual(['to Chorus@2']);
      expect(mark(view, 1), view).toEqual(['to Verse']);
    }
  });

  it('shows no mark for a planned jump whose target is skipped, since it is not made', () => {
    const [song] = FLAGGED_SET.songs;
    const sections = song!.sections.map((section) => (section.name === 'Chorus' ? { ...section, skip: true as const } : section));
    expect(marksOf(sections, 3)).toEqual([]);
    expect(chartBlocks({ songs: [{ ...song!, sections }], warnings: [] }, 1).map(({ jump }) => jump)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
