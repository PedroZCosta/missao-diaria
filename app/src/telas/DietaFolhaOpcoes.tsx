import { Dialogo } from '../componentes/Dialogo'
import { calcularItens, nomeDeExibicao, nutrientesDe, opcaoEfetiva, type ContextoDieta, type EscolhasRefeicao, type RefeicaoPlano } from '../dominio/dieta'
import { fmt, quantidadeCurta } from './dieta-dia-contas'

/**
 * Folha "Escolha uma opção" de um item com "OU": cada alternativa com quantidade e kcal; a escolha vale na hora
 * (`aoMudar`). Item de carboidrato traz o interruptor do assado (pesa 30% menos, mesmas calorias).
 */
export function DietaFolhaOpcoes(p: {
  aberto: boolean
  aoFechar: () => void
  refeicao: RefeicaoPlano
  escolhas: EscolhasRefeicao
  indice: number | null
  cd: ContextoDieta
  aoMudar: (e: EscolhasRefeicao) => void
  idTitulo?: string
}) {
  const it = p.indice === null ? null : calcularItens(p.refeicao, p.escolhas, p.cd)[p.indice] ?? null
  const escolher = (oi: number) => {
    if (p.indice === null) return
    p.aoMudar({ ...p.escolhas, opcoes: { ...p.escolhas.opcoes, [p.indice]: oi } })
  }
  const assar = (v: boolean) => {
    if (p.indice === null) return
    p.aoMudar({ ...p.escolhas, assado: { ...p.escolhas.assado, [p.indice]: v } })
  }
  const multi = !!it && it.item.opcoes.length > 1
  return (
    <Dialogo aberto={p.aberto && !!it} aoFechar={p.aoFechar} titulo={multi ? 'Escolha uma opção' : 'Como vai preparar'} idTitulo={p.idTitulo ?? 'dt-alt-titulo'}>
      {it && (
        <>
          {multi && (
            <>
              <p className="help" style={{ marginTop: 0 }}>Mesmo papel no plano; escolha a que vai comer.</p>
              <div className="dt-alts" role="radiogroup" aria-label="Opções do plano">
                {it.item.opcoes.map((op, oi) => {
                  const ef = opcaoEfetiva(op, p.cd)
                  const kcal = nutrientesDe(ef.alimento, ef.gramas).kcal
                  return (
                    <button key={oi} type="button" role="radio" className="dt-alt" aria-checked={it.opcaoIndice === oi} onClick={() => escolher(oi)}>
                      <span className="dt-rd" aria-hidden="true" />
                      <span className="sp">{nomeDeExibicao(op.nome)}<small>{quantidadeCurta(op, ef.gramas, ef.alimento?.unidade)}</small></span>
                      <b>{kcal === null ? 'sem dado' : `${fmt(kcal)} kcal`}</b>
                    </button>
                  )
                })}
              </div>
            </>
          )}
          {it.item.carboidrato && (
            <button type="button" role="switch" className="dt-chave" aria-checked={it.assado} onClick={() => assar(!it.assado)}>
              <i aria-hidden="true" />
              <span>
                {it.assado && it.gramas !== null && it.gramasPesar !== null
                  ? <>Vou comer assado: pese <b className="num">{fmt(it.gramasPesar)} g</b> em vez de {fmt(it.gramas)} g. As calorias ficam as mesmas.</>
                  : 'Vou comer assado (pesa 30% menos, com as mesmas calorias)'}
              </span>
            </button>
          )}
          <div className="acoes"><button type="button" className="cta" onClick={p.aoFechar}>Pronto</button></div>
        </>
      )}
    </Dialogo>
  )
}
