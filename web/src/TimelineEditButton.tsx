// The leader's Edit toggle in Timeline view's transport bar (setlist-controller#61). While it is on, each section is a
// Skip or Restore tap target instead of a seek or jump. It is enabled only while Live is connected and stopped, and the
// view leaves Edit mode on its own when Live starts playing or is lost.

export function TimelineEditButton({ available, editing, onEditing }: { available: boolean; editing: boolean; onEditing(editing: boolean): void }) {
  const on = available && editing;
  return (
    <button
      type="button"
      className={['timeline-edit', on && 'on', !available && 'unavailable'].filter(Boolean).join(' ')}
      aria-pressed={on}
      disabled={!available}
      onClick={() => onEditing(!editing)}
    >
      Edit
    </button>
  );
}
