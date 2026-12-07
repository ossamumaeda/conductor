import type { Account } from '../../shared/ipc'
import { byId, el } from './dom'
import { loadRecentDirs } from './recent-dirs'

const dialog = byId<HTMLDialogElement>('new-dialog')
const form = byId<HTMLFormElement>('new-form')
const cwdInput = byId<HTMLInputElement>('new-cwd')
const nameInput = byId<HTMLInputElement>('new-name')
const browse = byId<HTMLButtonElement>('new-browse')
const recent = byId('recent-dirs')
const error = byId('new-error')
const submit = byId<HTMLButtonElement>('new-submit')
const cancel = byId<HTMLButtonElement>('new-cancel')
const accountField = byId('new-account-field')
const accountChoice = byId('new-account')

/** Última conta escolhida (só conveniência, D-019). */
const LAST_ACCOUNT_KEY = 'conductor.lastAccount'
let selectedAccount: string | undefined

function rememberedAccount(): string | null {
  try {
    return localStorage.getItem(LAST_ACCOUNT_KEY)
  } catch {
    return null
  }
}

function rememberAccount(id: string): void {
  try {
    localStorage.setItem(LAST_ACCOUNT_KEY, id)
  } catch {
    // Sem armazenamento: a escolha só não fica salva.
  }
}

/** Seletor de conta. Só aparece quando há mais de uma conta com login. */
function renderAccounts(accounts: Account[]): void {
  const remembered = rememberedAccount()
  selectedAccount = (accounts.find((a) => a.id === remembered) ?? accounts.find((a) => a.isDefault) ?? accounts[0])?.id
  accountField.hidden = accounts.length < 2
  const buttons = accounts.map((account) => {
    const chip = el('button', { class: 'chip', type: 'button', role: 'radio', 'data-account': account.id }, account.label)
    chip.addEventListener('click', () => {
      selectedAccount = account.id
      for (const b of buttons) b.setAttribute('aria-checked', String(b === chip))
    })
    return chip
  })
  for (const b of buttons) b.setAttribute('aria-checked', String(b.dataset['account'] === selectedAccount))
  accountChoice.replaceChildren(...buttons)
}

export interface NewTerminalOptions {
  tildify(path: string): string
  pickDirectory(current: string): Promise<string | null>
  loadAccounts(): Promise<Account[]>
  /** Abre o terminal. Retorna uma mensagem de erro, ou null em caso de sucesso. */
  open(request: { cwd: string; name: string; accountId?: string }): Promise<string | null>
}

let options: NewTerminalOptions | null = null

export function setupNewTerminalDialog(opts: NewTerminalOptions): void {
  options = opts

  browse.addEventListener('click', async () => {
    const picked = await opts.pickDirectory(cwdInput.value)
    if (picked) {
      cwdInput.value = opts.tildify(picked)
      if (!nameInput.value) nameInput.placeholder = basename(picked)
    }
    cwdInput.focus()
  })

  cwdInput.addEventListener('input', () => {
    nameInput.placeholder = basename(cwdInput.value)
    showError(null)
  })

  cancel.addEventListener('click', () => dialog.close('cancel'))

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submit.disabled) return
    const cwd = cwdInput.value.trim()
    if (!cwd) return showError('Informe um diretório.')

    submit.disabled = true
    showError(null)
    const accountId = selectedAccount
    const failure = await opts.open({ cwd, name: nameInput.value.trim(), ...(accountId ? { accountId } : {}) })
    submit.disabled = false
    if (failure) return showError(failure)
    if (accountId) rememberAccount(accountId)
    dialog.close('confirm')
  })
}

export function openNewTerminalDialog(): void {
  if (!options || dialog.open) return
  const opts = options
  const dirs = loadRecentDirs()
  cwdInput.value = opts.tildify(dirs[0] ?? '~')
  nameInput.value = ''
  nameInput.placeholder = basename(cwdInput.value)
  showError(null)
  recent.replaceChildren(
    ...dirs.map((dir) => {
      const chip = el('button', { class: 'chip', type: 'button', title: dir }, opts.tildify(dir))
      chip.addEventListener('click', () => {
        cwdInput.value = opts.tildify(dir)
        nameInput.placeholder = basename(dir)
        nameInput.focus()
      })
      return chip
    })
  )
  dialog.showModal()
  cwdInput.select()
  // Redetecta as contas a cada abertura: uma conta nova aparece sem reiniciar o app.
  void opts.loadAccounts().then(renderAccounts)
}

function showError(message: string | null): void {
  error.hidden = message === null
  error.textContent = message ?? ''
}

function basename(path: string): string {
  return path.trim().split('/').filter(Boolean).pop() ?? ''
}
