import { useEffect, useState } from 'react';
import type { Device } from '../../src/shared/devices.ts';
import { SETUP_API, SETUP_CONNECTIONS_API, SETUP_DEVICES_API, SETUP_FLAGS_API, SETUP_PEDAL_API, SETUP_REFRESH_API, SETUP_REFUSED } from '../../src/shared/routes.ts';
import type { ConnectionsStatus, FlagsStatus, JoinLink, PedalStatus, SetupInfo } from '../../src/shared/setup.ts';
import { powerWarning, type PowerWarningLevel } from '../../src/shared/power.ts';
import { songTitle, type Snapshot, type Song } from '../../src/shared/snapshot.ts';
import { songsOutOfOrder } from '../../src/shared/spoken-cues.ts';
import { NowPlaying, Reconnecting } from './NowPlaying.tsx';
import { ConnectionsSetup } from './ConnectionsSetup.tsx';
import { DevicesPanel } from './DevicesPanel.tsx';
import { FlagsSetup } from './FlagsSetup.tsx';
import { PedalSetup } from './PedalSetup.tsx';
import { PowerWarning } from './PowerWarning.tsx';
import { RefreshButton } from './RefreshButton.tsx';

// The operator's check before rehearsal, on the playback laptop: whether Live is connected, where
// the set is, the playback Mac's battery warning, what is wrong with the locators, the foot pedal, the connections config and what each
// connection target cannot match in the set, the feature flags, the devices connected, and the QR codes that bring the iPad and the band's phones onto the right pages.

export function Setup({
  snapshot,
  connected,
  dismissedPower = null,
  onDismissPower = () => {},
}: {
  snapshot: Snapshot | null;
  connected: boolean;
  dismissedPower?: PowerWarningLevel | null;
  onDismissPower?(warning: PowerWarningLevel): void;
}) {
  const warning = snapshot && powerWarning(snapshot.power);
  const powerShown = warning !== null && warning !== dismissedPower;
  return (
    <main className="setup">
      <h1>Setup</h1>
      {snapshot ? (
        <>
          {(!connected || powerShown) && (
            <div className="page-top">
              {!connected && <Reconnecting />}
              {powerShown && <PowerWarning power={snapshot.power} onDismiss={onDismissPower} />}
            </div>
          )}
          <p className={`live-status ${snapshot.live}`}>
            {snapshot.live === 'connected' ? 'Live connected' : 'Live not connected'}
          </p>
          <NowPlaying live={snapshot.live} set={snapshot.set} now={snapshot.now} jump={snapshot.jump} countIn={snapshot.countIn} countInNext={snapshot.countInNext} loop={snapshot.loop} timings={snapshot.songTimings} position={snapshot.position} playing={snapshot.playing} jumpsMade={snapshot.jumpsMade} jumpMakes={snapshot.jumpMakes} countInBeats={snapshot.countInBeats} passesLeft={snapshot.passesLeft} />
          <section className="set-actions" aria-label="Set">
            <RefreshButton live={snapshot.live} playing={snapshot.playing} available={connected} send={refreshFromLaptop} />
          </section>
          <Warnings set={snapshot.set} cuesTrack={snapshot.cuesTrack} cueClips={snapshot.cueClips} guideMissing={snapshot.guideMissing} />
        </>
      ) : (
        <p className="status">Connecting to the server.</p>
      )}
      <PedalStatusPanel />
      <ConnectionsStatusPanel />
      <FlagsStatusPanel />
      <DevicesStatusPanel />
      <JoinCodes />
    </main>
  );
}

function refreshFromLaptop() {
  void fetch(SETUP_REFRESH_API, { method: 'POST' });
}

// The line the Warnings list adds, after the locators' own, while Live's set has no CUES track.
const NO_CUES_TRACK = 'The set in Live has no CUES track, so no spoken cue plays. Build the set again from a template with a CUES track.';

// The line the Warnings list adds while Live's set has no GUIDE track, as with the track renamed.
const NO_GUIDE_TRACK = 'The set in Live has no GUIDE track, so the guide cannot be muted. Build the set again from a template with a GUIDE track.';

// The line the Warnings list adds while Live never sent the names of the CUES track's clips.
const CUE_CLIPS_UNREAD = 'Live did not send the names of the clips on the CUES track, so no spoken cue plays. The server asks again while Live is stopped.';

// The line the Warnings list adds while the clips on the CUES track do not match the locators, as a locator added,
// renamed or deleted in Live after the build leaves them, or none while they match. With songs numbered out of order it
// says nothing of an edit, which would make the cues again at the wrong song's tempo: the line for those says what to do.
function cueClipsWarning(cueClips: Snapshot['cueClips'], outOfOrder: boolean): string[] {
  if (cueClips === 'failed') return [CUE_CLIPS_UNREAD];
  if (!cueClips || (cueClips.missing.length === 0 && cueClips.unused.length === 0)) return [];
  const { missing, unused } = cueClips;
  return [
    [
      'The cue clips on the CUES track do not match the locators.',
      ...(missing.length > 0 ? [`No cue clip for ${listed(missing)}, so ${missing.length === 1 ? 'it plays' : 'they play'} no spoken cue.`] : []),
      ...(unused.length > 0 ? [`No locator for the cue ${unused.length === 1 ? 'clip' : 'clips'} ${listed(unused)}.`] : []),
      ...(outOfOrder ? [] : ['Save and close the set in Live, then run pnpm build-set edit --cues to make the spoken cues again.']),
    ].join(' '),
  ];
}

// The line the Warnings list adds while songs are numbered out of order in Live, as two songs' numbers swapped after the
// build leave them, or none while they are not.
const outOfOrderWarning = (songs: Song[]): string[] =>
  songs.length === 0 ? [] : [`${listed(songs.map(songTitle))} are numbered out of order in Live, so a spoken cue can play at another song's tempo. Build the set again in the new order.`];

// Names in a sentence: "a", "a and b", "a, b and c".
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

function Warnings({ set, cuesTrack, cueClips, guideMissing = false }: Pick<Snapshot, 'set' | 'cuesTrack' | 'cueClips' | 'guideMissing'>) {
  const outOfOrder = set && cueClips && cueClips !== 'failed' ? songsOutOfOrder(set, cueClips) : [];
  const warnings = [
    ...(set?.warnings.map((warning) => warning.message) ?? []),
    ...(cuesTrack === 'missing' ? [NO_CUES_TRACK] : []),
    ...cueClipsWarning(cueClips, outOfOrder.length > 0),
    ...outOfOrderWarning(outOfOrder),
    ...(guideMissing ? [NO_GUIDE_TRACK] : []),
  ];
  return (
    <section className="setup-section" aria-labelledby="warnings">
      <h2 id="warnings">Warnings</h2>
      {!set ? (
        <p className="status">Waiting for Live to report the set.</p>
      ) : warnings.length === 0 ? (
        <p className="status">No warnings.</p>
      ) : (
        <ul className="warnings">
          {warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Reads a laptop-only setup route again after each answer, so two reads are never in flight. A
// refusal never changes for this machine, so it ends the reads; a failure does not, so the screen
// recovers once a restarted server answers.
type SetupPoll<T> = { kind: 'loading' } | { kind: 'refused' } | { kind: 'failed' } | { kind: 'ready'; value: T };

function useSetupPoll<T>(api: string, ms: number): SetupPoll<T> {
  const [state, setState] = useState<SetupPoll<T>>({ kind: 'loading' });

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      fetch(api, { cache: 'no-store' })
        .then(async (response): Promise<SetupPoll<T>> => {
          if (response.status === 403) return { kind: 'refused' };
          if (!response.ok) return { kind: 'failed' };
          return { kind: 'ready', value: (await response.json()) as T };
        })
        .catch((): SetupPoll<T> => ({ kind: 'failed' }))
        .then((next) => {
          if (!current) return;
          setState(next);
          if (next.kind !== 'refused') timer = setTimeout(read, ms);
        });
    };
    read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, ms]);

  return state;
}

// A few reads a second is plenty to watch the MIDI monitor while pressing each switch.
const PEDAL_POLL_MS = 250;

// The foot pedal's status comes from the laptop's own server on its own route, never in the snapshot
// every page gets.
function PedalStatusPanel() {
  const state = useSetupPoll<PedalStatus>(SETUP_PEDAL_API, PEDAL_POLL_MS);

  if (state.kind === 'ready') return <PedalSetup pedal={state.value} />;
  return (
    <section className="setup-section" aria-labelledby="pedal">
      <h2 id="pedal">Foot pedal</h2>
      {state.kind === 'loading' && <p className="status">Loading the foot pedal.</p>}
      {state.kind === 'refused' && <p className="status">{SETUP_REFUSED}</p>}
      {state.kind === 'failed' && <p className="status">Could not load the foot pedal. Trying again.</p>}
    </section>
  );
}

// A check runs on a Refresh, a set change or a target coming online, so a read a second shows each
// result soon enough.
const CONNECTIONS_POLL_MS = 1000;

// The setup screen watches as a viewer, whose snapshot never carries the connections, so the
// connections config and each target's row and pre-service check come from the laptop's own server
// on its own route, as the foot pedal's status does.
function ConnectionsStatusPanel() {
  const state = useSetupPoll<ConnectionsStatus>(SETUP_CONNECTIONS_API, CONNECTIONS_POLL_MS);

  if (state.kind === 'ready') return <ConnectionsSetup status={state.value} />;
  return (
    <section className="setup-section" aria-labelledby="setup-connections">
      <h2 id="setup-connections">Connections</h2>
      {state.kind === 'loading' && <p className="status">Loading the connections.</p>}
      {state.kind === 'refused' && <p className="status">{SETUP_REFUSED}</p>}
      {state.kind === 'failed' && <p className="status">Could not load the connections. Trying again.</p>}
    </section>
  );
}

// The server reads the flags once at start, so a read every few seconds is plenty: it shows a
// restarted server's flags without a reload.
const FLAGS_POLL_MS = 5000;

// The feature flags come from the laptop's own server on their own route, as the connections do,
// since the setup screen's viewer snapshot never carries them.
function FlagsStatusPanel() {
  const state = useSetupPoll<FlagsStatus>(SETUP_FLAGS_API, FLAGS_POLL_MS);

  if (state.kind === 'ready') return <FlagsSetup status={state.value} />;
  return (
    <section className="setup-section" aria-labelledby="setup-flags">
      <h2 id="setup-flags">Flags</h2>
      {state.kind === 'loading' && <p className="status">Loading the flags.</p>}
      {state.kind === 'refused' && <p className="status">{SETUP_REFUSED}</p>}
      {state.kind === 'failed' && <p className="status">Could not load the flags. Trying again.</p>}
    </section>
  );
}

// A device comes and goes as a phone sleeps and wakes, so a read a second keeps the list current.
const DEVICES_POLL_MS = 1000;

// The devices come from the laptop's own server, as the connections do, since the setup screen's
// viewer snapshot never carries them. It lists them with no Reload and no Clear offline, which only
// the producer's socket may send.
function DevicesStatusPanel() {
  const state = useSetupPoll<Device[]>(SETUP_DEVICES_API, DEVICES_POLL_MS);

  if (state.kind === 'ready') return <DevicesPanel devices={state.value} />;
  return (
    <section className="devices" aria-labelledby="devices">
      <h2 id="devices">Devices</h2>
      {state.kind === 'loading' && <p className="status">Loading the devices.</p>}
      {state.kind === 'refused' && <p className="status">{SETUP_REFUSED}</p>}
      {state.kind === 'failed' && <p className="status">Could not load the devices. Trying again.</p>}
    </section>
  );
}

type JoinCodesState = { kind: 'loading' } | { kind: 'refused' } | { kind: 'failed' } | { kind: 'ready'; info: SetupInfo };

// The codes come from the laptop's own server, with no network call beyond it.
function JoinCodes() {
  const [state, setState] = useState<JoinCodesState>({ kind: 'loading' });

  useEffect(() => {
    let current = true;
    fetch(SETUP_API)
      .then(async (response): Promise<JoinCodesState> => {
        if (response.status === 403) return { kind: 'refused' };
        if (!response.ok) return { kind: 'failed' };
        return { kind: 'ready', info: (await response.json()) as SetupInfo };
      })
      .catch((): JoinCodesState => ({ kind: 'failed' }))
      .then((next) => {
        if (current) setState(next);
      });
    return () => {
      current = false;
    };
  }, []);

  return (
    <section className="setup-section" aria-labelledby="join">
      <h2 id="join">Join</h2>
      {state.kind === 'loading' && <p className="status">Loading the QR codes.</p>}
      {state.kind === 'refused' && <p className="status">{SETUP_REFUSED}</p>}
      {state.kind === 'failed' && <p className="status">Could not load the QR codes. Reload the page to try again.</p>}
      {state.kind === 'ready' && (
        <div className="join-codes">
          <JoinCode label="Leader (iPad)" link={state.info.leader} />
          <JoinCode label="Producer (iPad)" link={state.info.producer} />
          <JoinCode label="View only (band and FOH)" link={state.info.view} />
        </div>
      )}
    </section>
  );
}

function JoinCode({ label, link }: { label: string; link: JoinLink }) {
  return (
    <figure className="join-code">
      <QrCode modules={link.qr} label={`QR code for ${label}: ${link.url}`} />
      <figcaption>
        <span className="join-label">{label}</span>
        {link.urls.map((url) => (
          <span className="join-url" key={url}>
            {url}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

// One unit square per dark module, on white, which every phone camera reads in a dark room too.
function QrCode({ modules, label }: { modules: boolean[][]; label: string }) {
  const size = modules.length;
  const dark = modules.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={dark} fill="#000" />
    </svg>
  );
}
