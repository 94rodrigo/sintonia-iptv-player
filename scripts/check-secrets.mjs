import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');

/** Reserved hosts that can only be test data. */
const TEST_HOST = /^(localhost|127\.0\.0\.1|([\w-]+\.)*(example(\.(com|org|net))?|test|invalid))$/i;
/** Documentation sites whose addresses look like /user/password/id. */
const DOC_HOST =
  /(^|\.)(lge\.com|github\.com|githubusercontent\.com|opensubtitles\.(com|org)|npmjs\.com|mozilla\.org|chromium\.org|googlesource\.com)$/i;

const HOST = '([\\w.-]+)(?::\\d+)?';
const CREDENTIAL = 'pass|pwd|passwd|password|passphrase|token|secret|api[-_]?key';

/** The first group is always the host. */
const URL_RULES = [
  {
    rule: 'URL com usuário e senha',
    pattern: /\b[a-z][\w+.-]*:\/\/[^\s/:@"'`]+:[^\s/@"'`]+@([\w.-]+)/gi,
  },
  {
    rule: 'URL de painel com credenciais',
    pattern: new RegExp(`${HOST}/(?:[\\w.-]+/)*\\w+\\.php\\?\\S*\\b(?:username|password)=`, 'gi'),
  },
  {
    rule: 'URL com senha ou chave no endereço',
    pattern: new RegExp(`://${HOST}[^\\s"'\`<>]*[?&;](?:${CREDENTIAL})=[^\\s"'\`<>&$\\{]`, 'gi'),
  },
  {
    rule: 'URL de stream com credenciais no caminho',
    pattern: new RegExp(`://${HOST}/(?:live|movie|series|timeshift|hlsr)/[^\\s/]+/[^\\s/]+/`, 'gi'),
  },
  {
    rule: 'URL de stream com credenciais no caminho',
    pattern: new RegExp(
      `://${HOST}/[^\\s/]+/[^\\s/]+/\\d+(?:\\.(?:ts|m3u8|mp4|mkv|avi|flv))?(?![\\w/-])`,
      'gi',
    ),
    allow: DOC_HOST,
  },
  {
    rule: 'URL de lista real',
    pattern: new RegExp(`://${HOST}/[^\\s"'\`<>]*\\.m3u8?\\b`, 'gi'),
  },
];

const VALUE_RULES = [
  {
    // A digit is required so that labels such as "password": "Password" pass.
    rule: 'senha ou chave preenchida',
    pattern: new RegExp(
      `(?:${CREDENTIAL})["']?(?:\\s*:\\s*string)?\\s*[:=]\\s*["'\`](?=[^"'\`\\s]*\\d)[^"'\`\\s]{6,}["'\`]`,
      'i',
    ),
  },
  {
    rule: 'senha ou chave preenchida',
    pattern: new RegExp(
      `^\\s*(?:export\\s+)?\\w*(?:${CREDENTIAL})\\s*[:=]\\s*(?=\\S*\\d)[\\w+/=-]{6,}\\s*$`,
      'i',
    ),
  },
  { rule: 'senha ou chave preenchida', pattern: /API_KEY\s*=\s*[\w-]{8,}/ },
  { rule: 'token', pattern: /\bBearer\s+[\w.-]{20,}/i },
  { rule: 'token', pattern: /\beyJ[\w-]{10,}\.[\w-]{10,}\./ },
  { rule: 'token', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { rule: 'chave privada', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
];

/** Also reads HTML-escaped and percent-encoded addresses. */
function decoded(line) {
  const text = line.replace(/&amp;/gi, '&');
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function problemsIn(line) {
  const found = new Set();
  for (const text of new Set([line, decoded(line)])) {
    for (const { rule, pattern, allow } of URL_RULES) {
      for (const [, host] of text.matchAll(pattern)) {
        if (!TEST_HOST.test(host) && !allow?.test(host)) found.add(rule);
      }
    }
    for (const { rule, pattern } of VALUE_RULES) if (pattern.test(text)) found.add(rule);
  }
  return [...found];
}

/**
 * Reports the line and rule only. Never the value, which could be a secret.
 * `known` are the real ones of this computer, which may be anywhere.
 */
export function findSecrets(content, known = []) {
  return content.split('\n').flatMap((line, index) => {
    const rules = problemsIn(line);
    if (known.some((secret) => line.includes(secret))) rules.push('chave de app/.env.local');
    return rules.map((rule) => ({ line: index + 1, rule }));
  });
}

/** The values of a file of variables. Short ones would be found everywhere. */
export const valuesOf = (variables) =>
  variables
    .split('\n')
    .map((line) => /^\s*[\w.]+\s*=\s*["']?([^"'\s#]{8,})/.exec(line)?.[1])
    .filter(Boolean);

const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const list = (...args) =>
  git(...args, '-z')
    .split('\0')
    .filter(Boolean);

function workingCopy(file) {
  try {
    return readFileSync(path.join(root, file), 'utf8');
  } catch (error) {
    // Deleted in the working tree but still in the index, or never created.
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

function main() {
  const files = list('ls-files', '--cached', '--others', '--exclude-standard').filter(
    (file) => file !== 'package-lock.json',
  );
  // What will be committed can differ from what is on disk.
  const stagedDiffers = new Set(list('diff', '--name-only'));
  const known = valuesOf(workingCopy('app/.env.local'));
  const problems = new Set();
  for (const file of files) {
    const versions = [workingCopy(file)];
    if (stagedDiffers.has(file)) versions.push(git('show', `:${file}`));
    for (const content of versions) {
      for (const { line, rule } of findSecrets(content, known))
        problems.add(`${file}:${line}: ${rule}`);
    }
  }
  for (const problem of problems) console.error(problem);
  console.log(`${files.length} arquivos verificados, ${problems.size} problema(s).`);
  if (problems.size > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
