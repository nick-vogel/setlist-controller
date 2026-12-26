import { Fragment } from 'react';
import type { PedalAction, PedalStatus } from '../../src/shared/setup.ts';

// The foot pedal on the setup screen: what the server made of the pedal config file, which switch
// does what, the MIDI source the pedal hears and whether the Mac has it, and the MIDI monitor, which lists each message from
// every source as it arrives, so the operator can read the pedal's source name off it and fill in
// the file by pressing each switch.

const ACTION_LABELS: Record<PedalAction, string> = {
  loop: 'Loop',
  next: 'Next section',
  previous: 'Previous section',
};

const CONFIG_LABELS: Record<PedalStatus['config'], string> = {
  loaded: 'Pedal config loaded.',
  missing: 'No pedal config.',
  invalid: 'Pedal config rejected.',
};

// The line the source's problems end on while the Mac's MIDI sources do not hold the one the pedal hears.
const sourceNotFound = (source: string) => `The server cannot find the pedal source ${source}. Plug the pedal in, or check its name in the connections config.`;

export function PedalSetup({ pedal }: { pedal: PedalStatus }) {
  const sourceProblems = [...pedal.sourceProblems, ...(pedal.sourceMissing && pedal.source !== null ? [sourceNotFound(pedal.source)] : [])];
  return (
    <section className="setup-section" aria-labelledby="pedal">
      <h2 id="pedal">Foot pedal</h2>
      <p className={`pedal-config ${pedal.config}`}>{CONFIG_LABELS[pedal.config]}</p>
      {pedal.configPath && (
        <p className="pedal-path">
          File: <code>{pedal.configPath}</code>
        </p>
      )}
      {pedal.problems.length > 0 && (
        <ul className="pedal-problems">
          {pedal.problems.map((problem, index) => (
            <li key={index}>{problem}</li>
          ))}
        </ul>
      )}
      {pedal.mappings.length > 0 && (
        <ul className="pedal-mappings">
          {pedal.mappings.map((mapping) => (
            <li key={mapping.switch}>
              <span className="pedal-switch">Switch {mapping.switch}</span>{' '}
              {[mapping.message].flat().map((message) => (
                <Fragment key={message}>
                  <code>{message}</code>{' '}
                </Fragment>
              ))}
              <span>{ACTION_LABELS[mapping.action]}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="status">
        {pedal.input.kind === 'ready'
          ? 'MIDI input ready.'
          : pedal.input.kind === 'none'
            ? 'No MIDI input.'
            : `MIDI input unavailable: ${pedal.input.message}`}
      </p>
      <p className="status pedal-source">
        {pedal.source === null ? 'No pedal source is named in the connections config, so the pedal hears nothing.' : `Pedal source: ${pedal.source}.`}
      </p>
      {sourceProblems.length > 0 && (
        <ul className="pedal-source-problems">
          {sourceProblems.map((problem, index) => (
            <li key={index}>{problem}</li>
          ))}
        </ul>
      )}
      <h3 className="midi-monitor-heading">MIDI monitor</h3>
      {pedal.monitor.length === 0 ? (
        <p className="status">Press a pedal switch to see its message.</p>
      ) : (
        <ul className="midi-monitor">
          {pedal.monitor.toReversed().map((entry) => (
            <li key={entry.id}>
              <span className="midi-source">{entry.source}</span> <code>{entry.message}</code> <span>{entry.description}</span>{' '}
              <MonitorLabel action={entry.action} heard={entry.source === pedal.source} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The end of a monitor line: the action the message ran; unmapped for a message from the pedal's
// source that no switch sends; ignored for a message from a source the pedal does not hear, which
// can run no action whatever its bytes.
function MonitorLabel({ action, heard }: { action: PedalAction | null; heard: boolean }) {
  if (action) return <span className="midi-action">{ACTION_LABELS[action]}</span>;
  return <span className={heard ? 'midi-unmapped' : 'midi-ignored'}>{heard ? 'unmapped' : 'ignored'}</span>;
}
