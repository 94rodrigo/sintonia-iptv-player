import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connect, poll } from './browser.mjs';

const root = path.resolve(import.meta.dirname, '..');
const folder = path.join(root, '.cache/simulators');

/** Of each version of webOS TV, in the folder where the guide says to put them. */
export const simulators = existsSync(folder)
  ? readdirSync(folder).sort((a, b) => Number(b) - Number(a))
  : [];

/** The file of LG, unpacked: opened as it is, it asks for an old library of the system. */
async function unpacked(version) {
  const own = path.join(folder, version);
  const inside = path.join(own, 'squashfs-root');
  if (existsSync(path.join(inside, 'AppRun'))) return inside;
  const [name] = readdirSync(own, { recursive: true }).filter((file) => /\.appimage$/i.test(file));
  if (!name) throw new Error(`Falta o arquivo .AppImage em .cache/simulators/${version}.`);
  const file = path.join(own, name);
  chmodSync(file, 0o755);
  const unpacking = spawn(file, ['--appimage-extract'], { cwd: own, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    unpacking.once('error', reject);
    unpacking.once('close', resolve);
  });
  return inside;
}

/**
 * Opens the app in the Simulator of LG, in a window on the screen, with a
 * temporary profile. Gives the page of the app, as `openBrowser` does.
 */
export async function openSimulator(version, extraArguments = []) {
  const home = await unpacked(version);
  const app = path.join(root, 'app/dist');
  const profile = mkdtempSync(path.join(tmpdir(), 'sintonia-simulator-'));
  const args = [
    // It only takes the app in the first place.
    app,
    '{}',
    '--ozone-platform=x11',
    // LG says to open it this way on current Ubuntu. It opens only our own files.
    '--no-sandbox',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    ...extraArguments,
  ];
  const simulator = spawn(path.join(home, 'AppRun'), args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    // It saves its own settings, which must not stay in the folder of the user.
    env: { ...process.env, APPDIR: home, XDG_CONFIG_HOME: profile },
    // A group of its own, so that all of its processes end with it.
    detached: true,
  });
  const exited = new Promise((resolve) => simulator.once('close', resolve));
  const end = () => {
    try {
      process.kill(-simulator.pid, 'SIGKILL');
    } catch {
      // It had ended.
    }
  };
  // Its window must not stay on the screen when this ends before it.
  process.once('exit', end);
  const close = async () => {
    process.off('exit', end);
    end();
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const port = await new Promise((resolve, reject) => {
      let output = '';
      simulator.stderr.on('data', (chunk) => {
        output += chunk;
        const match = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(output);
        if (match) resolve(match[1]);
      });
      simulator.once('error', reject);
      simulator.once('close', () => reject(new Error(`O Simulator não abriu:\n${output}`)));
    });
    const found = await poll(
      async () => {
        const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        return targets.find(({ url }) => url.includes('/app/dist/'));
      },
      Boolean,
      200,
    );
    if (!found) throw new Error('O Simulator abriu sem o app.');
    // What the app is told is the engine of the TV, which may not be this one.
    const { Browser: engine } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const page = await connect(found.webSocketDebuggerUrl);
    return { page, close, pid: simulator.pid, engine };
  } catch (error) {
    await close();
    throw error;
  }
}
