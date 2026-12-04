import { join, resolve } from 'node:path';
import type { TargetKind, TargetKinds } from './connections-config.ts';
import { eosKind } from './eos.ts';
import { LIGHTS_PICKS_FILE } from './lights-picks.ts';
import { proPresenterKind } from './propresenter.ts';

// The kinds of connection target the connections config file may name, by their key in the file.
// Each target's epic registers its kind here, and pnpm check:config reads the files through the same
// registry (src/check-config/main.ts). No module this one imports loads a package, so the check runs
// with Node alone, as the install script runs it before any pnpm install. The lights need no native
// package, so their kind is built here; the ATEM's is handed in, since it loads one. The lights and
// ProPresenter keep their picks in the settings folder, `appSupport`.
export function targetKinds({ atem, appSupport }: { atem: TargetKind; appSupport: string }): TargetKinds {
  return {
    atem,
    // The Mac picked for the lights, per connections config file (lights-picks.ts).
    eos: eosKind({ statePath: join(appSupport, LIGHTS_PICKS_FILE) }),
    // The slide timing file of the copy the server runs, the release for Production (slide-timing.ts).
    propresenter: proPresenterKind({ statePath: join(appSupport, 'propresenter-picks.json'), slideTimingPath: resolve(import.meta.dirname, '../../config/slide-timing.json') }),
  };
}
