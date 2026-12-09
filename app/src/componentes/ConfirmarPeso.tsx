import { formatarKg } from '../dominio/peso'
import { Dialogo } from './Dialogo'

/**
 * Segunda confirmação do peso fora da faixa de 3 kg para o último registro (RN3), a mesma no check-in da manhã e no cartão do Perguntar.
 * `kg` nulo é o diálogo fechado. "Corrigir" fecha sem gravar.
 */
export function ConfirmarPeso({ kg, ultimoKg, aoConfirmar, aoCorrigir, aoFechar, idTitulo }: {
  kg: number | null; ultimoKg: number | null; aoConfirmar: () => void; aoCorrigir: () => void; aoFechar: () => void; idTitulo?: string
}) {
  return (
    <Dialogo aberto={kg !== null} aoFechar={aoFechar} titulo={kg !== null ? `Confirma ${formatarKg(kg)} kg?` : ''} idTitulo={idTitulo}>
      <p className="mut">Peso fora do esperado, confere? A diferença para o último registro ({ultimoKg !== null ? formatarKg(ultimoKg) : '-'} kg) é de mais de 3 kg.</p>
      <div className="acoes">
        <button type="button" className="cta" onClick={aoConfirmar}>Confirmar peso</button>
        <button type="button" className="btn2" onClick={aoCorrigir}>Corrigir</button>
      </div>
    </Dialogo>
  )
}
