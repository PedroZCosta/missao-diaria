import { Icone } from './Icone'
import { somarDias } from '../dominio/datas'
import { diaMes, rotuloDia } from '../telas/dieta-dia-contas'

/** Quantos dias para trás dá para ver e registrar. */
export const DIAS_PARA_TRAS = 60

/** Seletor de dia da Dieta: hoje e dias anteriores, com setas de 44 px. */
export function DietaSeletorDia({ dia, hoje, aoMudar, sub }: { dia: string; hoje: string; aoMudar: (d: string) => void; sub?: string }) {
  const primeiro = somarDias(hoje, -DIAS_PARA_TRAS)
  const rotulo = `${rotuloDia(dia, hoje)}, ${diaMes(dia)}`
  return (
    <div className="dt-dianav" role="group" aria-label="Dia">
      <button type="button" className="dt-icobtn" aria-label="Dia anterior" disabled={dia <= primeiro} onClick={() => aoMudar(somarDias(dia, -1))}>
        <Icone nome="back" />
      </button>
      <div className="dt-dianav-c" aria-live="polite">
        <b>{rotulo}</b>
        {sub && <small>{sub}</small>}
      </div>
      <button type="button" className="dt-icobtn" aria-label="Próximo dia" disabled={dia >= hoje} onClick={() => aoMudar(somarDias(dia, 1))}>
        <Icone nome="fwd" />
      </button>
    </div>
  )
}
