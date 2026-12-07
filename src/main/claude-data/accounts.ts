import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Account } from '../../shared/ipc'
import { CLAUDE_DIR } from './paths'

/** Conta do Claude Code = uma pasta de configuração (`CLAUDE_CONFIG_DIR`), com login próprio (D-019). */
export interface ClaudeAccount extends Account {
  dir: string
}

export const DEFAULT_ACCOUNT_ID = 'padrao'

const EXTRA_DIR = /^\.claude-([A-Za-z0-9._-]{1,40})$/

/**
 * Contas disponíveis: a padrão (`~/.claude`, ou `CLAUDE_CONFIG_DIR` se o app herdou um) e
 * cada `~/.claude-<nome>` que tenha login (`.credentials.json`). Pastas sem login, como
 * restos de teste, ficam de fora. O nome exibido é o sufixo da pasta.
 */
export function detectAccounts(): ClaudeAccount[] {
  const accounts: ClaudeAccount[] = [{ id: DEFAULT_ACCOUNT_ID, label: 'padrão', dir: CLAUDE_DIR, isDefault: true }]
  let names: string[] = []
  try {
    names = readdirSync(homedir())
  } catch {
    return accounts
  }
  for (const name of names.sort()) {
    const id = EXTRA_DIR.exec(name)?.[1]
    const dir = join(homedir(), name)
    if (!id || id === DEFAULT_ACCOUNT_ID || dir === CLAUDE_DIR) continue
    if (!existsSync(join(dir, '.credentials.json'))) continue
    accounts.push({ id, label: id, dir, isDefault: false })
  }
  return accounts
}
