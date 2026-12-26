import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { barStartAt, nearestBarLine, type BarLine } from '../../src/shared/bar-grid.ts';
import type { Command } from '../../src/shared/command.ts';
import { countInLandsOn } from '../../src/shared/count-in.ts';
import { activeSong } from '../../src/shared/safe-mode.ts';
import { plannedJump } from '../../src/shared/planned-order.ts';
import { skipChange } from '../../src/shared/section-skip.ts';
import { sectionAt, songTitle, type SetList, type Snapshot } from '../../src/shared/snapshot.ts';
import { morePasses } from './chart-strip.ts';
import { ClickButton } from './ClickButton.tsx';
import { CountInButton } from './CountInButton.tsx';
import type { LeaderView } from './device-settings.ts';
import { FadeOutButton } from './FadeOutButton.tsx';
import { LeaderViewSwitcher } from './LeaderViewSwitcher.tsx';
import { LiveNotConnected } from './NowPlaying.tsx';
import { SafeModeToggle } from './SafeModeToggle.tsx';
import { sectionControlState, sectionState } from './section-state.ts';
import { buildTimeline, PEEK_IDLE_MS } from './timeline-model.ts';
import { TimelineEditButton } from './TimelineEditButton.tsx';
import { TimelinePauseButton } from './TimelinePauseButton.tsx';

// Pixels of horizontal pointer travel before a gesture becomes a drag rather than a tap.
const DRAG_THRESHOLD_PX = 8;

// Share of the timeline viewport to the left of the pinned playhead, leaving 75% ahead of the band.
const PLAYHEAD_RATIO = 0.25;

// While Live is stopped, a scroll with no mouse drag behind it, a touch scroll and its momentum
// included, counts as settled once this long passes with no scroll event. WebKit before 18.2 has no
// scrollend, so this idle wait stands in for it.
const SCROLL_SETTLE_MS = 150;

// How long the readout keeps a seek's bar once the page sent it, while the snapshot that parks Live
// there is on its way. A seek the server ignores leaves the readout on Live's playhead after it.
const PREVIEW_HOLD_MS = 1000;

export function TimelineView({
  set,
  snapshot,
  connected,
  leaderView,
  onLeaderView,
  send,
}: {
  set: SetList;
  snapshot: Snapshot;
  connected: boolean;
  leaderView: LeaderView;
  onLeaderView(view: LeaderView): void;
  send(command: Command): void;
}) {
  const { live, playing, position, now, jump, countIn, countInNext, starting, loop, fade, songMeters, safeMode, metronome, renaming } = snapshot;
  const liveReady = connected && live === 'connected';
  // While Live is stopped the strip seeks: a drag, a tap on a bar and a song tab each park Live's
  // playhead on a bar (setlist-controller#60). While it plays they peek and jump, as before.
  // Edit mode (setlist-controller#61): each section is a Skip or Restore tap target, and no gesture seeks. The page's
  // own state, on only while Live is connected and stopped: Live starting to play, or Live lost, leaves it.
  const [editMode, setEditMode] = useState(false);
  const editAvailable = liveReady && !playing;
  if (editMode && !editAvailable) setEditMode(false);
  const editing = editMode && editAvailable;
  // A skip or a restore still on its way to Live: the server ignores another until it is done, so every
  // section shows disabled for that moment (setlist-controller#201).
  const editWaits = editing && renaming === true;
  // Live still stopped with a start on its way to it, or a count-in held: the server ignores a seek then, so
  // the strip previews nothing and goes back to the playhead once let go, and a tap on a section or a song
  // tab does nothing (setlist-controller#80).
  const startWaits = liveReady && !playing && !editing && (starting || countIn);
  const seeking = liveReady && !playing && !startWaits && !editing;
  const guardedSong = activeSong(countIn, jump, now);
  const playheadSong = set.songs.find((song) => song.number === now?.song);
  const playheadSection = now && playheadSong?.sections[now.section];

  const layout = useMemo(() => buildTimeline(set, songMeters, position), [set, songMeters, position]);
  const activeLoop = useMemo(() => layout.loopRect(loop), [layout, loop]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 1024 : window.innerWidth));

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setViewportWidth(element.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const playheadOffset = Math.round(viewportWidth * PLAYHEAD_RATIO);

  // Whether the strip tracks Live's playhead automatically. Dragging or peeking detaches it,
  // showing Follow and returning automatically after PEEK_IDLE_MS of idle while Live plays.
  const [following, setFollowing] = useState(true);
  const [dragging, setDragging] = useState(false);

  // Re-attach to the live playhead whenever Live starts or stops playing. While stopped the strip
  // never detaches: it slides under the pinned playhead, with no Follow button.
  const [prevPlaying, setPrevPlaying] = useState(playing);
  if (prevPlaying !== playing) {
    setPrevPlaying(playing);
    setFollowing(true);
  }

  // The bar under the playhead while the leader drags or scrolls the stopped strip, and the bar a
  // seek just went to, which the readout shows in place of Live's playhead. A seek's bar stays until
  // the playhead moves or PREVIEW_HOLD_MS passes. Null while there is none.
  const [preview, setPreview] = useState<BarLine | null>(null);
  const [prevPosition, setPrevPosition] = useState(position);
  if (prevPosition !== position) {
    setPrevPosition(position);
    setPreview(null);
  }
  // A drag that a start's wait cuts into goes nowhere, so its bar leaves the readout.
  if (startWaits && preview) setPreview(null);

  const playingRef = useRef(playing);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  const followingRef = useRef(following);
  useEffect(() => {
    followingRef.current = following;
  }, [following]);

  const updateFollowing = useCallback((next: boolean) => {
    followingRef.current = next;
    setFollowing(next);
  }, []);

  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expectedScrollLeftRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const dragRef = useRef({ pointerId: -1, pointerType: '', startX: 0, startScrollLeft: 0, active: false, moved: false });

  const clearAutoReturn = useCallback(() => {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      clearAutoReturn();
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      if (previewTimerRef.current !== null) clearTimeout(previewTimerRef.current);
    },
    [clearAutoReturn],
  );

  const scheduleAutoReturn = useCallback(() => {
    clearAutoReturn();
    if (!playingRef.current) return;
    idleTimerRef.current = setTimeout(() => {
      idleTimerRef.current = null;
      if (playingRef.current && !dragRef.current.active) updateFollowing(true);
    }, PEEK_IDLE_MS);
  }, [clearAutoReturn, updateFollowing]);

  const scrollToX = useCallback((x: number) => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const max = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
    const target = Math.max(0, Math.min(max, x));
    expectedScrollLeftRef.current = target;
    scroll.scrollLeft = target;
  }, []);

  useLayoutEffect(() => {
    if (!following || position === null || dragging || settleTimerRef.current !== null) return;
    scrollToX(layout.beatToX(position));
  }, [following, position, layout, viewportWidth, dragging, scrollToX]);

  // The values the pointer and scroll handlers read when they fire, which may be after a render.
  const latest = useRef({ seeking, startWaits, position, set, songMeters, layout, send });
  useLayoutEffect(() => {
    latest.current = { seeking, startWaits, position, set, songMeters, layout, send };
  });

  // The bar line nearest the beat under the pinned playhead: the strip's scroll offset is that beat's
  // x on the track, since the canvas is padded by the playhead's offset.
  const lineUnderPlayhead = useCallback(() => {
    const scroll = scrollRef.current;
    const { set: current, songMeters: meters, layout: shown } = latest.current;
    return scroll ? nearestBarLine(current, meters, shown.xToBeat(scroll.scrollLeft)) : null;
  }, []);

  // Sends one seek to the bar, slides the strip to it, and shows it in the readout until the
  // snapshot that parks Live there arrives.
  const seekTo = useCallback(
    (line: BarLine) => {
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
      latest.current.send({ kind: 'seek', beat: line.beat });
      scrollToX(latest.current.layout.beatToX(line.beat));
      setPreview(line);
      if (previewTimerRef.current !== null) clearTimeout(previewTimerRef.current);
      previewTimerRef.current = setTimeout(() => {
        previewTimerRef.current = null;
        setPreview(null);
      }, PREVIEW_HOLD_MS);
    },
    [scrollToX],
  );

  const seekUnderPlayhead = useCallback(() => {
    const line = lineUnderPlayhead();
    if (line) seekTo(line);
  }, [lineUnderPlayhead, seekTo]);

  // A stopped scroll that has settled seeks to the bar under the playhead, or, while a start waits, goes back
  // to the playhead.
  const settled = useCallback(() => {
    const { seeking: seeks, startWaits: waits, position: at, layout: shown } = latest.current;
    if (seeks) seekUnderPlayhead();
    else if (waits && at !== null) scrollToX(shown.beatToX(at));
  }, [scrollToX, seekUnderPlayhead]);

  // A stopped scroll with no mouse drag behind it settles (settled) after SCROLL_SETTLE_MS with no
  // scroll event and no finger down, or scrollend where the browser has it.
  const scheduleSettle = useCallback(() => {
    if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(function settle() {
      if (dragRef.current.active) {
        settleTimerRef.current = setTimeout(settle, SCROLL_SETTLE_MS);
        return;
      }
      settleTimerRef.current = null;
      settled();
    }, SCROLL_SETTLE_MS);
  }, [settled]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const onScrollEnd = () => {
      if (settleTimerRef.current === null || dragRef.current.active) return;
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
      settled();
    };
    scroll.addEventListener('scrollend', onScrollEnd);
    return () => scroll.removeEventListener('scrollend', onScrollEnd);
  }, [settled]);

  const resumeFollow = useCallback(() => {
    clearAutoReturn();
    updateFollowing(true);
    if (position !== null) scrollToX(layout.beatToX(position));
  }, [clearAutoReturn, position, layout, scrollToX, updateFollowing]);

  const peekSong = useCallback(
    (startBeat: number) => {
      updateFollowing(false);
      scrollToX(layout.beatToX(startBeat));
      scheduleAutoReturn();
    },
    [layout, scheduleAutoReturn, scrollToX, updateFollowing],
  );

  const finishPointer = useCallback(
    (pointerId?: number) => {
      const drag = dragRef.current;
      if (!drag.active) return;
      if (pointerId !== undefined && drag.pointerId !== pointerId) return;
      const moved = drag.moved;
      drag.active = false;
      drag.moved = false;
      setDragging(false);
      if (moved) {
        suppressClickRef.current = true;
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        // A mouse drag of the stopped strip seeks once, on release, never during it.
        if (latest.current.seeking) seekUnderPlayhead();
      }
      if (!followingRef.current) scheduleAutoReturn();
    },
    [scheduleAutoReturn, seekUnderPlayhead],
  );

  useEffect(() => {
    const onWindowPointerEnd = (event: globalThis.PointerEvent) => finishPointer(event.pointerId);
    const onWindowBlur = () => finishPointer();
    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [finishPointer]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (dragRef.current.active) return;
    const scroll = scrollRef.current;
    if (!scroll) return;
    if (!followingRef.current) clearAutoReturn();
    dragRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startScrollLeft: scroll.scrollLeft,
      active: true,
      moved: false,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId || drag.pointerType === 'touch') return;
    if (drag.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      finishPointer(event.pointerId);
      return;
    }
    const scroll = scrollRef.current;
    if (!scroll) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
    if (!drag.moved) {
      drag.moved = true;
      setDragging(true);
      if (!latest.current.seeking && !latest.current.startWaits) {
        updateFollowing(false);
        clearAutoReturn();
      }
      try {
        scroll.setPointerCapture(event.pointerId);
      } catch {
        void 0;
      }
    }
    expectedScrollLeftRef.current = null;
    scroll.scrollLeft = drag.startScrollLeft - dx;
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    finishPointer(event.pointerId);
  };

  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickRef.current = false;
  };

  const onScroll = () => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const expected = expectedScrollLeftRef.current;
    if (expected !== null && Math.abs(scroll.scrollLeft - expected) <= 2) return;
    expectedScrollLeftRef.current = null;
    // Stopped, the readout previews the bar under the playhead, and a scroll with no mouse drag
    // behind it, as a touch scroll is, seeks once it settles.
    // While a start waits it does neither, and goes back to the playhead.
    if (seeking || startWaits) {
      if (seeking) setPreview(lineUnderPlayhead());
      const drag = dragRef.current;
      if (!drag.active || drag.pointerType !== 'mouse') scheduleSettle();
      return;
    }
    updateFollowing(false);
    if (!dragRef.current.active) scheduleAutoReturn();
  };

  const previewSong = preview && set.songs.find((song) => song.number === preview.address.song);
  const previewSection = preview && previewSong?.sections[preview.address.section];
  const previewBlock = preview && layout.sections.find((block) => block.song === preview.address.song && block.section === preview.address.section);

  const jumpTarget = jump && (jump.section === 'end' ? 'End' : sectionAt(set, jump)?.name);
  const loopedSection = loop?.section && sectionAt(set, loop.section);
  // A counted planned loop says the passes still to come after the one playing, as the now-playing panel does.
  const passes = loop?.left === undefined ? '' : `, ${morePasses(loop.left)}`;

  const { looping, canPrevious, canNext, canLoop } = sectionControlState(set, now, jump, countIn, countInNext, loop, { position, playing, safeMode });

  return (
    <div className="timeline-view">
      <header className="timeline-top">
        {live === 'not-connected' ? (
          <LiveNotConnected />
        ) : (
          <section className="timeline-readout" aria-label="Now playing">
            {previewSong && previewSection && previewBlock ? (
              <div className="timeline-readout-primary">
                <span className="timeline-readout-song">{songTitle(previewSong)}</span>
                <span className="timeline-readout-section">{previewSection.name}</span>
                <span className="timeline-readout-bar">{`bar ${preview!.bar} of ${previewBlock.bars}`}</span>
              </div>
            ) : now && playheadSong && playheadSection ? (
              <div className="timeline-readout-primary">
                <span className="timeline-readout-song">{songTitle(playheadSong)}</span>
                <span className="timeline-readout-section">{playheadSection.name}</span>
                <span className="timeline-readout-bar">
                  {now.bars === null ? `bar ${now.bar}` : `bar ${now.bar} of ${now.bars}`}
                </span>
              </div>
            ) : (
              <div className="timeline-readout-primary">
                <span className="timeline-readout-between">Between songs.</span>
              </div>
            )}
            <div className="timeline-readout-status">
              <span className="timeline-readout-jump">
                {jumpTarget ? `${countIn ? 'Count in to' : 'Jumping to'} ${jumpTarget}.` : '\u00a0'}
              </span>
              <span className="timeline-readout-loop">
                {loopedSection ? `Looping ${loopedSection.name}${passes}.` : loop ? 'Loop on.' : '\u00a0'}
              </span>
            </div>
          </section>
        )}
        <div className="timeline-top-controls">
          <SafeModeToggle safeMode={safeMode} available={connected} send={send} />
          <LeaderViewSwitcher leaderView={leaderView} onLeaderView={onLeaderView} />
        </div>
      </header>

      <nav className="timeline-song-tabs" aria-label="Songs">
        {layout.songs.map((song) => {
          const isCurrent = now?.song === song.number;
          const isUntitled = song.title === `Song ${song.number}`;
          return (
            <button
              key={song.number}
              type="button"
              className={['timeline-song-tab', isCurrent && 'current'].filter(Boolean).join(' ')}
              aria-current={isCurrent ? 'true' : undefined}
              onClick={() => {
                // Stopped, a song tab parks Live on the song's first locator. In Edit mode it only brings the song into
                // view, and lets go of the playhead as an Edit-mode drag does, so a snapshot does not snap the strip back.
                if (editing) {
                  updateFollowing(false);
                  scrollToX(layout.beatToX(song.startBeat));
                } else if (seeking) seekTo({ beat: song.startBeat, address: { song: song.number, section: 0 }, bar: 1 });
                else if (!startWaits) peekSong(song.startBeat);
              }}
            >
              {!isUntitled && <span className="timeline-song-tab-number">{song.number}</span>}
              <span className="timeline-song-tab-title">{song.title}</span>
            </button>
          );
        })}
      </nav>

      <div
        className="timeline-viewport"
        ref={viewportRef}
        style={{ '--playhead-x': `${playheadOffset}px` } as CSSProperties}
      >
        <div className="timeline-playhead" aria-hidden="true">
          <span className="timeline-playhead-cap" />
        </div>
        {!following && (
          <button type="button" className="timeline-follow" onClick={resumeFollow}>
            Follow
          </button>
        )}
        <div
          ref={scrollRef}
          className={['timeline-scroll', dragging && 'dragging'].filter(Boolean).join(' ')}
          role="region"
          aria-label="Set timeline"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onClickCapture={onClickCapture}
          onScroll={onScroll}
        >
          <div
            className="timeline-canvas"
            style={{
              paddingLeft: playheadOffset,
              paddingRight: Math.max(0, viewportWidth - playheadOffset),
            }}
          >
            <div className="timeline-track" style={{ width: layout.totalWidth }}>
              <div className="timeline-song-rail" aria-hidden="true">
                {layout.songs.map((song) => (
                  <div
                    key={song.number}
                    className={['timeline-song-header', now?.song === song.number && 'current'].filter(Boolean).join(' ')}
                    data-song-header={song.number}
                    style={{ left: song.left, width: song.width }}
                  >
                    <span className="timeline-song-header-title">{song.title}</span>
                  </div>
                ))}
              </div>

              <div className="timeline-lane">
                {layout.gaps.map((gap) => (
                  <div
                    key={gap.startBeat}
                    className="timeline-gap"
                    data-gap-start={gap.startBeat}
                    data-gap-end={gap.endBeat}
                    style={{ left: gap.left, width: gap.width }}
                    aria-hidden="true"
                  />
                ))}

                {layout.sections.map((block) => {
                  const address = { song: block.song, section: block.section };
                  const song = set.songs.find((candidate) => candidate.number === block.song);
                  const { waiting, classes } = sectionState(
                    address,
                    now,
                    jump,
                    loop,
                    song?.sections[block.section],
                  );
                  const heldInSong = countIn && jump !== null && jump.song === block.song;
                  const safeGuarded = safeMode && playing && block.song !== guardedSong;
                  const enabled = liveReady && (!heldInSong || (song !== undefined && countInLandsOn(song, block.section)));
                  const isCountInTarget = countIn && waiting;
                  // Where the section's planned jump goes when it ends, as the setlist's "to <name>" mark.
                  const jumpIndex = song && plannedJump(song.sections, block.section);
                  const jumpTo = jumpIndex === undefined ? undefined : song?.sections[jumpIndex]?.name;
                  const title = song ? songTitle(song) : `Song ${block.song}`;
                  // In Edit mode, what a tap does to the section, by the rule the server keeps: null for a protected one.
                  const change = editing && song ? skipChange(song, block.section) : null;
                  const action = change === 'skip' ? 'Skip' : change === 'restore' ? 'Restore' : null;
                  return (
                    <button
                      key={`${block.song}-${block.section}`}
                      type="button"
                      className={[
                        'timeline-section',
                        block.kind,
                        classes,
                        isCountInTarget && 'count-in-target',
                        safeGuarded && !editing && 'safe-guarded',
                        (!enabled || editWaits) && 'unavailable',
                        editing && (action ? 'edit-target' : 'edit-protected'),
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-song={block.song}
                      data-section={block.section}
                      data-kind={block.kind}
                      data-bars={block.bars}
                      data-beats-per-bar={block.beatsPerBar}
                      style={{ left: block.left, width: block.width }}
                      aria-pressed={editing ? undefined : waiting}
                      aria-disabled={(editing ? !action || editWaits : safeGuarded) || undefined}
                      aria-label={action ? `${action} ${block.name}, ${title}` : `${block.name}, ${title}`}
                      disabled={!enabled}
                      onClick={(event) => {
                        // In Edit mode a tap skips or restores the section, and a protected one does nothing.
                        if (editing) {
                          if (change && !editWaits) send({ kind: 'set-skip', ...address, skip: change === 'skip' });
                          return;
                        }
                        // Stopped, a tap parks Live on the start of the bar under it. A click from the
                        // keyboard has no position, and goes to the section's start.
                        if (seeking) {
                          const into = event.detail === 0 ? null : event.clientX - event.currentTarget.getBoundingClientRect().left;
                          const line = into === null ? null : barStartAt(set, songMeters, layout.xToBeat(block.left + into));
                          seekTo(line ?? { beat: block.time, address, bar: 1 });
                          return;
                        }
                        if (startWaits) return;
                        if (!safeGuarded) send({ kind: 'jump', ...address });
                      }}
                    >
                      <span className="timeline-waveform-layer" aria-hidden="true" />
                      <span className="timeline-bar-grid" aria-hidden="true">
                        {block.ticks.map((tick) => (
                          <span
                            key={tick.bar}
                            className={['timeline-bar-tick', tick.bar === 1 && 'first'].filter(Boolean).join(' ')}
                            style={{ left: tick.offsetX }}
                          >
                            <span className="timeline-bar-number">{tick.bar}</span>
                          </span>
                        ))}
                      </span>
                      <span className="timeline-section-content">
                        <span className="timeline-section-name">{block.name}</span>
                        {block.skipped && !action && <span className="timeline-section-badge skipped">Skip</span>}
                        {action && <span className={`timeline-section-badge edit-action ${change}`}>{action}</span>}
                        {jumpTo !== undefined && <span className="timeline-section-badge jump">to {jumpTo}</span>}
                        {waiting && (
                          <span className="timeline-section-badge waiting">
                            {isCountInTarget ? 'Count in' : 'Jumping'}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}

                {layout.ends.map((end) => {
                  const waitingEnd = jump?.song === end.song && jump.section === 'end';
                  return (
                    <div
                      key={`end-${end.song}`}
                      className={['timeline-end', waitingEnd && 'waiting'].filter(Boolean).join(' ')}
                      data-song-end={end.song}
                      style={{ left: end.x }}
                      aria-label={`${end.songTitle} End`}
                    >
                      <span className="timeline-end-label">End</span>
                    </div>
                  );
                })}

                {activeLoop && (
                  <div
                    className="timeline-loop-brace"
                    data-loop-start={loop!.start}
                    data-loop-length={loop!.length}
                    style={{ left: activeLoop.left, width: activeLoop.width }}
                    aria-label={loopedSection ? `Looping ${loopedSection.name}` : 'Loop active'}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <section className="timeline-transport" aria-label="Timeline transport">
        <TimelinePauseButton available={liveReady} playing={playing} countIn={countIn} starting={starting} safeMode={safeMode} send={send} />
        <button
          type="button"
          className={['section-control', !(liveReady && canPrevious) && 'unavailable'].filter(Boolean).join(' ')}
          disabled={!(liveReady && canPrevious)}
          onClick={() => send({ kind: 'previous', across: true })}
        >
          Previous
        </button>
        <button
          type="button"
          className={['section-control', looping && 'on', !(liveReady && canLoop) && 'unavailable'].filter(Boolean).join(' ')}
          aria-pressed={looping}
          disabled={!(liveReady && canLoop)}
          onClick={() => send({ kind: 'loop' })}
        >
          Loop
        </button>
        <button
          type="button"
          className={['section-control', !(liveReady && canNext) && 'unavailable'].filter(Boolean).join(' ')}
          disabled={!(liveReady && canNext)}
          onClick={() => send({ kind: 'next', across: true })}
        >
          Next
        </button>
        <CountInButton song={playheadSong} now={now} playable={liveReady} playing={playing} countIn={countIn} starting={starting} send={send} />
        <FadeOutButton available={liveReady} playing={playing} fade={fade} send={send} />
        <ClickButton metronome={metronome} available={liveReady} send={send} />
        <TimelineEditButton
          available={editAvailable}
          editing={editing}
          onEditing={(next) => {
            setEditMode(next);
            // A drag in Edit mode leaves the stopped strip where it was dragged; leaving it puts the strip back under
            // the playhead, as a stopped strip always is.
            if (!next) updateFollowing(true);
          }}
        />
      </section>
    </div>
  );
}
