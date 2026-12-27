// Stage a public GitHub release locally. Signing belongs to tauri build.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';

const here = fileURLToPath(import.meta.url);
const defaultRoot = dirname(dirname(here));
const readText = (file) =>
  readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim();
const semver = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export function repository(value) {
  const name = value.trim();
  const [owner, repo] = name.split('/');
  if (
    name.split('/').length !== 2 ||
    !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(owner) ||
    !/^[a-z\d._-]{1,100}$/i.test(repo) ||
    repo === '.' ||
    repo === '..' ||
    /\.git$/i.test(repo)
  ) {
    throw new Error('请指定公开 GitHub 仓库，格式为 owner/repo。');
  }
  return name;
}

function regularFile(file, max = Infinity) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || !info.size || info.size > max) {
    throw new Error('缺少文件或文件大小异常：' + file);
  }
}

// Only check the signed metadata for release assembly. The desktop updater
// verifies authenticity against the embedded public key before installation.
function signatureFor(file, asset, version) {
  regularFile(file, 8192);
  const signature = readText(file);
  const decoded = Buffer.from(signature, 'base64');
  const lines = decoded.toString('utf8').trimEnd().split(/\r?\n/);
  if (
    decoded.toString('base64') !== signature ||
    lines.length !== 4 ||
    !lines[0].startsWith('untrusted comment: ') ||
    !/^[A-Za-z0-9+/]{99}=$/.test(lines[1]) ||
    !lines[2].startsWith('trusted comment: ') ||
    !/^[A-Za-z0-9+/]{86}==$/.test(lines[3])
  ) {
    throw new Error('Tauri 更新签名格式错误：' + asset);
  }
  const fields = lines[2].slice('trusted comment: '.length).split('\t');
  if (
    fields.find((f) => f.startsWith('version:')) !== 'version:' + version ||
    fields.find((f) => f.startsWith('file:')) !== 'file:' + asset
  ) {
    throw new Error('签名版本或文件名不匹配，请重新构建：' + asset);
  }
  return signature;
}

function ensureDirectory(path) {
  if (!existsSync(path)) mkdirSync(path);
  if (!lstatSync(path).isDirectory()) throw new Error('发布目录不可为链接：' + path);
}

export function stageRelease({ root = defaultRoot, repo, notes } = {}) {
  const tauri = join(root, 'src-tauri');
  const fallback = join(tauri, 'update-repository.txt');
  const slug = repository(repo ?? (existsSync(fallback) ? readText(fallback) : ''));
  const { version } = JSON.parse(readText(join(tauri, 'tauri.conf.json')));
  if (typeof version !== 'string' || !semver.test(version)) {
    throw new Error('稳定版版本号应为 major.minor.patch。');
  }
  const tag = 'v' + version;
  const prefix = 'https://github.com/' + slug + '/releases/download/' + tag + '/';
  const files = new Map();
  const platform = (kind, suffix) => {
    const name = 'MeetScribe_' + version + '_x64' + suffix;
    const file = join(tauri, 'target', 'release', 'bundle', kind, name);
    regularFile(file);
    const signature = signatureFor(file + '.sig', name, version);
    files.set(name, readFileSync(file));
    files.set(name + '.sig', signature);
    return { url: prefix + name, signature };
  };
  const nsis = platform('nsis', '-setup.exe');
  const msi = platform('msi', '_en-US.msi');
  let releaseNotes = '';
  if (notes) {
    regularFile(notes, 128 * 1024);
    releaseNotes = readText(notes);
    if (
      !/\.(md|txt)$/i.test(notes) ||
      /PRIVATE KEY-----|untrusted comment:.*secret key/i.test(releaseNotes)
    ) {
      throw new Error('请使用仅含公开更新说明的 Markdown 或 TXT 文件。');
    }
  }
  const manifest = {
    version,
    notes: releaseNotes,
    pub_date: new Date().toISOString(),
    platforms: {
      'windows-x86_64': nsis,
      'windows-x86_64-nsis': nsis,
      'windows-x86_64-msi': msi,
    },
  };
  files.set('latest.json', JSON.stringify(manifest, null, 2) + '\n');

  const parent = join(root, 'release');
  const output = join(parent, version);
  ensureDirectory(parent);
  ensureDirectory(output);
  for (const entry of readdirSync(output, { withFileTypes: true })) {
    if (!entry.isFile() || !files.has(entry.name)) {
      throw new Error('目录中含预期外的文件，请使用干净的发布目录：' + output);
    }
  }
  // Replace each file atomically, publishing the manifest last.
  for (const [name, data] of files) {
    const tmp = join(output, '.' + randomUUID() + '.tmp');
    writeFileSync(tmp, data, { flag: 'wx' });
    renameSync(tmp, join(output, name));
  }
  return { output, slug, tag, manifest };
}

if (process.argv[1] && resolve(process.argv[1]) === here) {
  try {
    const { values, positionals } = parseArgs({
      options: { repo: { type: 'string' }, notes: { type: 'string' }, help: { type: 'boolean' } },
      allowPositionals: true,
    });
    if (values.help) {
      console.log('node scripts/github-release.mjs [owner/repo] [--notes release-notes.md]');
    } else {
      if (positionals.length > 1 || (positionals.length && values.repo !== undefined)) {
        throw new Error('请只指定一次仓库名称。');
      }
      const staged = stageRelease({ repo: values.repo ?? positionals[0], notes: values.notes });
      console.log('已生成 ' + staged.slug + ' 的 ' + staged.tag + ' 发布文件，尚未上传。');
      console.log(staged.output);
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
