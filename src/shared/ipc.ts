// Contrato entre main, preload e renderer (ver docs/arquitetura.md).
// Os tipos de histórico e uso descrevem dados das fases 4 e 5.

export const IPC = {
  appInfo: 'app:info',
  /** invoke: renderer → main. */
  terminalCreate: 'terminal:create',
  /** send (sem resposta, caminho quente): renderer → main. */
  terminalWrite: 'terminal:write',
  terminalResize: 'terminal:resize',
  terminalKill: 'terminal:kill',
  /** eventos: main → renderer. */
  terminalData: 'terminal:data',
  terminalExit: 'terminal:exit',
  /** invoke: seletor nativo de diretório. */
  dialogPickDirectory: 'dialog:pick-directory',
  /** main → renderer: o usuário tentou fechar a janela com terminais abertos (D-011). */
  appCloseRequested: 'app:close-requested',
  /** send: renderer confirma o fechamento. */
  appConfirmClose: 'app:confirm-close',
  /** invoke: lista atual do histórico. */
  historyGet: 'history:get',
  /** main → renderer: histórico mudou (lista completa). */
  historyUpdate: 'history:update',
  /** main → renderer: status, contexto, modelo etc. de um terminal mudou (parcial). */
  sessionUpdate: 'session:update',
  /** invoke / evento: uso do plano (5h e semanal). */
  usageGet: 'usage:get',
  usageUpdate: 'usage:update',
  /** main → renderer: selecionar um terminal (clique na notificação, D-017). */
  terminalFocus: 'terminal:focus',
  terminalName: 'terminal:name',
  /** invoke: contas do Claude Code detectadas (D-019). */
  accountsGet: 'accounts:get'
} as const

export interface TerminalCreateRequest {
  /** Diretório inicial (absoluto ou com ~). Omitido: diretório pessoal. */
  cwd?: string
  /** Nome exibido (`--name`). Omitido: nome da pasta. */
  name?: string
  /** Retomar esta sessão (`--resume`) em vez de criar uma nova (D-013). */
  resumeSessionId?: string
  /** Conta (D-019). Omitida: a padrão. Ao retomar, a conta da sessão. */
  accountId?: string
  cols: number
  rows: number
}

export type TerminalCreateResult =
  | { ok: true; terminalId: string; sessionId: string; accountId: string; cwd: string; name: string }
  | { ok: false; error: string }

export const NAME_MAX_LENGTH = 60

export interface TerminalDataEvent {
  terminalId: string
  data: string
}

export interface TerminalExitEvent {
  terminalId: string
  exitCode: number
  signal?: number
}

/** Status do registro `~/.claude/sessions/<pid>.json` (D-012). */
export type SessionStatus = 'busy' | 'idle' | 'waiting'

export interface AppInfo {
  appVersion: string
  electronVersion: string
  /** `null` quando o binário `claude` não foi encontrado no PATH. */
  claudeVersion: string | null
  homeDir: string
}

export interface ContextUsage {
  usedTokens: number
  /** Varia por modelo (ex.: 200 000 ou 1 000 000). Nunca fixar. */
  windowSize: number
}

/** Conta do Claude Code = pasta de configuração com login próprio (D-019). */
export interface Account {
  id: string
  label: string
  /** `~/.claude`: abre sem `CLAUDE_CONFIG_DIR`. */
  isDefault: boolean
}

export interface TerminalSummary {
  terminalId: string
  sessionId: string
  accountId: string
  name: string
  cwd: string
  status: SessionStatus
  context: ContextUsage | null
  /** Ex.: "Opus 5.5" (campo `model.display_name` da status line). */
  model: string | null
  branch: string | null
}

export interface HistoryItem {
  sessionId: string
  accountId: string
  title: string
  /** Absoluto. A interface encurta com ~ na exibição. */
  cwd: string
  branch: string | null
  /** Epoch em ms. */
  lastActivity: number
  /** Aberta em outro processo `claude` fora do app: não pode ser retomada (D-010). */
  inUse: boolean
}

export interface RateLimit {
  usedPercentage: number
  /** Epoch em ms. */
  resetsAt: number
}

export interface UsageSnapshot {
  fiveHour: RateLimit | null
  sevenDay: RateLimit | null
  /** Epoch em ms do payload mais recente. */
  readAt: number
}

/** Os limites do plano são por conta (D-019). */
export interface AccountUsage {
  accountId: string
  usage: UsageSnapshot
}

/** Atualização parcial de um terminal ativo: só os campos presentes mudaram. */
export interface SessionUpdate {
  terminalId: string
  sessionId?: string
  status?: SessionStatus
  context?: ContextUsage | null
  model?: string | null
  branch?: string | null
  name?: string
  cwd?: string
}

/** API exposta pelo preload em `window.conductor`. */
export interface ConductorApi {
  getAppInfo(): Promise<AppInfo>
  terminal: {
    create(request: TerminalCreateRequest): Promise<TerminalCreateResult>
    write(terminalId: string, data: string): void
    resize(terminalId: string, cols: number, rows: number): void
    kill(terminalId: string): void
    /** Retorna a função para cancelar a inscrição. */
    onData(listener: (event: TerminalDataEvent) => void): () => void
    onExit(listener: (event: TerminalExitEvent) => void): () => void
  }
  history: {
    get(): Promise<HistoryItem[]>
    onUpdate(listener: (items: HistoryItem[]) => void): () => void
  }
  onSessionUpdate(listener: (update: SessionUpdate) => void): () => void
  onFocusTerminal(listener: (terminalId: string) => void): () => void
  /** Informa ao main o nome exibido de cada terminal (usado nas notificações). */
  setTerminalName(terminalId: string, name: string): void
  usage: {
    /** Último uso conhecido de cada conta, por id. */
    get(): Promise<Record<string, UsageSnapshot>>
    onUpdate(listener: (update: AccountUsage) => void): () => void
  }
  accounts: {
    get(): Promise<Account[]>
  }
  pickDirectory(defaultPath?: string): Promise<string | null>
  onCloseRequested(listener: () => void): () => void
  confirmClose(): void
}
