import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PageCommand } from '../../src/shared/command.ts';
import type { Connection, ConnectionLateness, ConnectionPick, PauseReason } from '../../src/shared/snapshot.ts';
import { useHold } from './hold.ts';
import { onChoice, openQuestion } from './pick-question.ts';
import { CheckResult } from './PreServiceCheck.tsx';

// The producer's view of the connection targets, such as ProPresenter, on the producer page only.
// One row per target: its label, whether it is online, whether it is armed, disarmed or paused and
// why, Arm and Disarm, Fire again, the target's own manual buttons, then the choice it asks the
// producer to pick, such as ProPresenter's playlist, as a labelled select with a line naming the pick,
// enabled as its buttons are and only while the server knows a set, since a pick is kept for a set:
// with none, the line says the pick waits for the set from Live. A pick that does not depend on the
// set, such as the lights' Mac, is enabled whenever the page is connected, the row offline and no set
// known included, so the producer can move the lights off a Mac that died. A choice that carries a
// question, such as each of the lights' Macs, asks it before it is sent, and a cancel sends nothing;
// any other choice, such as a playlist, is sent at once. Then under them any problem the target
// reports reaching it, such as a connect that failed, online or offline, and then its pre-service
// check. Arm is enabled while the target is disarmed or paused, Disarm while it is armed or paused.
// Fire again and the target's own buttons are enabled while it is online, whatever its arm state,
// since neither changes it, except a button the target greys, such as Stop recording with nothing to
// stop. Under the check, whatever read-only state the target reports, such as its
// live cue, in full, then the read-only list it reports under that, such as its cue list, capped in
// height and scrolled, so a long list neither hides the state lines above it nor pushes the rows
// below off the screen. The list line the target marks, such as its live cue's, is marked, and the
// list scrolls itself, never the page, to put it at the top of the box. Under those, how late the cues reach it once one has: the last and the
// median, and the same for when it acted on them, for a target that reports it. Every button is disabled while the
// page is not connected. An offline row shows red, as Live not connected does, and so does an online row
// with a problem, such as a recording that could not start. A target the
// connections config file disabled shows red too, as not configured with its problems, and has no
// buttons, since it can never follow the set. A problem with the file itself, which started no
// target, stands where the rows would be.
export function ConnectionsPanel({
  connections,
  problems,
  connected,
  setKnown,
  send,
}: {
  connections: Connection[];
  // The connections config file's own problems.
  problems: string[];
  connected: boolean;
  // Whether the server has read a set from Live, which a pick is kept for.
  setKnown: boolean;
  send(command: PageCommand): void;
}) {
  return (
    <section className="connections" aria-labelledby="connections">
      <h2 id="connections">Connections</h2>
      {problems.length > 0 && <ConnectionProblems problems={problems} />}
      {connections.length === 0 ? (
        problems.length === 0 && <p className="status">No connections are configured.</p>
      ) : (
        <ul className="connection-list">
          {connections.map(({ name, label, configured, problems, connection, followsCues, arm, pause, movedTo, check, buttons, pick, state, list, listCurrent, indicator, lateness }) =>
            !configured ? (
              <li key={name} className="connection not-configured" aria-label={label}>
                <span className="connection-label">{label}</span>
                <span className="connection-status">Not configured</span>
                <ConnectionProblems problems={problems} />
              </li>
            ) : (
              <li key={name} className={connection === 'offline' ? 'connection offline' : problems.length > 0 ? 'connection problem' : 'connection'} aria-label={label}>
                <span className="connection-label">{label}</span>
                <span className="connection-status">{connection === 'online' ? 'Online' : 'Offline'}</span>
                {followsCues !== false && (
                  <span className="connection-arm">{arm === 'armed' ? 'Armed' : arm === 'paused' ? pausedLine(pause, movedTo) : 'Disarmed'}</span>
                )}
                {indicator && <span className="connection-indicator">{indicator}</span>}
                <span className="connection-buttons">
                  {followsCues !== false && (
                    <>
                      <RowButton label="Arm" enabled={connected && arm !== 'armed'} onClick={() => send({ kind: 'arm', target: name })} />
                      <RowButton label="Disarm" enabled={connected && arm !== 'disarmed'} onClick={() => send({ kind: 'disarm', target: name })} />
                      <RowButton label="Fire again" enabled={connected && connection === 'online'} onClick={() => send({ kind: 'fire-again', target: name })} />
                    </>
                  )}
                  {buttons.map((button) =>
                    button.hold ? (
                      <HoldRowButton key={button.id} target={name} button={button.id} label={button.label} enabled={connected && connection === 'online' && !button.disabled} send={send} />
                    ) : (
                      <RowButton
                        key={button.id}
                        label={button.label}
                        enabled={connected && connection === 'online' && !button.disabled}
                        onClick={() => send({ kind: 'run-button', target: name, button: button.id })}
                      />
                    ),
                  )}
                </span>
                {pick && (
                  <PickField
                    pick={pick}
                    enabled={connected && (pick.anyTime === true || (connection === 'online' && setKnown))}
                    setKnown={setKnown}
                    onPick={(choice) => send({ kind: 'pick', target: name, choice })}
                  />
                )}
                {problems.length > 0 && <ConnectionProblems problems={problems} />}
                <CheckResult check={check} />
                {state.length > 0 && (
                  <ul className="connection-state">
                    {state.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                )}
                {list.length > 0 && <StateList list={list} current={listCurrent} />}
                <Lateness lateness={lateness} />
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

// The read-only list under a target's state lines, capped in height and scrolled by the stylesheet,
// with the line at current marked. When the marked line changes, and when the list fills or changes
// length, as when a read of the cue list finishes, the box scrolls itself to put that line at its top, so the producer sees what comes next. Only the
// box's own scrollTop moves, never the page, and a producer who scrolls the box by hand to look ahead
// is left there until the marked line moves.
function StateList({ list, current }: { list: string[]; current: number | null }) {
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const element = box.current;
    const line = current === null ? undefined : element?.children[current];
    if (!element || !line) return;
    element.scrollTop += line.getBoundingClientRect().top - element.getBoundingClientRect().top;
  }, [current, list.length]);
  return (
    <ul className="connection-state-list" ref={box}>
      {list.map((line, index) =>
        index === current ? (
          <li key={index} className="current" aria-current="true">
            {line}
          </li>
        ) : (
          <li key={index}>{line}</li>
        ),
      )}
    </ul>
  );
}

// How late the cues reach the target, in whole milliseconds, once one has been measured: nothing
// before that, and the acted-on line only once the target has reported acting on one.
function Lateness({ lateness: { last, median, acted, actedMedian } }: { lateness: ConnectionLateness }) {
  if (last === null) return null;
  return (
    <ul className="connection-lateness">
      <li>{latenessLine('Late', last, median)}</li>
      {acted !== null && <li>{latenessLine('Acted on', acted, actedMedian)}</li>}
    </ul>
  );
}

const latenessLine = (lead: string, last: number, median: number | null) =>
  `${lead} ${Math.round(last)} ms${median === null ? '' : `, median ${Math.round(median)} ms`}`;

// The choice the target asks the producer to make, such as its playlist: a select of what it offers,
// on a prompt while nothing is picked, and a line naming the pick, or, while no set is known, saying
// the pick waits for one, which a pick that does not depend on the set never says. A pick the target
// no longer offers still shows as picked. A choice that carries a question, such as each of the
// lights' Macs, asks it on the row first (PickQuestion): Move the lights sends it, and Cancel or Escape
// sends nothing. The select shows the pick unchanged while the question is open, and takes the focus back
// on either answer. Another choice made meanwhile takes the question's place. Any other choice is sent at
// once.
function PickField({
  pick,
  enabled,
  setKnown,
  onPick,
}: {
  pick: ConnectionPick;
  enabled: boolean;
  setKnown: boolean;
  onPick(choice: string): void;
}) {
  const { label, options, picked, anyTime } = pick;
  const select = useRef<HTMLSelectElement>(null);
  // The choice whose question is open, an object of its own for each time it is made, so the same
  // choice made again takes the focus to its question again.
  const [asking, setAsking] = useState<{ choice: string } | null>(null);
  const question = openQuestion(pick, asking?.choice ?? null);
  // A question with nothing left to ask closes for good, so it never opens again by itself.
  if (asking && question === null) setAsking(null);
  const answer = (choice: string | null) => {
    setAsking(null);
    if (choice !== null) onPick(choice);
    focusAfterTap(select.current);
  };
  // The place in the menu that Safari compares the next choice with: the one it showed when it last got the
  // focus, or the last one chosen in it. While it is not the place of the pick, a choice made there is lost
  // (refocus). A playlist is sent as its name is typed, and the rest of the name would go nowhere while the
  // focus is away, so the menu keeps it until a second after the last key or choice. A key that chooses in that
  // time leaves its choice in the menu when Safari says nothing of it, and the key's release sends it.
  const compared = useRef(-1);
  const [uses, setUses] = useState(0);
  useEffect(() => {
    if (uses === 0) return;
    const over = setTimeout(() => setUses(0), TYPING_MS);
    return () => clearTimeout(over);
  }, [uses]);
  useLayoutEffect(() => {
    if (uses === 0 && select.current?.selectedIndex !== compared.current) refocus(select.current);
  });
  const noun = label.toLowerCase();
  const shown = picked && !options.some(({ id }) => id === picked.id) ? [...options, picked] : options;
  const choose = (choice: string) => {
    const next = onChoice(options, choice);
    if (next === 'nothing') return;
    setAsking(next === 'ask' ? { choice } : null);
    if (next === 'send') onPick(choice);
  };
  return (
    <>
      <label className="connection-pick">
        <span className="connection-pick-label">{label}</span>
        <select
          ref={select}
          className={enabled ? 'connection-pick-select' : 'connection-pick-select unavailable'}
          value={picked?.id ?? ''}
          disabled={!enabled}
          onFocus={(event) => {
            compared.current = event.target.selectedIndex;
            setUses(0);
          }}
          onKeyDown={() => setUses((before) => before + 1)}
          onKeyUp={(event) => {
            if (event.currentTarget.value !== (picked?.id ?? '')) choose(event.currentTarget.value);
          }}
          onChange={(event) => {
            compared.current = event.target.selectedIndex;
            setUses((before) => before + 1);
            choose(event.target.value);
          }}
        >
          <option value="" disabled>
            {`Pick a ${noun}`}
          </option>
          {shown.map(({ id, label: option }) => (
            <option key={id} value={id}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <p className="connection-picked">{!setKnown && !anyTime ? `No ${noun} can be picked until the set is read from Live.` : picked ? `${label}: ${picked.label}` : `No ${noun} picked`}</p>
      {asking && question !== null && (
        <PickQuestion asking={asking} question={question} enabled={enabled} select={select} onConfirm={() => answer(asking.choice)} onCancel={() => answer(null)} />
      )}
    </>
  );
}

// How long the letters typed into a menu still join into one name, in the browsers.
const TYPING_MS = 1000;

// Takes the focus off a select that holds it and puts it back, once the pick under it has changed. Safari
// compares a choice with the option the select held when it last got the focus, and says nothing when they are
// the same. So with the lights moved off the iMac under the focus, a choice of the iMac would only show there,
// with no question asked and nothing sent. A playlist another page changed is the same. The focus comes back a
// moment later: given back at once, Safari on an iPhone opens no menu at the next tap.
function refocus(select: HTMLSelectElement | null) {
  if (!select || document.activeElement !== select) return;
  select.blur();
  setTimeout(() => {
    if (document.activeElement === document.body) select.focus({ preventScroll: true });
  });
}

// Focuses a select once the tap that asked for it is over. Safari on an iPad or iPhone opens the menu of a
// select focused during a tap, which would put the Macs back over the row the producer just answered.
function focusAfterTap(select: HTMLSelectElement | null) {
  setTimeout(() => select?.focus());
}

// The question a choice asks before it is sent, on the row under its pick, and not in the browser's own
// box, which stops the page: the page keeps hearing the server while it is open. It is no <dialog>, which
// Safari before iPadOS 15.4 does not have. The words are the server's. The focus goes to Cancel, so a
// screen reader reads the question and a stray press sends nothing. Escape cancels wherever the focus is,
// since a tap in Safari leaves it on no button. Move the lights is off while the pick cannot be made, as
// while the page is not connected, when the choice would be lost. A question that closes by itself with
// the focus in it gives the focus back to the select. The lights' Macs are the only choices that ask, so
// the button names their move.
export function PickQuestion({
  asking,
  question,
  enabled,
  select,
  onConfirm,
  onCancel,
}: {
  asking: { choice: string };
  question: string;
  enabled: boolean;
  select: RefObject<HTMLSelectElement | null>;
  onConfirm(): void;
  onCancel(): void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), [asking]);
  useLayoutEffect(() => {
    const element = box.current;
    const back = select.current;
    return () => {
      if (element?.contains(document.activeElement)) focusAfterTap(back);
    };
  }, [select]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div ref={box} className="connection-question" role="dialog" aria-labelledby={id}>
      <p id={id} className="connection-question-text">
        {question}
      </p>
      <button ref={cancel} type="button" className="connection-button" onClick={onCancel}>
        Cancel
      </button>
      <RowButton label="Move the lights" enabled={enabled} onClick={onConfirm} />
    </div>
  );
}

// What a paused row says, by its reason: a pause by a press names what the press moved onto, such as
// "Paused: moved to Facetime", and a pause by a pick that moved the target to another device names
// the device and says Arm follows the set again, such as "Paused: moved to Production Mac. Arm to
// follow the set.".
function pausedLine(pause: PauseReason | null, movedTo: string | null): string {
  if (pause === 'by-hand') return 'Paused by hand';
  if (pause === 'fade-out') return 'Paused by Fade out';
  if (pause === 'moved') return movedTo === null ? 'Paused: moved' : `Paused: moved to ${movedTo}`;
  if (pause === 'switched') return `${movedTo === null ? 'Paused: moved' : `Paused: moved to ${movedTo}`}. Arm to follow the set.`;
  return 'Paused';
}

function RowButton({ label, enabled, onClick }: { label: string; enabled: boolean; onClick(): void }) {
  return (
    <button type="button" className={enabled ? 'connection-button' : 'connection-button unavailable'} disabled={!enabled} onClick={onClick}>
      {label}
    </button>
  );
}

// A target's button that runs only on press-and-hold, as the leader's Stop does, such as the ATEM's
// Stop recording: a tap, or letting go early, sends nothing, and a bar fills over the hold.
function HoldRowButton({ target, button, label, enabled, send }: { target: string; button: string; label: string; enabled: boolean; send(command: PageCommand): void }) {
  const { holding, handlers } = useHold(
    enabled,
    useCallback(() => send({ kind: 'run-button', target, button }), [send, target, button]),
  );
  return (
    <button
      type="button"
      className={['connection-button', 'hold-required', holding && 'holding', !enabled && 'unavailable'].filter(Boolean).join(' ')}
      disabled={!enabled}
      {...handlers}
    >
      <span className="stop-fill" aria-hidden="true" />
      <span className="connection-button-label">{label}</span>{' '}
      <span className="connection-button-hint">Hold to stop</span>
    </button>
  );
}

// What is wrong with the connections config file, with one target's section of it, or with reaching
// a configured target, as the target reported it.
export function ConnectionProblems({ problems }: { problems: string[] }) {
  return (
    <ul className="connection-problems">
      {problems.map((problem, index) => (
        <li key={index} className="connection-problem">
          {problem}
        </li>
      ))}
    </ul>
  );
}
