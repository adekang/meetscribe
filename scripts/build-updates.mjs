import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageRelease } from './github-release.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = file => readFileSync(file,'utf8').trim();
const config = JSON.parse(read(join(root,'src-tauri','tauri.conf.json')));
const repo = read(join(root, 'src-tauri','update-repository.txt'));
const pkg = JSON.parse(read(join(root,'package.json')));
const cargo = read(join(root,'src-tauri','Cargo.toml')).match(/^version\s*=\s*"([^"]+)"/m)?.[1];
if (config.version!==pkg.version || config.version!==cargo) throw new Error('请先统一三个版本号。');
if (config.plugins.updater.endpoints[0] !== 'https://github.com/'+repo+'/releases/latest/download/latest.json' ||
    config.plugins.updater.requireSignedVersion!==true || !config.bundle.createUpdaterArtifacts) throw new Error('更新源或签名配置不匹配。');
const key = process.env.TAURI_SIGNING_PRIVATE_KEY || join(homedir(),'.tauri','meetscribe','updater.key');
if (!existsSync(key) || read(key+'.pub')!==config.plugins.updater.pubkey)
  throw new Error('请恢复原签名密钥及对应的 .pub 文件。TAURI_SIGNING_PRIVATE_KEY 只接收文件路径。');
const proc=spawnSync(process.execPath, [join(root,'node_modules','@tauri-apps','cli','tauri.js'),'build','--ci'], {
  cwd:root,stdio:'inherit',
  env:{...process.env,TAURI_SIGNING_PRIVATE_KEY:key,TAURI_SIGNING_PRIVATE_KEY_PASSWORD:process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD??''}
});
if(proc.error) throw proc.error;
if(proc.status!==0) process.exit(proc.status??1);
const notes = join(root,'release-notes',config.version+'.md');
const result=stageRelease({root,notes:existsSync(notes)?notes:undefined});
console.log('本地签名发布包已就绪，未上传：'+result.output);
