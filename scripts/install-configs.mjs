import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !['--project', '--global'].includes(args[0]))) {
  console.error('Usage: node scripts/install-configs.mjs [--project | --global]');
  process.exit(1);
}

const automatic = args.length === 0;
const cwd = automatic ? process.env.INIT_CWD : process.cwd();
const prefix = process.env.npm_config_local_prefix;
if (automatic && (process.env.npm_lifecycle_event !== 'postinstall' || !cwd || !isAbsolute(cwd) || !prefix || !isAbsolute(prefix))) {
  process.exit(0);
}

function agentDirectory() {
  let path = process.env.PI_CODING_AGENT_DIR;
  if (!path) return join(homedir(), '.pi', 'agent');
  if (process.platform === 'win32' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')) {
    const match = path.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i);
    if (match) path = `${match[1].toUpperCase()}:\\${match[2]?.replaceAll('/', '\\') ?? ''}`;
  }
  if (path === '~') path = homedir();
  else if (path.startsWith('~/') || (process.platform === 'win32' && path.startsWith('~\\'))) path = join(homedir(), path.slice(2));
  else if (/^file:\/\//.test(path)) path = fileURLToPath(path);
  return resolve(cwd, path);
}

function realpathIfExists(path) {
  try {
    return realpathSync(path);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
    throw error;
  }
}

function samePath(a, b) {
  if (a === undefined || b === undefined) return false;
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

const agentDir = agentDirectory();
const projectDir = join(cwd, '.pi');
let project = args[0] === '--project';
if (automatic) {
  const actual = realpathIfExists(prefix);
  const localMatch = samePath(actual, realpathIfExists(join(projectDir, 'npm')));
  const globalMatch = samePath(actual, realpathIfExists(join(agentDir, 'npm')));
  if (localMatch === globalMatch) process.exit(0);
  project = localMatch;
}

const root = project ? projectDir : agentDir;
if (project && (samePath(resolve(root), resolve(agentDir)) || samePath(realpathIfExists(root), realpathIfExists(agentDir)))) {
  console.warn(`Skipping project config installation: ${root} is the agent directory`);
  process.exit(0);
}

// Exact historical tracked configs and published examples; add each released example hash on updates.
const stock = {
  'pi-permission-system': new Set([
    '9fc94d12702f68da6fd1735c93bb5d993377785301a7514d6cc25da594390b14',
    'b0a838f1eacd475ef045f7f8e215e2df943e2ab1da5457149bc076fbdb777add',
    '25f345b6407076333b7357df56371e5d5fa75552cc00513e8ebd1fc371c96df3',
    '2a4cf0b8e5f122a153eb7db62e5ddf8ad7f1612381800a37c9de06bf5b39542a',
    '421d7011090515c97c2fc764d835fa9fd5f1f0416c7faae3af9a1647ddda7aea',
    '4f14fa1d20f842b264073e4f721fa17dfae9a94b81cc8476ca5394331e047a2d',
    'ba8a704569f255f74f2bb2b2f68516eb3b72b0fd3848cd81d6fc8c93518d2ead',
    'db8e9f9c3c0004e6310b995d20f2a96a5a94f038d42d879db52d3424c30ba46b',
    'ffe5b05c9a89cffbe664d3ee90844e12bb2251fd4fa8aea9b12f1ef40bbe51ae',
  ]),
  'pi-permission-auto-review': new Set([
    '12f210e7341997eb11c3d09f7272b414e3b8af5ba10252b23fa115a4d883e657',
    '431eca47dfce61963517f90a753ea34a2bef1c5ff96bdfa262c1ecc9ba895552',
    'b52d301b9912cd6bef45934683242034ebe9999b72adf72632bfccdbc53e56e7',
    '4aa1a77c1febdbfac1ad4fc524819df59dc2ebd5ec020b31e0ad31cf10e9e4fd',
    '66ab63eb70845c9b3ab09f17043e4f6006c10bc4af38cf071b831759e2b61020',
    '921b7e57d2b92f93cba8328b6d28013bf470d99533454c46756285653e5712fe',
    'bc97f7f9ae1fb91134be3e519f752f1821dea04219d14db4f9c4648a205d7851',
  ]),
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
const directories = [];

function checkDirectories() {
  return directories.every(([path, stat]) => {
    try {
      const current = lstatSync(path);
      return current.isDirectory() && sameFile(current, stat) && samePath(realpathSync(path), path);
    } catch {
      return false;
    }
  });
}

// Resolve the existing parent once, then reject links in each directory we create or use.
let parent = dirname(root);
const missing = [];
while (!realpathIfExists(parent)) {
  missing.unshift(parent);
  const next = dirname(parent);
  if (next === parent) throw new Error(`Cannot locate parent of ${root}`);
  parent = next;
}
let base = realpathSync(parent);
let ancestor = parse(base).root;
directories.push([ancestor, lstatSync(ancestor)]);
for (const component of relative(ancestor, base).split(sep).filter(Boolean)) {
  ancestor = join(ancestor, component);
  directories.push([ancestor, lstatSync(ancestor)]);
}
for (const name of [...missing.map(path => basename(path)), basename(root), 'extensions']) {
  if (!checkDirectories()) {
    console.warn('Skipping config installation: directory changed');
    process.exit(0);
  }
  base = join(base, name);
  try { mkdirSync(base); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = lstatSync(base);
  if (!stat.isDirectory() || !samePath(realpathSync(base), base)) {
    console.warn(`Skipping config installation: ${base} is not a safe directory`);
    process.exit(0);
  }
  directories.push([base, stat]);
}

for (const id of Object.keys(stock)) {
  const dir = join(base, id);
  if (!checkDirectories()) break;
  try { mkdirSync(dir); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const dirStat = lstatSync(dir);
  if (!dirStat.isDirectory() || !samePath(realpathSync(dir), dir)) {
    console.warn(`Skipping config installation: ${dir} is not a safe directory`);
    continue;
  }
  directories.push([dir, dirStat]);
  const target = join(dir, 'config.json');
  const example = readFileSync(new URL(`../examples/${id}.config.json`, import.meta.url));
  let original;
  let originalStat;
  try {
    originalStat = lstatSync(target);
    if (!originalStat.isFile() || originalStat.nlink !== 1) throw new Error('not a regular unlinked file');
    const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      if (!sameFile(originalStat, fstatSync(fd))) throw new Error('file changed');
      original = readFileSync(fd);
    } finally { closeSync(fd); }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn(`Skipping config installation: ${target} is unsafe or unreadable (${error.message})`);
      directories.pop();
      continue;
    }
  }
  if (original && original.equals(example)) {
    directories.pop();
    continue;
  }
  if (original && !stock[id].has(hash(original))) {
    console.warn(`Keeping divergent custom config ${target}; compare it with the current example`);
    directories.pop();
    continue;
  }
  const temporary = join(dir, `.config-${randomBytes(16).toString('hex')}.tmp`);
  let created = false;
  try {
    if (!checkDirectories()) throw new Error('directory changed');
    const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
    created = true;
    try { writeFileSync(fd, example); } finally { closeSync(fd); }
    if (!checkDirectories()) throw new Error('directory changed');
    if (original) {
      const current = lstatSync(target);
      if (!current.isFile() || current.nlink !== 1 || !sameFile(current, originalStat) ||
          current.size !== originalStat.size || current.mtimeMs !== originalStat.mtimeMs || current.ctimeMs !== originalStat.ctimeMs) {
        throw new Error('config changed');
      }
      renameSync(temporary, target);
    } else {
      linkSync(temporary, target);
      unlinkSync(temporary);
    }
    created = false;
  } catch (error) {
    console.warn(`Skipping config installation: ${target} (${error.message})`);
  } finally {
    if (created && checkDirectories()) {
      try { unlinkSync(temporary); } catch {}
    }
    directories.pop();
  }
}
