// Prints the server's launchd job definition for this checkout and the choice of connections its one argument names, as
// JSON. The install script converts it to a property list with `plutil -convert xml1`.
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { CONNECTIONS_CHOICES, isConnectionsChoice, serverJob } from './server-job.ts';

const repoRoot = resolve(import.meta.dirname, '../..');
const [connections = ''] = process.argv.slice(2);

if (!isConnectionsChoice(connections)) {
  console.error(`Usage: node src/install/print-server-job.ts ${CONNECTIONS_CHOICES.join('|')}`);
  process.exit(2);
}
console.log(JSON.stringify(serverJob({ repoRoot, nodePath: process.env.SETLIST_NODE ?? process.execPath, home: homedir(), connections }), null, 2));
