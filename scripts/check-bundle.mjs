import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import stylelint from 'stylelint';

const root = path.resolve(import.meta.dirname, '..');

/** Chromium 68 covers ES2019 syntax. Anything newer fails to parse. */
export function checkScript(code) {
  try {
    parse(code, { ecmaVersion: 2019, sourceType: 'script' });
    return [];
  } catch (error) {
    return [`sintaxe não suportada no Chromium 68: ${error.message}`];
  }
}

export function checkHtml(source) {
  const html = source.replace(/<!--[\s\S]*?-->/g, '');
  const problems = [];
  if (/<style\b/i.test(html) || /<script\b(?![^>]*\ssrc\s*=)/i.test(html)) {
    problems.push('script ou estilo inline não passa pelas verificações');
  }
  if (/type\s*=\s*["']?module/i.test(html)) problems.push('type="module" não carrega em file://');
  if (/\bcrossorigin\b/i.test(html)) problems.push('crossorigin falha em file://');
  if (/(src|href)=["']?(\/|https?:)/i.test(html)) problems.push('recurso com caminho absoluto');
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

async function main() {
  const dist = path.resolve(root, process.argv[2] ?? 'app/dist');
  const files = await readdir(dist, { recursive: true });
  let failed = !files.includes('index.html');
  if (failed) console.error('index.html ausente. Rode npm run build.');
  for (const file of files) {
    const check = CHECKS[path.extname(file)];
    if (!check) continue;
    const content = await readFile(path.join(dist, file), 'utf8');
    const problems = await check(content);
    for (const problem of problems) console.error(`${file}: ${problem}`);
    if (problems.length > 0) failed = true;
    else console.log(`${file}: ok (${(Buffer.byteLength(content) / 1024).toFixed(0)} KB)`);
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
