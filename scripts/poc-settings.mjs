import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';

/** POC_PORT avoids a clash with a server that is already running. */
export const PORT = Number(process.env.POC_PORT) || 8090;
export const reportsDir = path.resolve(import.meta.dirname, '../build/poc');

const OTHER_NETWORKS =
  /^(docker|br-|veth|virbr|vbox|vmnet|lxc|lxd|cni|tun|tap|wg|tailscale|zt|nordlynx|proton|ppp)/;

export function chooseAddress(interfaces) {
  const found = Object.entries(interfaces)
    .filter(([name]) => !OTHER_NETWORKS.test(name))
    .flatMap(([, addresses]) => addresses)
    .filter(({ family, internal }) => family === 'IPv4' && !internal)
    .map(({ address }) => address);
  if (found.length === 1) return found[0];
  throw new Error(
    found.length === 0
      ? 'Nenhuma rede encontrada. Conecte o computador à rede da TV.'
      : `Há mais de uma rede: ${found.join(', ')}. Escolha a da TV: HOST=${found[0]} npm run poc`,
  );
}

/** Address the TV will use. HOST=... chooses it by hand. */
export const lanAddress = () => process.env.HOST || chooseAddress(networkInterfaces());

/** Kept between runs, so that an app already on the TV keeps working. */
export function readToken() {
  const file = path.join(reportsDir, 'token');
  if (!existsSync(file)) {
    mkdirSync(reportsDir, { recursive: true });
    writeFileSync(file, randomBytes(16).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8');
}

/** The newest result of each test wins, and no test is lost. */
export function mergeReport(previous, report) {
  const results = new Map(previous?.results?.map((result) => [result.id, result]));
  for (const result of report.results) results.set(result.id, result);
  return { userAgent: report.userAgent, results: [...results.values()] };
}

/** Text from the network, without the codes that control a terminal. */
// eslint-disable-next-line no-control-regex
export const printable = (text) => String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
