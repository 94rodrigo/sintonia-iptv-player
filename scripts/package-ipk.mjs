import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'build');
mkdirSync(output, { recursive: true });

// The bundle is already minified for Chromium 68. A second pass by the CLI
// could change its syntax, so it stays off.
execFileSync(
  path.join(root, 'node_modules/.bin/ares-package'),
  ['--no-minify', path.join(root, 'app/dist'), '--outdir', output],
  // The CLI records USER as the owner of every file in the public package.
  { stdio: 'inherit', cwd: root, env: { ...process.env, USER: 'sintonia' } },
);
