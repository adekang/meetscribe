import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  existsSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repository, stageRelease } from './github-release.mjs';

// Only synthetic metadata. No private or production keys are used by this test.
function fakeSignature(name, version) {
  return Buffer.from(
    [
      'untrusted comment: example',
      Buffer.alloc(74).toString('base64'),
      'trusted comment: timestamp:123\tfile:' + name + '\tversion:' + version,
      Buffer.alloc(64).toString('base64'),
    ].join('\n'),
  ).toString('base64');
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'meetscribe-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tauri = join(root, 'src-tauri');
  const config = join(tauri, 'tauri.conf.json');
  const fallback = join(tauri, 'update-repository.txt');
  const version = '1.5.0';
  const nsis = 'MeetScribe_1.5.0_x64-setup.exe';
  const msi = 'MeetScribe_1.5.0_x64_en-US.msi';
  const paths = {};
  for (const [kind, name] of [
    ['nsis', nsis],
    ['msi', msi],
  ]) {
    const dir = join(tauri, 'target', 'release', 'bundle', kind);
    mkdirSync(dir, { recursive: true });
    paths[kind] = join(dir, name);
    writeFileSync(paths[kind], 'installer data ' + kind);
    writeFileSync(paths[kind] + '.sig', fakeSignature(name, version) + '\r\n');
  }
  writeFileSync(config, JSON.stringify({ version }));
  writeFileSync(fallback, '\uFEFFexample/meeting-app\r\n');
  return { root, config, fallback, nsis, msi, paths, version };
}

test('default repository, BOM notes, platform-specific URLs and embedded signatures', (t) => {
  const { root, nsis, msi, version } = fixture(t);
  const notes = join(root, '更新说明.md');
  writeFileSync(notes, '\uFEFF修复录音问题。\n');
  const { output, tag } = stageRelease({ root, notes });
  assert.equal(tag, 'v1.5.0');
  assert.deepEqual(
    readdirSync(output).sort(),
    [nsis, msi, nsis + '.sig', msi + '.sig', 'latest.json'].sort(),
  );
  const manifest = JSON.parse(readFileSync(join(output, 'latest.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(manifest.notes, '修复录音问题。');
  assert.equal(new Date(manifest.pub_date).toISOString(), manifest.pub_date);
  for (const [target, name] of [
    ['windows-x86_64', nsis],
    ['windows-x86_64-nsis', nsis],
    ['windows-x86_64-msi', msi],
  ]) {
    assert.deepEqual(manifest.platforms[target], {
      signature: fakeSignature(name, version),
      url: 'https://github.com/example/meeting-app/releases/download/v1.5.0/' + name,
    });
  }
  assert.equal(readFileSync(join(output, nsis), 'utf8'), 'installer data nsis');
  assert.equal(readFileSync(join(output, msi), 'utf8'), 'installer data msi');
  const rebuilt = stageRelease({ root, repo: 'owner/project' });
  assert.match(
    rebuilt.manifest.platforms['windows-x86_64'].url,
    /^https:\/\/github\.com\/owner\/project\//,
  );
});

test('unsafe or missing repositories are rejected before staging', (t) => {
  const { root, fallback } = fixture(t);
  writeFileSync(fallback, '');
  assert.throws(() => stageRelease({ root }), /owner\/repo/);
  for (const slug of [
    '',
    '/repo',
    '../repo',
    'org/..',
    'org/a/b',
    'org/a?foo=bar',
    'org/a#frag',
    'org/repo.git',
    'https://example.org/a/b',
    'owner\\repo',
    'a/b%2f',
  ]) {
    assert.throws(() => repository(slug), /owner\/repo/);
  }
  assert.equal(existsSync(join(root, 'release')), false);
});

test('missing installers or signatures, malformed signatures and stale metadata fail closed', (t) => {
  const { root, paths, version, nsis, msi } = fixture(t);
  const sigFile = paths.msi + '.sig';
  for (const malformed of ['fake', fakeSignature(nsis, version), fakeSignature(msi, '1.4.0')]) {
    writeFileSync(sigFile, malformed);
    assert.throws(() => stageRelease({ root }), /签名/);
  }
  rmSync(sigFile);
  assert.throws(() => stageRelease({ root }), /缺少文件/);
  writeFileSync(sigFile, fakeSignature(msi, version));
  rmSync(paths.nsis);
  assert.throws(() => stageRelease({ root }), /缺少文件/);
  assert.equal(existsSync(join(root, 'release')), false);
});

test('bad versions and unrelated release files cannot be staged', (t) => {
  const { root, config, version } = fixture(t);
  for (const bad of ['../1.5.0', 'v1.5.0', '1.5', '01.2.3', null]) {
    writeFileSync(config, JSON.stringify({ version: bad }));
    assert.throws(() => stageRelease({ root }), /版本号/);
  }
  writeFileSync(config, JSON.stringify({ version }));
  const { output } = stageRelease({ root });
  const unknown = join(output, 'other.txt');
  writeFileSync(unknown, 'other');
  assert.throws(() => stageRelease({ root }), /预期外/);
  assert.equal(readFileSync(unknown, 'utf8'), 'other');
});
