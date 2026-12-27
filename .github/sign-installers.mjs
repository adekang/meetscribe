// Only the tag signing step receives the production key. Never print it or store
// it in the workspace. Manual rehearsals use a throwaway pair on the runner.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const configPath = 'src-tauri/tauri.conf.json';
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const { version } = config;
const cli = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
const rehearsal = process.argv[2] === '--rehearse';
const sign = process.argv[2] === '--sign';
const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_REPOSITORY: repo } = process.env;
assert.equal(repo, 'adekang/meetscribe');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.ok(rehearsal || sign, 'Choose --sign or --rehearse explicitly.');
assert.match(version, /^\d+\.\d+\.\d+$/);
if (sign) {
  assert.equal(event, 'push');
  assert.equal(ref, 'refs/tags/v' + version);
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY) throw new Error('Missing release environment signing key');
} else {
  assert.equal(event, 'workflow_dispatch');
  assert.equal(ref, 'refs/heads/master');
  if (process.env.TAURI_SIGNING_PRIVATE_KEY) throw new Error('Rehearsal must not have a production key');
}

function signer(args, env) {
  const run = spawnSync(process.execPath, [cli, 'signer', ...args], {
    env, stdio: ['ignore', 'ignore', 'ignore'], timeout: 120_000,
  });
  if (run.status !== 0) throw new Error('Tauri signer failed during ' + args[0]);
}
const scratch = mkdtempSync(join(tmpdir(), 'meetscribe-ci-'));
try {
  const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '' };
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  if (rehearsal) {
    const key = join(scratch, 'dry-run.key');
    signer(['generate', '--ci', '-w', key], env);
    env.TAURI_SIGNING_PRIVATE_KEY_PATH = key;
    // Used only by the integration test. Do not modify tracked source or installer bytes.
    writeFileSync(join(process.env.RUNNER_TEMP, 'meetscribe-rehearsal.pub'), readFileSync(key + '.pub'));
  }
  for (const [folder, suffix] of [['nsis', '-setup.exe'], ['msi', '_en-US.msi']]) {
    const path = resolve('src-tauri/target/release/bundle', folder, 'MeetScribe_' + version + '_x64' + suffix);
    signer(['sign', '--app-version', version, path], env);
    console.log('Signed ' + folder + ' installer for ' + version);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
