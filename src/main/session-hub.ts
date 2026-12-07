import { readFile, writeFile } from 'node:fs/promises'
import type { HistoryItem, SessionStatus, SessionUpdate, UsageSnapshot } from '../shared/ipc'
import { DEFAULT_ACCOUNT_ID, type ClaudeAccount } from './claude-data/accounts'
import { HistoryIndex, watchProjects, type SessionRecord } from './claude-data/history'
import { projectsDir, sessionsDir } from './claude-data/paths'
import { watchRegistry, type RegistryEntry } from './claude-data/registry'
import type { PtyManager } from './pty-manager'
import type { StatusUpdate } from './statusline'

const HISTORY_LIMIT = 500

export interface HubEvents {
  history(items: HistoryItem[]): void
  session(update: SessionUpdate): void
  usage(accountId: string, usage: UsageSnapshot): void
}

/** Status do registro → status da interface. Desconhecidos (ex.: `requires_action`) contam como aguardando (D-012). */
function toStatus(raw: string | null): SessionStatus {
  return raw === 'busy' || raw === 'waiting' ? raw : 'idle'
}

const cleanBranch = (branch: string | null | undefined): string | null =>
  branch && branch !== 'HEAD' ? branch : null // fora de um repositório git o Claude grava "HEAD"

/** Dados de uma conta do Claude Code (D-019): cada uma tem histórico e registro próprios. */
interface AccountState {
  account: ClaudeAccount
  index: HistoryIndex
  records: SessionRecord[]
  registry: RegistryEntry[]
  stops: Array<() => void>
}

/**
 * Junta as fontes de dados do Claude (histórico, registro de sessões, status line) de todas as
 * contas com os terminais abertos no app, e avisa o renderer quando algo muda.
 */
export class SessionHub {
  private readonly accounts = new Map<string, AccountState>()
  private started = false
  private scanning: Promise<void> | null = null
  private rescanQueued = false
  /** Último status/branch enviado por terminal, para só publicar mudanças. */
  private readonly sent = new Map<string, { status?: SessionStatus; branch?: string | null }>()
  /** Último uso conhecido, por conta. */
  private readonly usage = new Map<string, UsageSnapshot>()

  constructor(
    private readonly ptys: PtyManager,
    private readonly events: HubEvents,
    private readonly usageFile: string
  ) {}

  async start(accounts: ClaudeAccount[]): Promise<void> {
    for (const [id, snapshot] of await this.loadUsage()) {
      this.usage.set(id, snapshot)
      this.events.usage(id, snapshot)
    }
    this.started = true
    this.setAccounts(accounts)
  }

  /** Começa a observar contas novas (detectadas depois do início). Contas sumidas continuam até reiniciar. */
  setAccounts(accounts: ClaudeAccount[]): void {
    let added = false
    for (const account of accounts) {
      if (this.accounts.has(account.id)) continue
      const state: AccountState = { account, index: new HistoryIndex(projectsDir(account.dir)), records: [], registry: [], stops: [] }
      this.accounts.set(account.id, state)
      added = true
      if (!this.started) continue
      state.stops.push(
        watchRegistry(sessionsDir(account.dir), (entries) => {
          state.registry = entries
          this.publishHistory()
          this.publishTerminalState()
        }),
        watchProjects(projectsDir(account.dir), () => void this.refreshHistory())
      )
    }
    if (added && this.started) void this.refreshHistory()
  }

  stop(): void {
    for (const state of this.accounts.values()) for (const stop of state.stops.splice(0)) stop()
  }

  // ---------- Histórico (fase 4) ----------

  /** Revarre o histórico de todas as contas. Chamadas durante uma varredura agendam só mais uma. */
  refreshHistory(): Promise<void> {
    if (this.scanning) {
      this.rescanQueued = true
      return this.scanning
    }
    this.scanning = (async () => {
      do {
        this.rescanQueued = false
        for (const state of this.accounts.values()) state.records = await state.index.scan()
      } while (this.rescanQueued)
      this.scanning = null
      this.publishHistory()
      this.publishTerminalState()
    })()
    return this.scanning
  }

  /** Sessões abertas no app ficam fora do histórico (estão em "Terminais ativos"). */
  history(): HistoryItem[] {
    const items: HistoryItem[] = []
    for (const { account, records, registry } of this.accounts.values()) {
      const runningElsewhere = new Set(registry.map((e) => e.sessionId))
      for (const r of records) {
        if (this.ptys.hasSession(r.sessionId)) continue
        items.push({
          sessionId: r.sessionId,
          accountId: account.id,
          title: r.title,
          cwd: r.cwd,
          branch: cleanBranch(r.branch),
          lastActivity: r.lastActivity,
          inUse: runningElsewhere.has(r.sessionId) // D-010
        })
      }
    }
    return items.sort((a, b) => b.lastActivity - a.lastActivity).slice(0, HISTORY_LIMIT)
  }

  /** Sessão aberta por um `claude` fora do app (D-010). */
  isRunningElsewhere(accountId: string, sessionId: string): boolean {
    if (this.ptys.hasSession(sessionId)) return false
    return this.accounts.get(accountId)?.registry.some((e) => e.sessionId === sessionId) ?? false
  }

  publishHistory(): void {
    this.events.history(this.history())
  }

  // ---------- Terminais do app (fase 5) ----------

  /** Status (registro) e branch (.jsonl) de cada terminal do app; só envia o que mudou. */
  private publishTerminalState(): void {
    for (const { terminalId, sessionId, accountId } of this.ptys.sessions()) {
      const state = this.accounts.get(accountId)
      if (!state) continue
      const entry = state.registry.find((e) => e.sessionId === sessionId)
      const record = state.records.find((r) => r.sessionId === sessionId)
      const status = entry ? toStatus(entry.status) : undefined
      const branch = record ? cleanBranch(record.branch) : undefined
      const last = this.sent.get(terminalId) ?? {}
      const update: SessionUpdate = { terminalId }
      if (status !== undefined && status !== last.status) update.status = last.status = status
      if (branch !== undefined && branch !== last.branch) update.branch = last.branch = branch
      this.sent.set(terminalId, last)
      if (update.status !== undefined || update.branch !== undefined) this.events.session(update)
    }
  }

  forgetTerminal(terminalId: string): void {
    this.sent.delete(terminalId)
  }

  /** Payload novo da status line de um terminal (D-005). */
  onStatusLine(update: StatusUpdate): void {
    const accountId = this.ptys.accountOf(update.terminalId)
    if (accountId === undefined) return // terminal já fechado
    if (update.sessionId && this.ptys.setSession(update.terminalId, update.sessionId)) {
      // /clear: a sessão antiga vai para o histórico e a nova sai dele.
      this.publishHistory()
    }
    this.events.session({
      terminalId: update.terminalId,
      ...(update.sessionId ? { sessionId: update.sessionId } : {}),
      ...(update.name ? { name: update.name } : {}),
      context: update.context,
      model: update.model
    })

    // Os limites são da conta: vale o payload mais recente de qualquer terminal dela (D-019).
    const current = this.usage.get(accountId)
    if ((update.fiveHour || update.sevenDay) && (!current || update.at >= current.readAt)) {
      const next: UsageSnapshot = {
        fiveHour: update.fiveHour ?? current?.fiveHour ?? null,
        sevenDay: update.sevenDay ?? current?.sevenDay ?? null,
        readAt: update.at
      }
      this.usage.set(accountId, next)
      this.events.usage(accountId, next)
      void this.saveUsage()
    }
  }

  usageSnapshot(): Record<string, UsageSnapshot> {
    return Object.fromEntries(this.usage)
  }

  // ---------- Último uso conhecido (sobrevive a reinícios) ----------

  /** Formato `{ accounts: { <id>: snapshot } }`. O formato antigo (um snapshot só) vira o da conta padrão. */
  private async loadUsage(): Promise<Map<string, UsageSnapshot>> {
    const result = new Map<string, UsageSnapshot>()
    try {
      const data = JSON.parse(await readFile(this.usageFile, 'utf8')) as
        | { accounts?: Record<string, UsageSnapshot> }
        | UsageSnapshot
      const byAccount = 'readAt' in data ? { [DEFAULT_ACCOUNT_ID]: data } : (data.accounts ?? {})
      for (const [id, snapshot] of Object.entries(byAccount)) {
        if (typeof snapshot?.readAt === 'number') result.set(id, snapshot)
      }
    } catch {
      // Sem arquivo ainda.
    }
    return result
  }

  private async saveUsage(): Promise<void> {
    try {
      await writeFile(this.usageFile, JSON.stringify({ accounts: this.usageSnapshot() }))
    } catch {
      // Sem persistência: o próximo payload repõe.
    }
  }
}
