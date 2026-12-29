import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

const root = path.resolve(import.meta.dirname, '..');
export const node8 = path.join(root, '.cache/node8/package/bin/node');

/** Page side of the Luna bus. */
const BRIDGE = `
  window.lunaCalls = {};
  window.lunaReply = (id, body) => {
    const bridge = lunaCalls[id];
    if (bridge && bridge.onservicecallback) bridge.onservicecallback(JSON.stringify(body));
  };
  window.PalmServiceBridge = class {
    call(uri, parameters) {
      this.id = Date.now() + Math.floor(Math.random() * 1e6);
      lunaCalls[this.id] = this;
      console.debug('luna', JSON.stringify({ id: this.id, uri, payload: JSON.parse(parameters) }));
    }
    cancel() { console.debug('luna', JSON.stringify({ id: this.id, cancel: true })); }
  };
`;

/**
 * Runs the packaged service in the Node of the TV, and links it to a page the
 * way the TV would. Returns a function that ends the service.
 */
export async function bridgeService(tab, folder, onReply = (body) => body) {
  const service = spawn(node8, [path.join(folder, 'main.js')], {
    env: { ...process.env, NODE_PATH: path.join(root, 'service/test/fake') },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  // Chromium 68 has no Runtime.addBinding, so the calls leave by the console.
  tab.on('Runtime.consoleAPICalled', ({ args }) => {
    if (args[0]?.value === 'luna') service.stdin.write(`${args[1].value}\n`);
  });
  createInterface({ input: service.stdout }).on('line', (line) => {
    const { id, body } = JSON.parse(line);
    void tab.evaluate(`lunaReply(${id}, ${JSON.stringify(onReply(body))})`).catch(() => {});
  });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: BRIDGE });
  return () => service.kill();
}
