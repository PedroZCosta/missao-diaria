import { Icone } from '../componentes/Icone'

/** Cabeçalho simples das telas cheias da Dieta: voltar e título. */
export function Topo({ titulo, refTitulo, aoVoltar, rotuloVoltar = 'Voltar' }: { titulo: string; refTitulo: React.RefObject<HTMLHeadingElement | null>; aoVoltar: () => void; rotuloVoltar?: string }) {
  return (
    <div className="chead dt-cab">
      <button type="button" className="back" onClick={aoVoltar} aria-label={rotuloVoltar}><Icone nome="back" /></button>
      <div className="sp"><h1 ref={refTitulo} tabIndex={-1} className="t2">{titulo}</h1></div>
    </div>
  )
}
