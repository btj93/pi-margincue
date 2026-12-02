// The project's names for grounding: file paths, declared names and quoted display names, from
// git (or ripgrep outside a git work tree), run in the background. Ported from upstream
// mods/claude-code/hooks/repo-index.ts, with node:child_process in place of the Claude Code engine.

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { buildVocabulary } from './core/grounding'
import type { Vocabulary } from './core/grounding'
import { countLibraries } from './core/project'

const SOURCES = ['*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs', '*.py', '*.rs', '*.go', '*.java', '*.kt', '*.swift',
  '*.c', '*.h', '*.cc', '*.cpp', '*.hpp', '*.cs', '*.rb', '*.php', '*.lua', '*.gd', '*.vue', '*.svelte', '*.scala', '*.dart']
const EXCLUDE = [':!**/node_modules/**', ':!**/dist/**', ':!**/build/**', ':!**/vendor/**', ':!**/*.min.js']
const RG_EXCLUDE = ['!**/node_modules/**', '!**/dist/**', '!**/build/**', '!**/vendor/**', '!**/*.min.js', '!**/target/**', '!**/.venv/**']

/** Top-level declarations in most languages (POSIX classes: git grep -E has no \s). */
const DECLARATIONS = [
  '^(export[[:space:]]+)?(default[[:space:]]+)?(declare[[:space:]]+)?(abstract[[:space:]]+)?(async[[:space:]]+)?' +
    '(pub(\\([a-z]+\\))?[[:space:]]+)?(class|interface|type|enum|function|const|let|var|def|fn|struct|trait|func|module|object|protocol)' +
    '[[:space:]]+[A-Za-z_$][A-Za-z0-9_$]*',
  '^[[:space:]]*((public|private|internal|protected|static|sealed|abstract|partial|final|open|data)[[:space:]]+)*' +
    '(class|interface|struct|enum|record)[[:space:]]+[A-Za-z_][A-Za-z0-9_]*',
]
/** Quoted names people say out loud: 'South of Market', "Maya", 'Space'. */
const NAMES = '["\'`][A-Z][A-Za-z0-9]+([ -][A-Za-z0-9]+){0,4}["\'`]'
const IMPORTS = ['^(import|from)[[:space:]]+[A-Za-z_][A-Za-z0-9_]*', '"(import|from) [A-Za-z_][A-Za-z0-9_]*',
  '(from[[:space:]]+|require\\()[\'"][@A-Za-z0-9_./-]+[\'"]']
const IMPORT_FILES = ['*.py', '*.ipynb', '*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs']
const DECLARED = ['^[A-Za-z][A-Za-z0-9_.-]*', '^[[:space:]]*"[A-Za-z][A-Za-z0-9_.-]*', '^[[:space:]]*-[[:space:]]+[A-Za-z][A-Za-z0-9_.-]*',
  '"@?[a-z0-9][a-z0-9._/-]*"[[:space:]]*:[[:space:]]*"[~^]?[0-9]']
const DECLARED_FILES = ['requirements*.txt', '*/requirements*.txt', 'pyproject.toml', 'package.json', 'environment.yml']

type Run = { exitCode: number; stdout: string }

/** Runs a program without a shell. A missing program or a non-zero exit is a result, not a throw. */
function run(argv: string[], cwd: string): Promise<Run> {
  return new Promise((resolve) => {
    execFile(argv[0]!, argv.slice(1), { cwd, timeout: 20000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
      resolve({ exitCode: code, stdout: String(stdout ?? '') })
    })
  })
}

/** The home folder or a drive's root is not a project: indexing it would walk the whole disk. */
export function tooBroad(root: string): boolean {
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const at = norm(root)
  return /^(?:[a-z]:)?$/.test(at) || at === norm(homedir())
}

export async function collectVocabulary(root: string): Promise<Vocabulary | null> {
  if (tooBroad(root)) return null
  const vocab = await fromGit(root) ?? await fromRipgrep(root)
  const project = root.replace(/[\\/]+$/, '').split(/[\\/]/).pop()
  return vocab && project ? { ...vocab, project } : vocab
}

async function fromGit(root: string): Promise<Vocabulary | null> {
  const git = (args: string[]) => run(['git', '-C', root, ...args], root)
  const listed = await git(['ls-files', '--cached', '--others', '--exclude-standard'])
  if (listed.exitCode !== 0) return null
  const files = listed.stdout.split(/\r?\n/).filter(Boolean).slice(0, 80000)
  if (!files.length) return null
  // git grep exits 1 when nothing matches: its output is still the answer.
  const grep = (patterns: string[], most: number) =>
    git(['grep', '--untracked', '-I', '-n', '-o', `--max-count=${most}`, '-E', ...patterns.flatMap((p) => ['-e', p]), '--', ...SOURCES, ...EXCLUDE])
      .then((r) => r.stdout)
  const quiet = (patterns: string[], paths: string[]) =>
    git(['grep', '--untracked', '-h', '-I', '-o', '--max-count=60', '-E', ...patterns.flatMap((p) => ['-e', p]), '--', ...paths, ...EXCLUDE])
      .then((r) => r.stdout)
  const [declarations, names, imports, declared] = await Promise.all([
    grep(DECLARATIONS, 200), grep([NAMES], 100), quiet(IMPORTS, IMPORT_FILES), quiet(DECLARED, DECLARED_FILES)])
  return { ...buildVocabulary({ files, declarations, names }), libs: countLibraries(`${imports}\n${declared}`) }
}

/** A folder that is not a git work tree: ripgrep, when installed, honours its .gitignore all the same. */
async function fromRipgrep(root: string): Promise<Vocabulary | null> {
  const globs = [...SOURCES.flatMap((glob) => ['-g', glob]), ...RG_EXCLUDE.flatMap((glob) => ['-g', glob])]
  // The '.' matters: with no path, ripgrep searches its stdin whenever that is a pipe.
  const rg = (args: string[]) => run(['rg', '--no-require-git', '--no-messages', ...args, '.'], root)
  const listed = await rg(['--files', '--max-depth', '12', ...RG_EXCLUDE.flatMap((glob) => ['-g', glob])])
  if (listed.exitCode !== 0) return null
  const files = listed.stdout.split(/\r?\n/).filter(Boolean).map((path) => path.replace(/^\.\//, '')).slice(0, 80000)
  if (!files.length) return null
  const grep = (patterns: string[], most: number) =>
    rg(['--with-filename', '-n', '-o', '--no-heading', '--max-count', String(most), ...patterns.flatMap((p) => ['-e', p]), ...globs])
      .then((r) => r.stdout.replace(/^\.\//gm, ''))
  const quiet = (patterns: string[], paths: string[]) =>
    rg(['--no-filename', '-o', '--max-count', '60', ...patterns.flatMap((p) => ['-e', p]), ...paths.flatMap((glob) => ['-g', glob]),
      ...RG_EXCLUDE.flatMap((glob) => ['-g', glob])]).then((r) => r.stdout)
  const [declarations, names, imports, declared] = await Promise.all([
    grep(DECLARATIONS, 200), grep([NAMES], 100), quiet(IMPORTS, IMPORT_FILES), quiet(DECLARED, DECLARED_FILES)])
  return { ...buildVocabulary({ files, declarations, names }), libs: countLibraries(`${imports}\n${declared}`) }
}
