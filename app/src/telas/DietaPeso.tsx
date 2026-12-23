import { useState } from 'react'
import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import type { EstadoDieta } from '../dados/dieta-estado'
import { pesosPorDia } from '../dados/derivados'
import { salvarAjustes } from '../dados/dieta'
import { somarDias } from '../dominio/datas'
import { analisarPeso, estimarGasto, JANELA_GASTO_DIAS, KCAL_POR_KG, MIN_DIAS_RITMO, MIN_PESAGENS_RITMO, resumirDia, totalDiaPlano, type AjustesDieta } from '../dominio/dieta'
import { diaMes, diaMesAno, fmt, explicarSuspeito, lerNumero, textoRitmo } from './dieta-dia-contas'
import { DietaGraficoPeso } from './DietaGraficoPeso'
import { EstadoDietaVazio } from './DietaDia'

/** Campo numérico que grava ao sair do campo ou com Enter; vazio apaga o valor. */
function CampoNumero({ id, rotulo, valor, casas, min, max, aoSalvar }: { id: string; rotulo: string; valor: number | null; casas: number; min: number; max: number; aoSalvar: (v: number | null) => void }) {
  const [texto, setTexto] = useState(valor === null ? '' : fmt(valor, casas))
  const [erro, setErro] = useState('')
  const gravar = () => {
    if (!texto.trim()) { setErro(''); if (valor !== null) aoSalvar(null); return }
    const n = lerNumero(texto)
    if (n === null || n < min || n > max) { setErro(`Escreva um número entre ${fmt(min)} e ${fmt(max)}.`); return }
    setErro('')
    if (n !== valor) aoSalvar(n)
  }
  return (
    <div className="dt-campo">
      <label htmlFor={id}>{rotulo}</label>
      <input id={id} className="fld num" inputMode="decimal" enterKeyHint="done" value={texto} aria-invalid={!!erro} aria-describedby={erro ? `${id}-erro` : undefined}
        onChange={(e) => setTexto(e.target.value)} onBlur={gravar} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); gravar() } }} />
      {erro && <p className="dt-erro" id={`${id}-erro`} role="alert">{erro}</p>}
    </div>
  )
}

export function DietaPeso({ ctx, dieta }: { ctx: Ctx; dieta: EstadoDieta }) {
  const { plano: salvo, ctx: cd, db } = dieta
  if (!salvo || !cd || !db) return <EstadoDietaVazio dieta={dieta} />
  const hoje = ctx.hoje
  const ajustes = dieta.ajustes
  // a escolha fica nos ajustes da dieta (vai junto no exportar e importar)
  const contarSuspeitos = ajustes.contarSuspeitos === true
  const pontos = pesosPorDia(ctx.dados)
  const P = analisarPeso(pontos, { metaKg: ajustes.metaKg, contarSuspeitos })
  const suspeitos = P.pontos.filter((p) => p.suspeito)
  const planoKcal = totalDiaPlano(salvo.plano, {}, cd).total.valores.kcal
  const dias = Array.from({ length: JANELA_GASTO_DIAS }, (_, i) => resumirDia(salvo.plano, somarDias(hoje, i - (JANELA_GASTO_DIAS - 1)), dieta.registros, cd))
    .map((r) => ({ dia: r.dia, completo: r.completo, kcal: r.comido.valores.kcal }))
  const G = estimarGasto({ analise: P, dias, hoje, planoKcal, gastoFormulaKcal: ajustes.gastoFormulaKcal })

  const gravarAjustes = async (novo: AjustesDieta, aviso = 'Salvo.') => {
    try {
      await salvarAjustes(db, novo)
      await dieta.recarregar()
      if (aviso) ctx.avisar(aviso)
    } catch {
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }

  if (!pontos.length) {
    return (
      <div className="dt-pilha">
        <div className="empty"><Icone nome="week" /><b>Sem pesagens ainda</b>Registre o peso no check-in da manhã. Com algumas pesagens, o peso de tendência e o ritmo aparecem aqui.</div>
        <p className="dt-cap">Quem ajusta a dieta é o nutricionista.</p>
      </div>
    )
  }

  const ult = P.ultimo
  const frasePrevisao = (() => {
    const m = P.metaKg
    switch (P.situacaoMeta) {
      case 'projetada': return P.projecao && m !== null ? <>No ritmo atual, chegaria a {fmt(m, 1)} kg por volta de <b className="num">{diaMesAno(P.projecao.dia)}</b>, em cerca de {fmt(Math.max(1, Math.round(P.projecao.semanas)))} {Math.round(P.projecao.semanas) <= 1 ? 'semana' : 'semanas'}.</> : null
      case 'ja-na-meta': return 'O peso de tendência já está nessa meta ou abaixo dela.'
      case 'sem-queda': return 'Sem queda no período, então não dá para projetar.'
      case 'sem-meta': return 'Escreva uma meta para ver quando chegaria nela.'
      default: return `A projeção aparece com ${MIN_PESAGENS_RITMO} pesagens ou mais, num período de ${MIN_DIAS_RITMO} dias ou mais.`
    }
  })()

  return (
    <div className="dt-pilha">
      <div className="dt-grade dt-peso">
        <section className="card dest dt-card" aria-labelledby="dt-tend-t">
          <span className="dt-rotulo" id="dt-tend-t">Peso de tendência</span>
          <div className="dt-kpi-l">
            <span className="kpi num">{P.kgTendencia === null ? 'sem dado' : fmt(P.kgTendencia, 1)}<small>kg</small></span>
            {P.ritmoKgSemana !== null && <span className="dt-ritmo"><b>{textoRitmo(P.ritmoKgSemana)}</b><small>por semana</small></span>}
          </div>
          <p className="help">
            Média dos últimos 7 dias, que tira a oscilação de água e sal.{ult && ` Última pesagem: ${fmt(ult.kg, 1)} kg em ${diaMes(ult.dia)}.`}
            {P.ritmoKgSemana !== null
              ? ` Ritmo calculado com ${P.usados.length} pesagens${suspeitos.length ? (contarSuspeitos ? ', com a suspeita' : ', sem a suspeita') : ''}.`
              : ` O ritmo aparece com ${MIN_PESAGENS_RITMO} pesagens ou mais, num período de ${MIN_DIAS_RITMO} dias ou mais.`}
          </p>
        </section>

        <section className="card dt-card dt-direita">
          <h2>Como o peso andou</h2>
          {pontos.length < 2 ? <p className="dt-corpo">Com duas pesagens ou mais, o gráfico aparece aqui.</p> : <DietaGraficoPeso analise={P} />}
          {suspeitos.map((s) => (
            <div key={s.dia} className="banner dt-banner">
              <Icone nome="alert" />
              <span><b>{diaMes(s.dia)}, {fmt(s.kg, 1)} kg:</b> {explicarSuspeito(P.pontos, s.dia) ?? 'destoa muito das pesagens vizinhas. Parece erro de pesagem.'} {contarSuspeitos ? 'Está contando na conta, como você escolheu.' : 'Fica fora da conta.'}</span>
            </div>
          ))}
          {suspeitos.length > 0 && (
            <button type="button" role="switch" className="dt-chave" aria-checked={contarSuspeitos} onClick={() => void gravarAjustes({ ...ajustes, contarSuspeitos: !contarSuspeitos }, '')}>
              <i aria-hidden="true" /><span>Contar a pesagem suspeita</span>
            </button>
          )}
          <details className="dt-det dt-acima">
            <summary>Ver as {P.pontos.length} pesagens</summary>
            <table className="dt-tabela">
              <thead><tr><th scope="col">Dia</th><th scope="col">Pesagem</th><th scope="col">Tendência</th></tr></thead>
              <tbody>
                {[...P.pontos].reverse().map((p) => {
                  const t = P.tendencia.find((x) => x.dia === p.dia)
                  return <tr key={p.dia}><td>{diaMesAno(p.dia)}{p.suspeito && <span className="dt-estado dt-ex" style={{ marginLeft: 6 }}>suspeita</span>}</td><td>{fmt(p.kg, 1)} kg</td><td>{t ? `${fmt(t.kg, 1)} kg` : 'fora da conta'}</td></tr>
                })}
              </tbody>
            </table>
          </details>
        </section>

        <section className="card dt-card">
          <h2>Meta</h2>
          <CampoNumero key={`meta-${ajustes.metaKg}`} id="dt-meta" rotulo="Peso meta (kg)" valor={ajustes.metaKg} casas={1} min={30} max={300}
            aoSalvar={(v) => void gravarAjustes({ ...ajustes, metaKg: v })} />
          <p className="dt-corpo dt-acima" aria-live="polite">{frasePrevisao}</p>
          <p className="dt-cap dt-acima">É uma estimativa: a perda raramente é reta, e o peso oscila com água, sal e glicogênio.</p>
        </section>

        <section className="card dt-card">
          <h2>Dieta e balança</h2>
          <span className="dt-rotulo">Seu gasto estimado</span>
          {G.disponivel && G.gastoKcal !== null ? (
            <p className="dt-gasto">≈ {fmt(G.gastoKcal)}<small>kcal por dia</small></p>
          ) : (
            <p className="dt-corpo dt-acima"><b>Ainda calculando</b>{G.faltamDias > 0 ? `, faltam ${G.faltamDias} ${G.faltamDias === 1 ? 'dia completo' : 'dias completos'} de registro` : ''}{P.ritmoKgSemana === null ? `${G.faltamDias > 0 ? ' e' : ','} mais pesagens para o ritmo` : ''}.</p>
          )}
          <p className="help">Estimativa; melhora com mais dias de registro. Usa {G.diasCompletos} {G.diasCompletos === 1 ? 'dia completo' : 'dias completos'} de registro dos últimos {JANELA_GASTO_DIAS} e {G.pesagens} {G.pesagens === 1 ? 'pesagem' : 'pesagens'}.</p>
          {G.disponivel && G.conclusao && (
            <p className="dt-corpo dt-acima">{G.conclusao === 'plano-mais-rapido' ? 'Pelo plano, você perderia mais rápido do que a balança mostra.' : G.conclusao === 'balanca-mais-rapida' ? 'A balança mostra uma perda mais rápida do que o plano faria esperar.' : 'O plano e a balança contam a mesma história.'}</p>
          )}
          {G.disponivel && !G.conclusao && <p className="dt-corpo dt-acima">Com o gasto pela fórmula, abaixo, dá para comparar o plano com a balança.</p>}
          <details className="dt-det dt-acima">
            <summary>Por que isso acontece</summary>
            {G.disponivel && P.ritmoKgSemana !== null && G.deficitBalancaKcal !== null && G.mediaComidaKcal !== null && (
              <p className="dt-corpo">
                A balança indica {P.ritmoKgSemana <= 0 ? 'perda' : 'ganho'} de {fmt(Math.abs(P.ritmoKgSemana), 2)} kg por semana, cerca de {fmt(Math.abs(G.deficitBalancaKcal))} kcal por dia {G.deficitBalancaKcal >= 0 ? 'abaixo' : 'acima'} do gasto ({fmt(KCAL_POR_KG)} kcal por kg).
                Você comeu em média {fmt(G.mediaComidaKcal)} kcal nos dias completos; somando os dois, o gasto fica perto de {fmt(G.gastoKcal ?? 0)} kcal.
              </p>
            )}
            {ajustes.gastoFormulaKcal && G.ritmoPeloPlanoKgSemana !== null && (
              <p className="dt-corpo dt-acima">Com o gasto pela fórmula, {fmt(ajustes.gastoFormulaKcal)} kcal, o plano de {fmt(planoKcal)} kcal daria cerca de {textoRitmo(G.ritmoPeloPlanoKgSemana)} por semana. A diferença pode vir do próprio gasto estimado, do tamanho real das porções, da água retida e do ruído das pesagens.</p>
            )}
            <CampoNumero key={`gasto-${ajustes.gastoFormulaKcal}`} id="dt-gasto" rotulo="Gasto pela fórmula (kcal por dia)" valor={ajustes.gastoFormulaKcal} casas={0} min={1000} max={6000}
              aoSalvar={(v) => void gravarAjustes({ ...ajustes, gastoFormulaKcal: v })} />
          </details>
          <div className="banner dt-banner dt-info"><Icone nome="info" /><span>Isso é só uma comparação de números, não uma avaliação. Quem ajusta a dieta é o nutricionista; leve estes dados para a próxima consulta.</span></div>
        </section>
      </div>
    </div>
  )
}
