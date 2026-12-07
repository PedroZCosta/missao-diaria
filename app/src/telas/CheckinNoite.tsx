import { useEffect, useRef, useState } from 'react'
import { Agua } from '../componentes/Agua'
import { Cronometro, mmss } from '../componentes/Cronometro'
import { segundosDecorridos } from '../componentes/cronometro-estado'
import { Icone } from '../componentes/Icone'
import { salvarNoite } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { aguaDe, metasDoDia, xpDoDia } from '../dados/derivados'
import { ehFixo } from '../dominio/bolso'
import { CATEGORIAS_GASTO, CONFIG } from '../dominio/config'
import { lerReais, reais } from '../dominio/dinheiro'
import { AREAS, type WorkoutStatus } from '../dominio/tipos'

interface Gasto { category: string; amount_cents: number }

const TREINO: { v: WorkoutStatus; nome: string; nota: string }[] = [
  { v: 'done', nome: 'Treinei', nota: `+${CONFIG.xp.workout} XP` },
  { v: 'rest', nome: 'Folga', nota: 'Descanso conta' },
  { v: 'skipped', nome: 'Pulei', nota: 'Sem problema' },
]
const DIETA: { v: 1 | 2 | 3; nome: string; nota: string }[] = [
  { v: 3, nome: 'No plano', nota: `+${CONFIG.xp.dietBest} XP` },
  { v: 2, nome: 'Mais ou menos', nota: `+${CONFIG.xp.dietMid} XP` },
  { v: 1, nome: 'Fugi do plano', nota: '+0 XP' },
]

export function CheckinNoite({ ctx }: { ctx: Ctx }) {
  const { dados, hoje, db } = ctx
  const existente = dados.checkins.find((c) => c.id === `${hoje}:night`)
  const metas = metasDoDia(dados, hoje)
  const titulo = useRef<HTMLHeadingElement>(null)
  useEffect(() => titulo.current?.focus(), [])

  const [feitas, setFeitas] = useState<Record<string, boolean>>(() => Object.fromEntries(metas.map((g) => [g.id, g.done])))
  const [treino, setTreino] = useState<WorkoutStatus | null>(existente?.workout_status ?? null)
  const [dieta, setDieta] = useState<1 | 2 | 3 | null>(existente?.diet_score ?? null)
  const [agua, setAgua] = useState(() => aguaDe(dados, hoje)) // já vem com o total do painel (RN29)
  const [gastos, setGastos] = useState<Gasto[]>(() =>
    dados.expenses.filter((e) => e.checkin_id === `${hoje}:night`).map((e) => ({ category: e.category, amount_cents: e.amount_cents })))
  const [cat, setCat] = useState<string>('Mercado')
  const [outro, setOutro] = useState('')
  const [erroValor, setErroValor] = useState('')
  const [salvando, setSalvando] = useState(false)

  function addValor(cents: number) {
    setGastos((g) => [...g, { category: cat, amount_cents: cents }])
  }
  function addOutro() {
    const r = lerReais(outro)
    if (!r.ok) return setErroValor(r.erro)
    addValor(r.cents)
    setOutro('')
    setErroValor('')
  }

  async function salvar() {
    if (salvando) return
    setSalvando(true)
    const antes = xpDoDia(dados, hoje)
    const seg = segundosDecorridos()
    try {
      // valor digitado e ainda não adicionado entra junto, para não perder o gasto
      const extra = outro.trim() ? lerReais(outro) : null
      if (extra && !extra.ok) {
        setSalvando(false)
        return setErroValor(extra.erro)
      }
      const lista = extra?.ok ? [...gastos, { category: cat, amount_cents: extra.cents }] : gastos
      await salvarNoite(db, { day: hoje, workout: treino, diet: dieta, water: agua, goalsDone: feitas, expenses: lista })
      const novo = await ctx.recarregar()
      ctx.irPara('hoje')
      const ganho = xpDoDia(novo, hoje) - antes
      ctx.avisar(`Check-in salvo em ${mmss(seg)}${ganho > 0 ? `. +${ganho} XP` : ''}`)
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }
  const total = gastos.reduce((s, g) => s + g.amount_cents, 0)
  // fixos automáticos não aparecem na lista nem são apagados aqui (RN48), só informados
  const fixosDoMes = dados.expenses.filter((e) => ehFixo(e) && e.day.startsWith(hoje.slice(0, 7))).reduce((s, e) => s + e.amount_cents, 0)

  return (
    <>
      <div className="chead">
        <button type="button" className="back" onClick={() => ctx.irPara('hoje')} aria-label="Voltar ao painel"><Icone nome="back" /></button>
        <div className="sp"><h1 ref={titulo} tabIndex={-1} style={{ fontSize: 22 }}>Check-in da noite</h1></div>
        <Cronometro />
      </div>

      <div className="field" style={{ marginTop: 8 }}>
        <span className="lb">Metas cumpridas</span>
        {metas.length ? metas.map((g) => (
          <button key={g.id} type="button" className="goal" role="checkbox" aria-checked={feitas[g.id] ?? false}
            onClick={() => setFeitas({ ...feitas, [g.id]: !feitas[g.id] })} style={{ ['--c' as string]: AREAS[g.area_slug].cor }}>
            <span className="box"><Icone nome="check" /></span>
            <span className="gt">{g.title}<br /><small className="mut" style={{ fontSize: 12 }}>{dados.config.areas[g.area_slug]}</small></span>
            <span className="xp">+{CONFIG.xp.goalDone} XP</span>
          </button>
        )) : <div className="empty"><b>Nenhuma meta hoje</b>Sem problema, siga para o treino.</div>}
      </div>

      <div className="field">
        <span className="lb" id="tr-rot">Treino de hoje</span>
        <div className="seg c3" role="radiogroup" aria-labelledby="tr-rot">
          {TREINO.map((o) => (
            <button key={o.v} type="button" className={`opt ${o.v !== 'done' ? 'no' : ''}`} role="radio" aria-checked={treino === o.v} onClick={() => setTreino(o.v)}>{o.nome}<small>{o.nota}</small></button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="lb" id="di-rot">Como foi a dieta?</span>
        <div className="seg c3" role="radiogroup" aria-labelledby="di-rot">
          {DIETA.map((o) => (
            <button key={o.v} type="button" className={`opt ${o.v === 1 ? 'no' : ''}`} role="radio" aria-checked={dieta === o.v} onClick={() => setDieta(o.v)}>{o.nome}<small>{o.nota}</small></button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="lb">Água do dia <span className="mut" style={{ fontWeight: 400 }}>(já preenchida, edite se precisar)</span></span>
        <Agua estado={agua} aoMudar={setAgua} />
      </div>

      <div className="field">
        <span className="lb">Gastos do dia</span>
        <div className="chips" role="group" aria-label="Categoria do gasto">
          {CATEGORIAS_GASTO.map((c) => (
            <button key={c} type="button" className="chip cat" style={{ ['--c' as string]: 'var(--ac)' }} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>
          ))}
        </div>
        <p className="help" style={{ marginTop: 12 }}>Toque um valor para lançar em <b>{cat}</b>:</p>
        <div className="chips" style={{ marginTop: 8 }}>
          {[10, 20, 50, 100].map((v) => <button key={v} type="button" className="chip" onClick={() => addValor(v * 100)}>+ {reais(v * 100)}</button>)}
        </div>
        <div className="gin" style={{ marginTop: 12 }}>
          <input inputMode="decimal" placeholder="Outro valor (R$)" aria-label="Outro valor em reais" value={outro} aria-invalid={erroValor ? true : undefined}
            onChange={(e) => { setOutro(e.target.value); setErroValor('') }} onKeyDown={(e) => e.key === 'Enter' && addOutro()} />
          <button type="button" className="chip" style={{ background: 'var(--s3)' }} onClick={addOutro}>Adicionar</button>
        </div>
        {erroValor && <p className="err" role="alert">{erroValor}</p>}
        {gastos.length ? (
          <>
            {gastos.map((g, i) => (
              <div key={i} className="exp">
                <span className="sp">{g.category}</span><b className="num">{reais(g.amount_cents)}</b>
                <button type="button" className="tr" style={{ width: 44, height: 44, color: 'var(--mu)' }} aria-label={`Remover gasto de ${reais(g.amount_cents)} em ${g.category}`}
                  onClick={() => setGastos(gastos.filter((_, j) => j !== i))}><Icone nome="x" /></button>
              </div>
            ))}
            <p className="help">Total de hoje: <b className="num">{reais(total)}</b></p>
          </>
        ) : <div className="empty" style={{ marginTop: 12, padding: 16 }}><b style={{ fontSize: 15 }}>Sem gastos lançados</b>Sem gastos? Tudo bem, salve assim.</div>}
        {fixosDoMes > 0 && <p className="help">Fixos já lançados este mês: <b className="num">{reais(fixosDoMes)}</b></p>}
      </div>

      <div className="savebar"><button type="button" className="cta" disabled={salvando} onClick={salvar}><Icone nome="check" />Salvar check-in da noite</button></div>
    </>
  )
}
