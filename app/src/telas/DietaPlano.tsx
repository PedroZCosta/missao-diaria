import { useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { BarraMacros, RoscaMacros } from '../componentes/RoscaMacros'
import type { Ctx } from '../dados/contexto'
import { usarPlano } from '../dados/dieta'
import type { EstadoDieta } from '../dados/dieta-estado'
import { duvidasPendentes, totalDiaPlano, type PlanoSalvo } from '../dominio/dieta'
import { contarItens, dataBr, num, textoTrocas } from './dieta-textos'

// Plano em uso: resumo com kcal e macros do dia e de cada refeição, conferir de novo, importar outro e os planos anteriores.

const dataDe = (iso: string) => dataBr(iso.slice(0, 10))

export function DietaPlano({ ctx, dieta, aoConferir, aoImportar }: { ctx: Ctx; dieta: EstadoDieta; aoConferir: () => void; aoImportar: () => void }) {
  const [voltarA, setVoltarA] = useState<PlanoSalvo | null>(null)
  const p = dieta.plano
  if (!p) return null
  const c = dieta.ctx
  const anteriores = dieta.planos.filter((x) => x.arquivadoEm !== null)
  const pend = duvidasPendentes(dieta.duvidas).length
  const dia = c ? totalDiaPlano(p.plano, {}, c) : null
  const t = dia?.total.valores

  async function confirmarVolta() {
    if (!voltarA || !dieta.db) return
    try {
      await usarPlano(dieta.db, voltarA.id, new Date())
      await dieta.recarregar()
      ctx.avisar(`Voltou a valer o plano de ${dataBr(voltarA.data)}.`)
    } catch {
      ctx.avisar('Não consegui trocar o plano. Tente de novo.', 'erro')
    }
    setVoltarA(null)
  }

  return (
    <div className="dt-largura">
      <section className="card dt-branco">
        <h2 className="dt-h">{p.titulo}</h2>
        <p className="mut dt-peq">Plano do nutricionista, {dataBr(p.data)}{p.plano.frequencia ? ` · ${p.plano.frequencia}` : ''}</p>
        {t ? (
          <div className="dt-plano-rosca">
            <RoscaMacros prot={t.proteina} carb={t.carboidrato} gord={t.gordura} tamanho={96} centro={{ valor: num(t.kcal), rotulo: 'kcal' }} rotuloLeitor={`Plano do dia, cerca de ${num(t.kcal)} kcal`} />
          </div>
        ) : <div className="esq" style={{ height: 96, marginTop: 12 }} aria-hidden="true" />}
        <ul className="dt-refs">
          {p.plano.refeicoes.map((r) => {
            const tr = dia?.porRefeicao[r.id]?.valores
            return (
              <li key={r.id}>
                <div className="dt-entre"><span><b className="num">{r.hora}</b> {r.nome}</span><span className="mut dt-peq">{tr ? `${num(tr.kcal)} kcal · ` : ''}{textoTrocas(r)}</span></div>
                {tr && <BarraMacros prot={tr.proteina} carb={tr.carboidrato} gord={tr.gordura} rotuloLeitor={`${r.nome}, ${num(tr.kcal)} kcal`} />}
              </li>
            )
          })}
        </ul>
        <p className="mut dt-peq">{contarItens(p.plano)} itens lidos. {c ? (pend ? `${pend} ${pend === 1 ? 'suposição ainda não conferida' : 'suposições ainda não conferidas'}.` : 'Tudo conferido.') : ''}</p>
      </section>
      <div className="dt-botoes">
        <button type="button" className={pend ? 'cta' : 'btn2'} onClick={aoConferir}><Icone nome="lapis" />{pend ? `Conferir as ${pend} suposições` : 'Conferir ou corrigir o plano'}</button>
        <button type="button" className="btn2" onClick={aoImportar}><Icone nome="upload" />Importar outro plano</button>
      </div>
      <p className="help">Corrigir aqui muda o plano para os próximos dias, sem precisar importar de novo.</p>

      {anteriores.length > 0 && (
        <>
          <h2>Planos anteriores</h2>
          <ul className="card dt-anteriores">
            {anteriores.map((x) => (
              <li key={x.id}>
                <span className="sp"><b>{x.titulo}</b><small className="mut">Plano de {dataBr(x.data)} · usado até {dataDe(x.arquivadoEm!)}</small></span>
                <button type="button" className="ghost" aria-haspopup="dialog" aria-label={`Voltar a usar o plano de ${dataBr(x.data)}`} onClick={() => setVoltarA(x)}>Usar de novo</button>
              </li>
            ))}
          </ul>
        </>
      )}

      <Dialogo aberto={voltarA !== null} aoFechar={() => setVoltarA(null)} titulo="Voltar a este plano?" idTitulo="dlg-dt-volta">
        {voltarA && (
          <>
            <p>O plano de {dataBr(voltarA.data)} passa a valer a partir de agora. O de {dataBr(p.data)} fica guardado aqui, e os registros não mudam.</p>
            <div className="acoes">
              <button type="button" className="cta" onClick={() => void confirmarVolta()}>Usar o plano de {dataBr(voltarA.data)}</button>
              <button type="button" className="btn2" onClick={() => setVoltarA(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>
    </div>
  )
}
