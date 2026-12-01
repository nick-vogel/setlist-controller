import { dnsSdRegister } from './advertise.ts';
import { APP_SUPPORT } from './app-support.ts';
import { realClock } from './clock.ts';
import { stampOutput } from './log-stamps.ts';
import { loadAtemKind, openMidiInput } from './native-loaders.ts';
import { pmsetPowerSource } from './power.ts';
import { startUp, StartUpUsageError } from './start-up.ts';

// Before the first line the server writes, so every line in its logs opens with its time.
stampOutput();

let started: Awaited<ReturnType<typeof startUp>>;
try {
  // The real loaders, dns-sd and pmset. Each loader is wrapped, so its optional load is never handed anything.
  started = await startUp(process.argv.slice(2), {
    appSupport: APP_SUPPORT,
    loadAtemKind: () => loadAtemKind(),
    openMidiInput: () => openMidiInput(),
    register: dnsSdRegister,
    openPowerSource: () => pmsetPowerSource({ clock: realClock }),
  });
} catch (error) {
  if (!(error instanceof StartUpUsageError)) throw error;
  console.error(error.message);
  process.exit(2);
}
const { server, advertiser } = started;

// launchctl bootout sends SIGTERM; Ctrl-C in a terminal sends SIGINT.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    advertiser.close();
    // A client that holds its connection open must not keep the server from exiting.
    setTimeout(() => process.exit(0), 3000).unref();
    server.close().finally(() => process.exit(0));
  });
}
