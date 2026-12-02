import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Command } from '../src/shared/command.ts';
import type { Snapshot } from '../src/shared/snapshot.ts';
import { Page } from '../web/src/App.tsx';
import { ClickButton } from '../web/src/ClickButton.tsx';

const SNAPSHOT: Snapshot = {
  live: 'connected',
  set: {
    songs: [
      {
        number: 1,
        title: 'Song One',
        sections: [
          { name: 'Intro', time: 0, end: 16, cue: 0 },
          { name: 'Verse', time: 16, end: 32, cue: 1 },
        ],
        end: 32,
        endCue: 2,
      },
    ],
    warnings: [],
  },
  playing: true,
  position: 4,
  now: { song: 1, section: 0, next: 1, bar: 2, bars: 4, fraction: 0.25 },
  jump: null,
  countIn: false,
  starting: false,
  endToggles: { 1: 'stop' },
  loop: null,
  safeMode: true,
  metronome: true,
  fade: null,
  chartRevision: 1,
  songMeters: { 1: 4 },
  songTimings: {},
  power: { source: 'ac', percent: 100 },
  cuesTrack: 'found',
};

// The Click button in the rendered page, with its pressed state and whether it is disabled. Null when
// the page has none.
function clickButton(role: 'leader' | 'viewer', overrides: Partial<Snapshot> = {}, leaderView: 'setlist' | 'timeline' = 'setlist', connected = true) {
  const markup = renderToStaticMarkup(createElement(Page, { role, snapshot: { ...SNAPSHOT, ...overrides }, connected, send: () => {}, leaderView }));
  const button = [...markup.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
    .map(([, attrs = '', body = '']) => ({ attrs, label: body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() }))
    .find(({ label }) => label.startsWith('Click'));
  if (!button) return null;
  return {
    label: button.label,
    pressed: /aria-pressed="(true|false)"/.exec(button.attrs)?.[1] ?? null,
    disabled: /disabled=""/.test(button.attrs),
  };
}

describe('the Click button', () => {
  it.each(['setlist', 'timeline'] as const)("shows Live's metronome on the leader's %s view", (view) => {
    expect(clickButton('leader', { metronome: true }, view)).toEqual({ label: 'Click: On', pressed: 'true', disabled: false });
    expect(clickButton('leader', { metronome: false }, view)).toEqual({ label: 'Click: Off', pressed: 'false', disabled: false });
  });

  it('is on no view-only page', () => {
    expect(clickButton('viewer')).toBeNull();
  });

  it('works while Live is stopped', () => {
    expect(clickButton('leader', { playing: false, now: null })?.disabled).toBe(false);
  });

  it('reads Click alone, disabled, while the server or Live is not connected', () => {
    expect(clickButton('leader', {}, 'setlist', false)).toEqual({ label: 'Click', pressed: null, disabled: true });
    expect(clickButton('leader', { live: 'not-connected', metronome: null })).toEqual({ label: 'Click', pressed: null, disabled: true });
  });

  it('asks for the metronome the other way from how Live has it', () => {
    const sent: Command[] = [];
    for (const metronome of [true, false]) {
      const button = ClickButton({ metronome, available: true, send: (command) => sent.push(command) });
      (button.props as { onClick(): void }).onClick();
    }
    expect(sent).toEqual([
      { kind: 'set-metronome', on: false },
      { kind: 'set-metronome', on: true },
    ]);
  });
});
