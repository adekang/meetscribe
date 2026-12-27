// Fail before an expensive build if the app and release metadata have diverged.
import assert from 'node:assert/strict';
import { readFileSync, appendFileSync } from 'node:fs';

const text = path => readFileSync(path, 'utf8').trim();
const { version, plugins, bundle, identifier } = JSON.parse(text('src-tauri/tauri.conf.json'));
const repository = text('src-tauri/update-repository.txt');
const cargoVersion = text('src-tauri/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1];
assert.match(version, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/);
assert.equal(version, JSON.parse(text('package.json')).version, 'package.json version mismatch');
assert.equal(version, cargoVersion, 'Cargo.toml version mismatch');
assert.equal(identifier, 'com.meetscribe.app');
assert.equal(plugins.updater.requireSignedVersion, true);
assert.equal(bundle.createUpdaterArtifacts, true);
assert.deepEqual(plugins.updater.endpoints, ['https://github.com/' + repository + '/releases/latest/download/latest.json']);
assert.ok(text('release-notes/' + version + '.md'), 'Missing release notes');
if (process.env.GITHUB_REF_TYPE === 'tag') {
  assert.equal(process.env.GITHUB_REF_NAME, 'v' + version, 'The pushed tag must match the app version.');
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + version + '\n');
console.log('MeetScribe v' + version);
