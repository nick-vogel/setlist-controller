import assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runBuildSetCli } from '../../../../src/set-builder/main.ts';
import { recipePath, type SetRecipe } from '../../../../src/set-builder/recipe.ts';
import { CHURCH_SHOW, startFakeEos } from '../../../../test/fake-eos.ts';
import { startFakeProPresenter } from '../../../../test/fake-propresenter.ts';
import {
  addWeeklyShow,
  buildPaths,
  copySongAs,
  createWorkspace,
  editSet as mutateAlsXml,
  GOODNESS,
  GREAT_ARE,
  lightsPaths,
  projectFolder,
  removeWorkspaces,
  writeConnectionsConfig,
} from '../../../../test/set-builder-harness.ts';

const DATE = '2026-11-15';
const fastEnv = {
  EOS_TIMEOUT_MS: '10000',
  EOS_SETTLE_MS: '0',
  EOS_KEY_GAP_MS: '0',
  PROPRESENTER_TIMEOUT_MS: '2000',
  PROPRESENTER_AGAIN_MS: '0',
};

const workspace = await createWorkspace();
const eos = await startFakeEos();
const pro = await startFakeProPresenter();

try {
  await copySongAs(workspace, GREAT_ARE, 'Yes and Amen-Housefires-D-72.00bpm');
  await copySongAs(workspace, GOODNESS, 'I Speak Jesus-Here Be Lions-A-63.00bpm');
  const built = await runBuildSetCli(['grace', 'yes and', 'trust', '--date', DATE, ...buildPaths(workspace)], { env: fastEnv });
  assert.equal(built.code, 0, built.stderr);

  const weekly = await addWeeklyShow(workspace, DATE, '2026-11-10 10-00-00', 'weekly-show');
  pro.serveNovember12();
  eos.setShow(CHURCH_SHOW);
  eos.setShowPath(weekly);
  const connectionsConfig = await writeConnectionsConfig(workspace, eos.port, pro.port);
  const folder = projectFolder(workspace, DATE);
  const alsPath = join(folder, `${DATE} Sunday.als`);

  const runLights = async () => {
    const res = await runBuildSetCli(['--lights', '--date', DATE, ...lightsPaths(workspace, connectionsConfig)], { env: fastEnv });
    if (eos.showPath()) await writeFile(eos.showPath()!, 'saved-show');
    return res;
  };

  const first = await runLights();
  assert.equal(first.code, 0, first.stderr);

  await mutateAlsXml(alsPath, (xml) => xml.replaceAll('<Name Value="3 - Count Off (Trust In God)" />', '<Name Value="3 - Count Off (Trust)" />'));
  await chmod(folder, 0o555);
  const unrecorded = await runLights().finally(() => chmod(folder, 0o755));

  assert.equal(unrecorded.code, 1);
  assert.equal(eos.cues().find((cue) => cue.number === '22')?.label, 'Trust');
  const recipe = JSON.parse(await readFile(recipePath(folder), 'utf8')) as SetRecipe;
  assert.equal(recipe.lights?.finished, true);
  assert.deepEqual(recipe.lights?.labelled, ['This Is Amazing Grace', 'Yes and Amen', 'Trust In God']);

  await mutateAlsXml(alsPath, (xml) => xml.replaceAll('<Name Value="3 - Count Off (Trust)" />', '<Name Value="3 - Count Off (Trust In God)" />'));
  const edited = await runBuildSetCli(['edit', folder, '--key', 'trust', 'B'], { env: fastEnv });
  assert.equal(edited.code, 0, edited.stderr);
  console.log('Subsequent edit stdout line:', edited.stdout.split('\n').find((line) => line.includes('lights')));
  console.log('Eos cue 22 label after edit:', eos.cues().find((cue) => cue.number === '22')?.label);

  assert.match(unrecorded.stderr, /The lights are done, but the set's recipe cannot record them/);
  assert.match(unrecorded.stderr, /recipe still says the lights are done.*Run --lights again before an edit/);
} finally {
  await eos.close();
  await pro.close();
  await removeWorkspaces();
}
