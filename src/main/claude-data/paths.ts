import { homedir } from 'node:os'
import { join } from 'node:path'

/** Raiz dos dados da conta padrão do Claude Code. Só leitura (D-004). Outras contas: D-019. */
export const CLAUDE_DIR = process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude')

export const sessionsDir = (claudeDir: string): string => join(claudeDir, 'sessions')
export const projectsDir = (claudeDir: string): string => join(claudeDir, 'projects')
