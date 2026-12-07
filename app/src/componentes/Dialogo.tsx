import { useEffect, useRef, type ReactNode } from 'react'

/** Confirmação modal sobre <dialog> nativo (foco preso e Esc fecham sozinhos). */
export function Dialogo({ aberto, aoFechar, titulo, children }: { aberto: boolean; aoFechar: () => void; titulo: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (aberto && !d.open) d.showModal()
    if (!aberto && d.open) d.close()
  }, [aberto])
  return (
    <dialog ref={ref} onClose={aoFechar} aria-labelledby="dlg-titulo">
      <h3 id="dlg-titulo">{titulo}</h3>
      {aberto && children}
    </dialog>
  )
}
