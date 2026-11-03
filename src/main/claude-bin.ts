import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// ---------- Ambiente base (D-018) ----------

/**
 * Variáveis que o AppImage injeta para o próprio Electron. Não fazem sentido para os
 * programas do usuário; LD_LIBRARY_PATH apontando para as libs do AppImage pode até
 * quebrá-los.
 */
const APPIMAGE_KEYS = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'CHROME_DESKTOP', 'GIO_LAUNCHED_DESKTOP_FILE', 'GIO_LAUNCHED_DESKTOP_FILE_PID']
const APPIMAGE_LISTS = ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']
/** Variáveis do shell que descreveram o processo que leu o ambiente, não o terminal novo. */
const SHELL_VOLATILE = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'PS1', 'PROMPT_COMMAND'])

/** Remove o que o AppImage injetou e entradas repetidas de listas tipo PATH. */
function withoutAppImage(source: NodeJS.ProcessEnv): Record<string, string> {
  const appDir = source['APPDIR']
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || APPIMAGE_KEYS.includes(key)) continue
    if (APPIMAGE_LISTS.includes(key)) {
      const parts = [...new Set(value.split(delimiter).filter((p) => p && !(appDir && p.startsWith(appDir))))]
      if (parts.length > 0) env[key] = parts.join(delimiter)
      continue
    }
    env[key] = value
  }
  return env
}

let baseEnv: Record<string, string> = withoutAppImage(process.env)

const MARK = '__CONDUCTOR_ENV__'

/**
 * Aberto pelo menu do sistema, o app herda o ambiente da sessão gráfica, sem o que o
 * `~/.bashrc` configura (nvm, pyenv, PATHs extras). Como o VS Code, o app pergunta uma
 * vez ao shell do usuário (interativo + login) qual é o ambiente dele e usa esse
 * ambiente nos terminais. Se falhar ou demorar, segue com o ambiente herdado.
 */
export function loadShellEnvironment(timeoutMs = 5000): Promise<void> {
  const shell = process.env['SHELL'] || '/bin/bash'
  const command = `printf '${MARK}'; env -0; printf '${MARK}'`
  return new Promise((resolve) => {
    execFile(shell, ['-ilc', command], { env: baseEnv, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      const start = stdout.indexOf(MARK)
      const end = stdout.lastIndexOf(MARK)
      if (error || start < 0 || end <= start) return resolve()
      const loaded: Record<string, string> = {}
      for (const entry of stdout.slice(start + MARK.length, end).split('\0')) {
        const eq = entry.indexOf('=')
        if (eq > 0 && !SHELL_VOLATILE.has(entry.slice(0, eq))) loaded[entry.slice(0, eq)] = entry.slice(eq + 1)
      }
      if (loaded['PATH']) baseEnv = withoutAppImage({ ...baseEnv, ...loaded })
      resolve()
    }).stdin?.end()
  })
}

/**
 * Caminho do binário `claude`. Procura no PATH e depois nos locais de instalação
 * padrão. Aberto pelo menu do sistema (.desktop), o app costuma herdar um PATH
 * sem `~/.local/bin`, por isso os fallbacks.
 */
export function resolveClaudeBinary(): string | null {
  const fromPath = (baseEnv['PATH'] ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, 'claude'))
  const fallbacks = [join(homedir(), '.local/bin/claude'), join(homedir(), '.claude/local/claude')]
  return [...fromPath, ...fallbacks].find(isExecutable) ?? null
}

/**
 * Variáveis que não devem vazar para o `claude` filho:
 * - as do Electron/Vite e do próprio app;
 * - as que uma sessão do Claude Code define para os processos dela. Se o app for
 *   aberto de dentro de uma sessão, o `claude` filho se acharia uma subsessão dela.
 */
const BLOCKED_PREFIXES = ['ELECTRON_', 'VITE_', 'CONDUCTOR_']
const BLOCKED_KEYS = new Set([
  'CLAUDECODE',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN'
])

export function childEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    if (BLOCKED_KEYS.has(key) || BLOCKED_PREFIXES.some((p) => key.startsWith(p))) continue
    env[key] = value
  }
  env['TERM'] = 'xterm-256color'
  env['COLORTERM'] = 'truecolor'
  return env
}
