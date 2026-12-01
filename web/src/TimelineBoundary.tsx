import { Component, type ReactNode } from 'react';
import type { LeaderView } from './device-settings.ts';
import { LeaderViewSwitcher } from './LeaderViewSwitcher.tsx';

type Props = {
  leaderView: LeaderView;
  onLeaderView(view: LeaderView): void;
  children: ReactNode;
};

// Catches an error the Timeline view throws while it draws, so the leader page shows the error in
// its place, in the view's own header with the view switcher, instead of going blank with no way
// back to Setlist. The Timeline choice stays on the device, so a reload opens on this panel again
// until the leader switches. Switching to Setlist unmounts the boundary, so the next switch to
// Timeline tries again.
export class TimelineBoundary extends Component<Props, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <header className="timeline-top">
        <section className="now-playing live-lost timeline-failed" role="alert" aria-label="Timeline">
          <p className="live-lost-title">The Timeline view stopped on an error.</p>
          <p className="live-lost-detail">Tap Setlist to go back. Live keeps playing.</p>
          <p className="timeline-failed-error">{error.message || error.name}</p>
        </section>
        <div className="timeline-top-controls">
          <LeaderViewSwitcher leaderView={this.props.leaderView} onLeaderView={this.props.onLeaderView} />
        </div>
      </header>
    );
  }
}
