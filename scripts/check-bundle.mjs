import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import stylelint from 'stylelint';

const root = path.resolve(import.meta.dirname, '..');

/** Shorter texts are messages and patterns, never a whole worker. */
const EMBEDDED_SIZE = 2000;

/** Code of the workers, which the bundle carries as text. */
function embeddedScripts(tree) {
  const found = [];
  const visit = (node) => {
    if (typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const text = node.type === 'TemplateElement' ? node.value.cooked : node.value;
    if (typeof text === 'string' && text.length > EMBEDDED_SIZE && /\bonmessage\b/.test(text)) {
      found.push(text);
    }
    Object.values(node).forEach(visit);
  };
  visit(tree);
  return found;
}

/** Chromium 68 covers ES2019 syntax. Anything newer fails to parse. */
export function checkScript(code) {
  let tree;
  try {
    tree = parse(code, { ecmaVersion: 2019, sourceType: 'script' });
  } catch (error) {
    return [`sintaxe não suportada no Chromium 68: ${error.message}`];
  }
  return embeddedScripts(tree).flatMap((worker) =>
    checkScript(worker).map((problem) => `no worker, ${problem}`),
  );
}

export function checkHtml(source) {
  const html = source.replace(/<!--[\s\S]*?-->/g, '');
  const problems = [];
  if (/<style\b/i.test(html) || /<script\b(?![^>]*\ssrc\s*=)/i.test(html)) {
    problems.push('script ou estilo inline não passa pelas verificações');
  }
  if (/type\s*=\s*["']?module/i.test(html)) problems.push('type="module" não carrega em file://');
  if (/\bcrossorigin\b/i.test(html)) problems.push('crossorigin falha em file://');
  // A link to another site is not something that the page needs to open.
  const resources = html.replace(/<a\s[^>]*>/gi, '');
  if (/(src|href)=["']?(\/|https?:)/i.test(resources))
    problems.push('recurso com caminho absoluto');
  if (!/<script\b[^>]*\ssrc\s*=/i.test(html)) problems.push('nenhum script encontrado');
  return problems;
}

export async function checkCss(code) {
  const { results } = await stylelint.lint({
    code,
    configFile: path.join(root, 'stylelint.compat.config.js'),
  });
  return results.flatMap(({ warnings }) => warnings.map(({ text }) => text));
}

const CHECKS = { '.js': checkScript, '.html': checkHtml, '.css': checkCss };

/** Whether the code carries a worker that these checks can read. */
export const hasWorker = (code) =>
  embeddedScripts(parse(code, { ecmaVersion: 'latest', sourceType: 'script' })).length > 0;

/** Prints what is wrong in a built app. Resolves to whether all of it is right. */
export async function checkDist(dist, { worker = false } = {}) {
  const files = await readdir(dist, { recursive: true });
  let failed = !files.includes('index.html');
  if (failed)
    console.error(`${path.relative(root, dist)}: index.html ausente. Rode npm run build.`);
  for (const file of files) {
    const check = CHECKS[path.extname(file)];
    if (!check) continue;
    const content = await readFile(path.join(dist, file), 'utf8');
    const problems = await check(content);
    for (const problem of problems) console.error(`${file}: ${problem}`);
    if (problems.length > 0) failed = true;
    else console.log(`${file}: ok (${(Buffer.byteLength(content) / 1024).toFixed(0)} KB)`);
  }
  if (worker && !hasWorker(await readFile(path.join(dist, 'app.js'), 'utf8'))) {
    console.error('app.js: o worker não foi encontrado, e por isso não foi verificado');
    failed = true;
  }
  return !failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const isApp = await checkDist(path.join(root, 'app/dist'), { worker: true });
  const isPage = await checkDist(path.join(root, 'build/page'));
  if (!isApp || !isPage) process.exitCode = 1;
}
