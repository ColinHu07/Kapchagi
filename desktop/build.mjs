import { spawnSync } from 'node:child_process';
import electron from 'electron';
// Electron ships a current Node runtime; use it even when the shell's Node is older.
const result = spawnSync(electron, ['node_modules/vite/bin/vite.js', 'build', '--config', 'desktop/vite.config.mjs'], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(result.status ?? 1);
