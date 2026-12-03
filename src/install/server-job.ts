import { isAbsolute, join } from 'node:path';

// The launchd job that keeps the server running on the stage MacBook while the Setlist Controller app is open. The
// install script writes one definition for each choice of connections to serverJobPath, in the app support folder and
// not in ~/Library/LaunchAgents, so login never loads either: the launcher's start loads the one the app's dialog picked
// with `launchctl bootstrap`, and its stop removes it by the label, which both share.
export const SERVER_JOB_LABEL = 'com.nlvogel.setlist-controller';

export const CONNECTIONS_CHOICES = ['production', 'dev'] as const;
export type ConnectionsChoice = (typeof CONNECTIONS_CHOICES)[number];

export const isConnectionsChoice = (value: string): value is ConnectionsChoice => (CONNECTIONS_CHOICES as readonly string[]).includes(value);

function settingsFolder(home: string): string {
  return join(home, 'Library/Application Support/setlist-controller');
}

// The release the Production job and the app run: a symlink in the releases folder, which the install script moves to
// each new release it builds from main (setlist-controller#54).
export function currentReleasePath(home: string): string {
  return join(settingsFolder(home), 'releases/current');
}

export function serverJobPath(home: string, connections: ConnectionsChoice): string {
  return join(settingsFolder(home), `${SERVER_JOB_LABEL}.${connections}.plist`);
}

export function connectionsConfigPath(home: string, connections: ConnectionsChoice): string {
  return join(settingsFolder(home), `connections-${connections}.json`);
}

// The server's log folder, where the job writes its output and the launcher reads the error log after a failed start.
function logFolder(home: string): string {
  return join(home, 'Library/Logs/setlist-controller');
}

export function serverErrorLogPath(home: string): string {
  return join(logFolder(home), 'server.error.log');
}

export type ServerJob = {
  Label: string;
  ProgramArguments: string[];
  WorkingDirectory: string;
  RunAtLoad: boolean;
  KeepAlive: boolean;
  ThrottleInterval: number;
  StandardOutPath: string;
  StandardErrorPath: string;
};

export type ServerJobOptions = {
  // The repository's absolute path on the stage MacBook, which the Dev job runs from.
  checkout: string;
  // The node binary's absolute path, captured at install time, since launchd gives the job no shell PATH.
  nodePath: string;
  // The operator's home folder, for the log folder, the connections file and the releases.
  home: string;
  connections: ConnectionsChoice;
};

export function serverJob({ checkout, nodePath, home, connections }: ServerJobOptions): ServerJob {
  if (!isAbsolute(nodePath)) throw new Error(`The node path must be absolute, since launchd has no PATH: ${nodePath}`);
  // Production never runs the checkout, so a pull, a branch switch or a build there cannot change what the stage runs.
  const root = connections === 'production' ? currentReleasePath(home) : checkout;
  return {
    Label: SERVER_JOB_LABEL,
    // Node 24 runs the TypeScript entry directly, as `pnpm start` does.
    ProgramArguments: [nodePath, join(root, 'src/server/main.ts'), '--connections-config', connectionsConfigPath(home, connections)],
    WorkingDirectory: root,
    // Starts the server when the launcher's start loads the job.
    RunAtLoad: true,
    // Starts it again whenever it exits while the job is loaded, a crash included.
    KeepAlive: true,
    // launchd spawns a job at most once every 10 seconds by default; a crash should cost about a second.
    ThrottleInterval: 1,
    StandardOutPath: join(logFolder(home), 'server.log'),
    StandardErrorPath: serverErrorLogPath(home),
  };
}
