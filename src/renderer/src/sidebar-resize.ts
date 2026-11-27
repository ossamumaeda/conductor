// Largura do painel lateral ajustável arrastando a borda direita (ou com as setas do teclado).
// A largura vai numa variável CSS (--sidebar-width) lida pela grade do .app.
// localStorage é só conveniência: se falhar, o painel volta ao tamanho padrão.

import { byId } from './dom'

const KEY = 'conductor.sidebarWidth'
const MIN_SIDEBAR = 240
/** Espaço mínimo que sempre sobra para a área do terminal. */
const MIN_MAIN = 420
const KEYBOARD_STEP = 16

function clamp(width: number): number {
  const max = Math.max(MIN_SIDEBAR, window.innerWidth - MIN_MAIN)
  return Math.round(Math.min(Math.max(width, MIN_SIDEBAR), max))
}

function apply(width: number | null): void {
  if (width === null) document.documentElement.style.removeProperty('--sidebar-width')
  else document.documentElement.style.setProperty('--sidebar-width', `${clamp(width)}px`)
}

function load(): number | null {
  try {
    const value = Number(localStorage.getItem(KEY))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

function save(width: number | null): void {
  try {
    if (width === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(width))
  } catch {
    // Sem persistência: tudo bem.
  }
}

export function setupSidebarResize(): void {
  const handle = byId<HTMLElement>('sidebar-resizer')
  const sidebar = byId<HTMLElement>('sidebar')

  let saved = load()
  apply(saved)

  const currentWidth = (): number => sidebar.getBoundingClientRect().width

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('dragging')
    document.body.classList.add('resizing-sidebar')
  })

  handle.addEventListener('pointermove', (event) => {
    if (!handle.hasPointerCapture(event.pointerId)) return
    // O menu começa na borda esquerda da janela, então a largura é a posição do ponteiro.
    saved = clamp(event.clientX)
    apply(saved)
  })

  const endDrag = (event: PointerEvent): void => {
    if (!handle.hasPointerCapture(event.pointerId)) return
    handle.releasePointerCapture(event.pointerId)
    handle.classList.remove('dragging')
    document.body.classList.remove('resizing-sidebar')
    save(saved)
  }
  handle.addEventListener('pointerup', endDrag)
  handle.addEventListener('pointercancel', endDrag)

  // Duplo clique volta ao tamanho padrão.
  handle.addEventListener('dblclick', () => {
    saved = null
    apply(null)
    save(null)
  })

  handle.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const delta = event.key === 'ArrowRight' ? KEYBOARD_STEP : -KEYBOARD_STEP
      saved = clamp(currentWidth() + delta)
      apply(saved)
      save(saved)
    } else if (event.key === 'Home') {
      event.preventDefault()
      saved = null
      apply(null)
      save(null)
    }
  })

  // Janela redimensionada: mantém a largura salva, mas nunca deixa o terminal sem espaço.
  window.addEventListener('resize', () => {
    if (saved !== null) apply(saved)
  })
}
