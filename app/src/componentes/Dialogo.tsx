import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Confirmação modal sobre <dialog> nativo (foco preso e Esc fecham sozinhos). Ao abrir, o foco vai para o título,
 * ou para o elemento marcado com `data-foco` (o campo de título da folha de evento, a busca da folha "Área").
 * Pode abrir sobre outra folha (a "Área" sobre "Novo evento"): `idTitulo` evita repetir o id, e o fechar de uma não fecha a outra.
 */
export function Dialogo({ aberto, aoFechar, titulo, children, idTitulo = 'dlg-titulo' }: { aberto: boolean; aoFechar: () => void; titulo: string; children: ReactNode; idTitulo?: string }) {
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
    <dialog ref={ref} onClose={(e) => { if (e.target === e.currentTarget) aoFechar() }} aria-labelledby={idTitulo}>
      <h3 id={idTitulo} tabIndex={-1} style={{ outline: 'none' }}>{titulo}</h3>
      {aberto && children}
    </dialog>
  )
}
