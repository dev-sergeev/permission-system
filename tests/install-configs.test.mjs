import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = dirname(dirname(fileURLToPath(import.meta.url)));
const ids = ['pi-permission-system', 'pi-permission-auto-review'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('installer updates stock configs but preserves custom and linked files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'permission-installer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'project');
  const agent = join(root, 'agent');
  const pkg = join(root, 'package');
  await Promise.all([mkdir(project), mkdir(join(pkg, 'scripts'), { recursive: true }), mkdir(join(pkg, 'examples'), { recursive: true })]);
  await copyFile(join(source, 'scripts/install-configs.mjs'), join(pkg, 'scripts/install-configs.mjs'));
  for (const id of ids) await copyFile(join(source, 'examples', `${id}.config.json`), join(pkg, 'examples', `${id}.config.json`));
  const run = (args, extra = {}) => {
    const result = spawnSync(process.execPath, [join(pkg, 'scripts/install-configs.mjs'), ...args], {
      cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agent, ...extra }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stderr;
  };
  const config = (scope, id) => join(scope, 'extensions', id, 'config.json');
  const example = id => join(pkg, 'examples', `${id}.config.json`);
  const projectScope = join(project, '.pi');
  run(['--project']);
  for (const id of ids) assert.deepEqual(await readFile(config(projectScope, id)), await readFile(example(id)));
  run(['--global']);
  for (const id of ids) assert.deepEqual(await readFile(config(agent, id)), await readFile(example(id)));

  // A formerly tracked .pi config included a provider and model in the current example.
  const reviewer = await readFile(example(ids[1]), 'utf8');
  const tracked = reviewer.replace('  "preset": "codex",\n', '  "preset": "codex",\n  "provider": "openai",\n  "model": "gpt-6.1-terra",\n');
  assert.equal(digest(tracked), '431eca47dfce61963517f90a753ea34a2bef1c5ff96bdfa262c1ecc9ba895552');
  await writeFile(config(projectScope, ids[1]), tracked);
  run(['--project']);
  assert.equal(await readFile(config(projectScope, ids[1]), 'utf8'), reviewer);

  // The current released example is a known stock hash even after a later package changes it.
  for (const id of ids) await writeFile(example(id), `${await readFile(example(id), 'utf8')}\n`);
  run(['--project']);
  for (const id of ids) assert.deepEqual(await readFile(config(projectScope, id)), await readFile(example(id)));

  const custom = Buffer.from('{ "operator": true }\r\n');
  await writeFile(config(projectScope, ids[0]), custom);
  assert.match(run(['--project']), /divergent custom config/);
  assert.deepEqual(await readFile(config(projectScope, ids[0])), custom);

  const outside = join(root, 'outside');
  await writeFile(outside, 'outside');
  const target = config(projectScope, ids[1]);
  await rm(target);
  await symlink(outside, target);
  assert.match(run(['--project']), /unsafe/);
  assert.equal(await readFile(outside, 'utf8'), 'outside');
  await rm(target);
  await link(outside, target);
  assert.match(run(['--project']), /unsafe/);
  assert.equal(await readFile(outside, 'utf8'), 'outside');
});

test('installer rejects linked directories and ignores unrelated postinstalls', async t => {
  const root = await mkdtemp(join(tmpdir(), 'permission-installer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'project');
  const outside = join(root, 'outside');
  await Promise.all([mkdir(project), mkdir(outside)]);
  await symlink(outside, join(project, '.pi'), 'dir');
  const script = join(source, 'scripts/install-configs.mjs');
  const run = (args, extra = {}) => spawnSync(process.execPath, [script, ...args], {
    cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: join(root, 'agent'), ...extra }, encoding: 'utf8',
  });
  const explicit = run(['--project']);
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.match(explicit.stderr, /not a safe directory/);
  await assert.rejects(readFile(join(outside, 'extensions', ids[0], 'config.json')), { code: 'ENOENT' });
  const automatic = run([], { npm_lifecycle_event: 'postinstall', INIT_CWD: project, npm_config_local_prefix: root });
  assert.equal(automatic.status, 0, automatic.stderr);
  await assert.rejects(readFile(join(outside, 'extensions', ids[0], 'config.json')), { code: 'ENOENT' });
});

test('automatic installs select only the matching npm scope', async t => {
  const root = await mkdtemp(join(tmpdir(), 'permission-installer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'project');
  const agent = join(root, 'agent');
  const localPrefix = join(project, '.pi', 'npm');
  const globalPrefix = join(agent, 'npm');
  await Promise.all([mkdir(localPrefix, { recursive: true }), mkdir(globalPrefix, { recursive: true })]);
  const run = prefix => {
    const result = spawnSync(process.execPath, [join(source, 'scripts/install-configs.mjs')], {
      cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: agent, npm_lifecycle_event: 'postinstall',
        INIT_CWD: project, npm_config_local_prefix: prefix }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  };
  run(localPrefix);
  for (const id of ids) {
    assert.deepEqual(await readFile(join(project, '.pi', 'extensions', id, 'config.json')), await readFile(join(source, 'examples', `${id}.config.json`)));
    await assert.rejects(readFile(join(agent, 'extensions', id, 'config.json')), { code: 'ENOENT' });
  }
  run(globalPrefix);
  for (const id of ids) assert.deepEqual(await readFile(join(agent, 'extensions', id, 'config.json')), await readFile(join(source, 'examples', `${id}.config.json`)));
});
