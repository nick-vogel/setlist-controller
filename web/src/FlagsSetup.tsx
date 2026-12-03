import type { FlagStatus, FlagsStatus } from '../../src/shared/setup.ts';

// The setup screen's Flags section: every feature flag in the server's registry, its kind and
// whether it is on, from the connections config file's "features" block, and each problem with that
// block. The operator sees on the laptop what is on before the service.

const KIND_LABELS: Record<FlagStatus['kind'], string> = {
  release: 'Release',
  ops: 'Ops',
};

export function FlagsSetup({ status }: { status: FlagsStatus }) {
  const { flags, problems } = status;
  return (
    <section className="setup-section" aria-labelledby="setup-flags">
      <h2 id="setup-flags">Flags</h2>
      {flags.length === 0 ? (
        <p className="status">No flags are defined.</p>
      ) : (
        <ul className="setup-flags">
          {flags.map(({ name, kind, value, epic }) => (
            <li key={name} className={`flag ${value ? 'on' : 'off'}`} aria-label={name}>
              <code className="flag-name">{name}</code> <span className="flag-kind">{epic ? `${KIND_LABELS[kind]}, ${epic}` : KIND_LABELS[kind]}</span>{' '}
              <span className="flag-value">{value ? 'On' : 'Off'}</span>
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <ul className="flag-problems">
          {problems.map((problem, index) => (
            <li key={index} className="flag-problem">
              {problem}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
