import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Confirmação modal sobre <dialog> nativo (foco preso e Esc fecham sozinhos). Ao abrir, o foco vai para o título,
 * ou para o elemento marcado com `data-foco` (o campo de título da folha de evento).
 */
export function Dialogo({ aberto, aoFechar, titulo, children }: { aberto: boolean; aoFechar: () => void; titulo: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (aberto && !d.open) {
      d.showModal()
      ;(d.querySelector<HTMLElement>('[data-foco]') ?? d.querySelector('h3'))?.focus()
    }
    if (!aberto && d.open) d.close()
  }, [aberto])
  return (
    <dialog ref={ref} onClose={aoFechar} aria-labelledby="dlg-titulo">
      <h3 id="dlg-titulo" tabIndex={-1} style={{ outline: 'none' }}>{titulo}</h3>
      {aberto && children}
    </dialog>
  )
}
