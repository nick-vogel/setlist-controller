import { messageTarget, messageText, type MessageTarget } from './messages.ts';
import { END_TOGGLES, type EndToggle, type SectionAddress } from './snapshot.ts';

// What the leader's page sends the server. Only a control connection's commands reach the core.

export type Command =
  // Jump to a section.
  | ({ kind: 'jump' } & SectionAddress)
  // Jump to a song's first locator and play from there.
  | { kind: 'play-from-start'; song: number }
  // While Live is stopped, resume from where playback last stopped, or start from the bar a seek
  // parked the playhead on.
  | { kind: 'play' }
  // While Live is stopped, park the playhead on the bar line nearest the beat, which the server snaps
  // to the set's bar grid (bar-grid.ts). Play then starts from that bar.
  | { kind: 'seek'; beat: number }
  // While Live is stopped, play the song's Count Off and land on a section of it on the bar line where
  // the Count Off ends (count-in.ts).
  | ({ kind: 'count-in' } & SectionAddress)
  // Stop Live.
  | { kind: 'stop' }
  // Set what happens at a song's End.
  | { kind: 'set-end-toggle'; song: number; toggle: EndToggle }
  // Turn server-wide Safe Mode on or off.
  | { kind: 'set-safe-mode'; enabled: boolean }
  // Turn Live's metronome on or off. Every other track plays on.
  | { kind: 'set-metronome'; on: boolean }
  // Loop the current section, or release the loop when one is on.
  | { kind: 'loop' }
  // Jump to the next section in the current song, or to its End from its last section. Timeline view
  // sends `across`, which lets Next leave the song: from the last section of a song with no End cue,
  // or from a song's End, it goes to the next song's first section (section-step.ts). The foot pedal sends
  // `across` too, with `pedal`, which no page can send: pressed while Live is stopped, it leaves Play to
  // resume from the stop point (setlist-controller#95).
  | { kind: 'next'; across?: true; pedal?: true }
  // Jump to the previous section in the current song, or back to the start of its first section.
  // Timeline view sends `across`, which lets Previous leave the song: on its first section, or from
  // its End, it goes to the last section of the song before (section-step.ts). `pedal` is as for Next.
  | { kind: 'previous'; across?: true; pedal?: true }
  // Read the set from Live again, at once.
  | { kind: 'refresh' }
  // Fade the music to silence over 6 seconds. Live plays on.
  | { kind: 'fade-out' }
  // Fade the music back in from silence over 6 seconds.
  | { kind: 'fade-in' }
  // While Live is stopped, skip a song's section (`skip` true) or restore a skipped one (false) from Edit mode: the
  // server renames its locator in Live with `+SKIP` added or stripped, by the rule in section-skip.ts
  // (setlist-controller#61). The state asked for, not a toggle, so a tap sent from a snapshot one read behind asks for
  // what the page showed.
  | ({ kind: 'set-skip'; skip: boolean } & SectionAddress);

// Null for anything that is not a well-formed command, so a bad message never throws.
export function parseCommand(data: unknown): Command | null {
  let value: unknown;
  try {
    value = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { kind, song, section, toggle, enabled, on, beat, across, skip } = value as Record<string, unknown>;
  // A count-in names a section, never a song's End, which is not one.
  if ((kind === 'jump' || kind === 'count-in') && Number.isInteger(song) && Number.isInteger(section)) {
    return { kind, song: song as number, section: section as number };
  }
  if (kind === 'play-from-start' && Number.isInteger(song)) {
    return { kind, song: song as number };
  }
  // Only an `across` of exactly true is kept, so anything else steps inside the song.
  if ((kind === 'next' || kind === 'previous') && across === true) {
    return { kind, across };
  }
  if (kind === 'play' || kind === 'stop' || kind === 'loop' || kind === 'next' || kind === 'previous' || kind === 'refresh' || kind === 'fade-out' || kind === 'fade-in') {
    return { kind };
  }
  if (kind === 'seek' && typeof beat === 'number' && Number.isFinite(beat)) {
    return { kind, beat };
  }
  if (kind === 'set-end-toggle' && Number.isInteger(song) && END_TOGGLES.includes(toggle as EndToggle)) {
    return { kind, song: song as number, toggle: toggle as EndToggle };
  }
  if (kind === 'set-safe-mode' && typeof enabled === 'boolean') {
    return { kind, enabled };
  }
  if (kind === 'set-metronome' && typeof on === 'boolean') {
    return { kind, on };
  }
  if (kind === 'set-skip' && Number.isInteger(song) && Number.isInteger(section) && typeof skip === 'boolean') {
    return { kind, song: song as number, section: section as number, skip };
  }
  return null;
}

// The producer's commands for the connection targets, by the target's name. Only a producer socket's
// messages are read as one, and they never reach the playback controller.
export type ConnectionCommand =
  | { kind: 'arm'; target: string }
  | { kind: 'disarm'; target: string }
  // Send the current section's cue to the target again, whatever its arm state.
  | { kind: 'fire-again'; target: string }
  // Run one of the target's own manual buttons, by its id, whatever its arm state.
  | { kind: 'run-button'; target: string; button: string }
  // Pick one of the choices the target offers, by its id, such as ProPresenter's playlist.
  | { kind: 'pick'; target: string; choice: string };

// The producer's commands for the devices on the Devices panel. Only a producer socket's messages are
// read as one.
export type DeviceCommand =
  // Reload the pages of the device with this client ID.
  | { kind: 'reload'; client: string }
  // Forget every device that is offline.
  | { kind: 'clear-offline' }
  // Show this text as a banner on the devices it targets, in place of each one's active message.
  | { kind: 'message'; text: string; to: MessageTarget }
  // Take every active message off every device.
  | { kind: 'clear-messages' };

// A Dismiss of the message with this ID on the page that sends it. Every page that said hello sends
// one; the setup screen sends none. The hub marks the sending device dismissed for that message alone
// (setlist-controller#33).
export type Dismissal = { kind: 'dismissed'; id: string };

// What a page sends: every page but the setup screen a Dismissal, a leader page a Command, and a
// producer page any of them.
export type PageCommand = Command | ConnectionCommand | DeviceCommand | Dismissal;

// Null for anything that is not a well-formed Dismissal, so a bad message never throws.
export function parseDismissal(data: unknown): Dismissal | null {
  let value: unknown;
  try {
    value = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { kind, id } = value as Record<string, unknown>;
  return kind === 'dismissed' && typeof id === 'string' ? { kind, id } : null;
}

// Null for anything that is not a well-formed connection command, so a bad message never throws.
export function parseConnectionCommand(data: unknown): ConnectionCommand | null {
  let value: unknown;
  try {
    value = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { kind, target, button, choice } = value as Record<string, unknown>;
  if (typeof target !== 'string') return null;
  if (kind === 'arm' || kind === 'disarm' || kind === 'fire-again') return { kind, target };
  if (kind === 'run-button' && typeof button === 'string') return { kind, target, button };
  if (kind === 'pick' && typeof choice === 'string') return { kind, target, choice };
  return null;
}

// Null for anything that is not a well-formed device command, so a bad message never throws.
export function parseDeviceCommand(data: unknown): DeviceCommand | null {
  let value: unknown;
  try {
    value = JSON.parse(String(data));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { kind, client, text, to } = value as Record<string, unknown>;
  if (kind === 'reload' && typeof client === 'string') return { kind, client };
  if (kind === 'clear-offline' || kind === 'clear-messages') return { kind };
  if (kind === 'message') {
    const kept = messageText(text);
    const target = messageTarget(to);
    return kept === null || target === null ? null : { kind, text: kept, to: target };
  }
  return null;
}
