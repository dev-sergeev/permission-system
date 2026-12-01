import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { getAgentDir } from '@earendil-works/pi-coding-agent';

export async function initConfigs(ctx, scope) {
  if (!ctx.hasUI || !ctx.isProjectTrusted()) {
    ctx.ui.notify('Config initialization requires an interactive, trusted project.', 'warning');
    return;
  }
  if (!scope) {
    const choice = await ctx.ui.select('Initialize Gate and Auto Review configs', ['Project', 'Global']);
    if (!choice) return;
    scope = choice === 'Project' ? '--project' : '--global';
  }
  const agentDir = resolve(getAgentDir());
  const root = scope === '--project' ? join(ctx.cwd, '.pi') : agentDir;
  const targets = ['pi-permission-system', 'pi-permission-auto-review'].map(id => join(root, 'extensions', id, 'config.json'));
  if (!await ctx.ui.confirm(`Initialize ${scope.slice(2)} configs?`, `${targets.join('\n')}\nCreate missing files and update unchanged stock copies. Keep custom files.`)) return;

  try {
    const script = fileURLToPath(new URL('../scripts/install-configs.mjs', import.meta.url));
    const { stderr } = await promisify(execFile)(process.execPath, [script, scope], {
      cwd: ctx.cwd, env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
    });
    const warning = stderr.trim();
    ctx.ui.notify(`${warning || 'Gate and Auto Review configs are ready.'}\nUse /reload to load configs from disk.`, warning ? 'warning' : 'info');
  } catch (error) {
    ctx.ui.notify(`Config initialization failed: ${error.message}`, 'error');
  }
}
