import { useEffect, useState } from 'react'
import { faseDoCeu, type FaseDoCeu } from '../dominio/ceu'

// Céu de ambiente no topo de todas as telas: muda com a hora e fica sempre claro, para o texto escuro por cima.
// Só decoração: fica atrás do conteúdo, fora da leitura de tela e dos toques. As cores vivem no CSS (.ceu).
const REAVALIAR_MS = 5 * 60 * 1000

/** Nuvem macia feita de elipses; a cor vem de --ceu-nuvem. */
function Nuvem() {
  return (
    <svg viewBox="0 0 200 80" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">
      <ellipse cx="100" cy="58" rx="88" ry="18" />
      <circle cx="68" cy="48" r="24" />
      <circle cx="108" cy="38" r="32" />
      <circle cx="146" cy="52" r="20" />
    </svg>
  )
}

export function Ceu({ forte = false }: { forte?: boolean }) {
  const [fase, setFase] = useState<FaseDoCeu>(() => faseDoCeu(new Date()))
  useEffect(() => {
    const id = window.setInterval(() => setFase(faseDoCeu(new Date())), REAVALIAR_MS)
    return () => window.clearInterval(id)
  }, [])
  const noite = fase === 'noite'
  return (
    <div className={`ceu ${fase}${forte ? ' forte' : ''}`} aria-hidden="true" data-fase={fase}>
      <div className="astro" />
      {noite ? (
        <>
          <svg className="estrelas" viewBox="0 0 400 160" preserveAspectRatio="xMidYMin slice">
            <circle cx="40" cy="30" r="1.4" /><circle cx="120" cy="18" r="1" /><circle cx="190" cy="52" r="1.2" />
            <circle cx="250" cy="22" r="1" /><circle cx="330" cy="64" r="1.3" /><circle cx="370" cy="26" r="1" />
            <circle cx="80" cy="86" r="1" />
          </svg>
          <svg className="lua" viewBox="0 0 40 40"><path d="M27 6a15 15 0 1 0 7 25A13 13 0 0 1 27 6z" /></svg>
          <div className="trilho t1"><div className="nuvem"><Nuvem /></div></div>
        </>
      ) : (
        <>
          <div className="trilho t1"><div className="nuvem"><Nuvem /></div></div>
          <div className="trilho t2"><div className="nuvem"><Nuvem /></div></div>
          <div className="trilho t3"><div className="nuvem"><Nuvem /></div></div>
        </>
      )}
    </div>
  )
}
