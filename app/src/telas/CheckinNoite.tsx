import { useEffect, useRef, useState } from 'react'
import { Agua } from '../componentes/Agua'
import { Cronometro, mmss } from '../componentes/Cronometro'
import { segundosDecorridos } from '../componentes/cronometro-estado'
import { Dialogo } from '../componentes/Dialogo'
import { Falar, SeloFala } from '../componentes/Falar'
import { Icone } from '../componentes/Icone'
import { salvarNoite } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { aguaDe, metasDoDia, xpDoDia } from '../dados/derivados'
import { ehFixo } from '../dominio/bolso'
import { CATEGORIAS_GASTO, CONFIG } from '../dominio/config'
import { aplicarNoite, itensDoUsuario, type FormNoite, type GastoPendente, type GastoTela, type MarcasNoite } from '../dominio/falar'
import { lerReais, reais } from '../dominio/dinheiro'
import { categoriaProvavel, categoriasPorFrequencia, gastosRepetidos } from '../dominio/sugestoes'
import { infoArea } from '../dominio/areas'
import { guardarRascunho, lerRascunho, limparRascunho } from '../dominio/rascunho-checkin'
import type { WorkoutStatus } from '../dominio/tipos'

type Gasto = GastoTela
type Foto = FormNoite & { marcas: MarcasNoite }
type FormTela = Foto & { outro: string }

const TREINO: { v: WorkoutStatus; nome: string; nota: string }[] = [
  { v: 'done', nome: 'Treinei', nota: `+${CONFIG.xp.workout} XP` },
  { v: 'rest', nome: 'Descanso', nota: 'Faz parte do treino' },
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
  // aberto pelo microfone do Hoje, o foco já está no campo do Falar e fica lá (RN259)
  useEffect(() => {
    if (!document.activeElement?.closest('.falar')) titulo.current?.focus()
  }, [])

  // estado salvo do dia: ponto de partida e destino do Descartar
  const [inicial] = useState<FormTela>(() => ({
    feitas: Object.fromEntries(metas.map((g) => [g.id, g.done])),
    treino: existente?.workout_status ?? null,
    dieta: existente?.diet_score ?? null,
    agua: aguaDe(dados, hoje), // já vem com o total do painel (RN29)
    gastos: dados.expenses.filter((e) => e.checkin_id === `${hoje}:night`).map((e) => ({ category: e.category, amount_cents: e.amount_cents })),
    pendentes: [],
    marcas: { metas: {} },
    outro: '',
  }))
  // o que foi preenchido e não salvo volta ao reabrir no mesmo dia (H5.1)
  const [partida] = useState(() => lerRascunho<FormTela>('noite', hoje) ?? inicial)
  const [recuperado, setRecuperado] = useState(partida !== inicial)

  const [feitas, setFeitas] = useState<Record<string, boolean>>(partida.feitas)
  const [treino, setTreino] = useState<WorkoutStatus | null>(partida.treino)
  const [dieta, setDieta] = useState<1 | 2 | 3 | null>(partida.dieta)
  const [agua, setAgua] = useState(partida.agua)
  const [gastos, setGastos] = useState<Gasto[]>(partida.gastos)
  // M3: categoria e valores derivados dos gastos dos últimos 30 dias (nada novo é gravado)
  const [ordem] = useState(() => categoriasPorFrequencia(dados.expenses, hoje))
  const [repetidos] = useState(() => gastosRepetidos(dados.expenses, hoje))
  const [cat, setCat] = useState(() => categoriaProvavel(dados.expenses, hoje))
  const [todasCats, setTodasCats] = useState(false)
  const [outro, setOutro] = useState(partida.outro)
  const [erroValor, setErroValor] = useState('')
  const [salvando, setSalvando] = useState(false)

  // Falar: marcas "pela fala", gastos falados por completar e o estado de antes da última fala (RN81, RN82, RN97, RN98)
  const [marcas, setMarcas] = useState<MarcasNoite>(partida.marcas)
  const [pendentes, setPendentes] = useState<GastoPendente[]>(partida.pendentes)
  const [erroPendente, setErroPendente] = useState<{ id: number; texto: string } | null>(null)
  const [confirmarPendentes, setConfirmarPendentes] = useState(false)
  const aoTocar = useRef<Foto | null>(null)
  const antesDaFala = useRef<Foto | null>(null)
  const semMarca = (campo: 'treino' | 'dieta' | 'agua') => setMarcas((m) => (m[campo] ? { ...m, [campo]: undefined } : m))
  function restaurar(f: Foto) {
    setFeitas(f.feitas)
    setTreino(f.treino)
    setDieta(f.dieta)
    setAgua(f.agua)
    setGastos(f.gastos)
    setPendentes(f.pendentes)
    setMarcas(f.marcas)
    setErroPendente(null)
  }
  function aoEntender(bruto: unknown) {
    const r = aplicarNoite(bruto, { feitas, treino, dieta, agua, gastos, pendentes }, { metas, itens: itensDoUsuario(dados.config.bolso) })
    if (r.aplicou) {
      antesDaFala.current = aoTocar.current
      restaurar({ ...r.form, marcas: { ...marcas, ...r.marcas, metas: { ...marcas.metas, ...r.marcas.metas } } })
    }
    return r
  }
  // cada mudança atualiza o rascunho; sem mudança em relação ao salvo, não há rascunho
  useEffect(() => {
    guardarRascunho('noite', hoje, inicial, { feitas, treino, dieta, agua, gastos, pendentes, marcas, outro })
  }, [hoje, inicial, feitas, treino, dieta, agua, gastos, pendentes, marcas, outro])
  function descartar() {
    restaurar(inicial)
    setOutro(inicial.outro)
    setErroValor('')
    antesDaFala.current = null
    setRecuperado(false)
    titulo.current?.focus() // o botão some; o foco vai para o título
  }
  const mudarPendente = (id: number, parte: Partial<GastoPendente>) => {
    setPendentes((l) => l.map((p) => (p.id === id ? { ...p, ...parte } : p)))
    setErroPendente(null)
  }
  function adicionarPendente(p: GastoPendente) {
    const v = lerReais(p.valor)
    if (!v.ok) return setErroPendente({ id: p.id, texto: p.valor.trim() ? v.erro : 'Falta o valor.' })
    if (!p.categoria) return setErroPendente({ id: p.id, texto: 'Escolha a categoria.' })
    setGastos((g) => [...g, { category: p.categoria!, amount_cents: v.cents, note: p.descricao, fala: true }])
    setPendentes((l) => l.filter((x) => x.id !== p.id))
    setErroPendente(null)
  }

  function addValor(cents: number, category = cat) {
    setGastos((g) => [...g, { category, amount_cents: cents }])
  }
  function addOutro() {
    const r = lerReais(outro)
    if (!r.ok) return setErroValor(r.erro)
    addValor(r.cents)
    setOutro('')
    setErroValor('')
  }

  async function salvar(semPendentes = false) {
    if (salvando) return
    // gasto falado ainda por completar: pergunta antes de salvar sem ele (RN97)
    if (pendentes.length && !semPendentes) return setConfirmarPendentes(true)
    setConfirmarPendentes(false)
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
      limparRascunho('noite')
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
  // gastos lançados pelo Bolso também não são desta lista: só informados, para não lançar de novo (RN103)
  const doBolsoHoje = dados.expenses.filter((e) => e.day === hoje && e.checkin_id === null && !ehFixo(e)).reduce((s, e) => s + e.amount_cents, 0)
  const semValor = pendentes.every((p) => !p.valor.trim())
  const quantos = pendentes.length === 1 ? 'Há 1 gasto' : `Há ${pendentes.length} gastos`

  return (
    <>
      <div className="chead">
        <button type="button" className="back" onClick={() => ctx.irPara('hoje')} aria-label="Voltar para Hoje"><Icone nome="back" /></button>
        <div className="sp"><h1 ref={titulo} tabIndex={-1} className="t2">Check-in da noite</h1></div>
        <Cronometro />
      </div>

      {recuperado && (
        <div className="banner neutro" role="status">
          <Icone nome="repeat" />
          <span className="sp">Recuperamos o que você tinha preenchido.</span>
          <button type="button" className="ghost" onClick={descartar}>Descartar</button>
        </div>
      )}

      <Falar ctx={ctx} tela="noite" contexto={{ hoje, metas: metas.map((g) => ({ position: g.position, title: g.title })) }} aoEntender={aoEntender}
        aoIniciar={() => { aoTocar.current = { feitas, treino, dieta, agua, gastos, pendentes, marcas } }}
        aoDesfazer={() => { if (antesDaFala.current) restaurar(antesDaFala.current); antesDaFala.current = null }}>
        {pendentes.length > 0 && (
          <div className="fpend">
            <b>Falta completar</b>
            {pendentes.map((p) => (
              <div key={p.id} className="pend">
                <span className="nm">{p.descricao}</span>
                <div className="gin">
                  <select aria-label={`Categoria de ${p.descricao}`} value={p.categoria ?? ''} aria-invalid={erroPendente?.id === p.id && !p.categoria ? true : undefined}
                    onChange={(e) => mudarPendente(p.id, { categoria: e.target.value || null })}>
                    <option value="">Categoria</option>
                    {CATEGORIAS_GASTO.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <input inputMode="decimal" placeholder="Valor (R$)" aria-label={`Valor de ${p.descricao} em reais`} value={p.valor}
                    onChange={(e) => mudarPendente(p.id, { valor: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && adicionarPendente(p)} />
                </div>
                {erroPendente?.id === p.id && <p className="err" role="alert">{erroPendente.texto}</p>}
                <div className="row">
                  <button type="button" className="chip" onClick={() => adicionarPendente(p)}><Icone nome="plus" />Adicionar</button>
                  <button type="button" className="ghost" aria-label={`Descartar ${p.descricao}`} onClick={() => { setPendentes(pendentes.filter((x) => x.id !== p.id)); setErroPendente(null) }}>Descartar</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Falar>

      <div className="field falar-prox">
        <span className="lb">Metas cumpridas</span>
        {metas.length ? metas.map((g) => (
          <button key={g.id} type="button" className={`goal ${marcas.metas[g.id] ? 'falado' : ''}`} role="checkbox" aria-checked={feitas[g.id] ?? false}
            onClick={() => {
              setFeitas({ ...feitas, [g.id]: !feitas[g.id] })
              setMarcas((m) => (m.metas[g.id] ? { ...m, metas: Object.fromEntries(Object.entries(m.metas).filter(([k]) => k !== g.id)) } : m))
            }} style={{ ['--c' as string]: infoArea(dados.config, g.area_slug).cor }}>
            <span className="box"><Icone nome="check" /></span>
            <span className="gt"><span>{g.title}</span><small>{infoArea(dados.config, g.area_slug).nome}</small><SeloFala marca={marcas.metas[g.id]} /></span>
            <span className="xp">+{CONFIG.xp.goalDone} XP</span>
          </button>
        )) : <div className="empty"><b>Nenhuma meta hoje</b>Sem problema, siga para o treino.</div>}
      </div>

      <div className="field">
        <div className="lbrow" id="tr-rot"><span className="lb">Treino de hoje</span><SeloFala marca={marcas.treino} /></div>
        <div className={`seg c3 ${marcas.treino ? 'falado' : ''}`} role="radiogroup" aria-labelledby="tr-rot">
          {TREINO.map((o) => (
            <button key={o.v} type="button" className={`opt ${o.v !== 'done' ? 'no' : ''}`} role="radio" aria-checked={treino === o.v} onClick={() => { setTreino(o.v); semMarca('treino') }}>{o.nome}<small>{o.nota}</small></button>
          ))}
        </div>
      </div>

      <div className="field">
        <div className="lbrow" id="di-rot"><span className="lb">Como foi a dieta?</span><SeloFala marca={marcas.dieta} /></div>
        <div className={`seg c3 ${marcas.dieta ? 'falado' : ''}`} role="radiogroup" aria-labelledby="di-rot">
          {DIETA.map((o) => (
            <button key={o.v} type="button" className={`opt ${o.v === 1 ? 'no' : ''}`} role="radio" aria-checked={dieta === o.v} onClick={() => { setDieta(o.v); semMarca('dieta') }}>{o.nome}<small>{o.nota}</small></button>
          ))}
        </div>
      </div>

      <div className={`field ${marcas.agua ? 'falado-agua' : ''}`}>
        {marcas.agua && <div className="lbrow"><span className="lb">Água</span><SeloFala marca={marcas.agua} /></div>}
        <Agua estado={agua} aoMudar={(a) => { setAgua(a); semMarca('agua') }} compacto />
      </div>

      <div className="field">
        <span className="lb">Gastos do dia</span>
        {repetidos.length > 0 ? (
          <>
            <p className="help" style={{ marginTop: 0, marginBottom: 8 }} id="rep-rot">Repetidos: um toque lança</p>
            <div className="chips num" role="group" aria-labelledby="rep-rot" style={{ marginBottom: 12 }}>
              {repetidos.map((r) => (
                <button key={`${r.category}|${r.amount_cents}`} type="button" className="chip" onClick={() => addValor(r.amount_cents, r.category)}>
                  <Icone nome="plus" />{r.category} {reais(r.amount_cents)}
                </button>
              ))}
            </div>
          </>
        ) : null}
        <div className="chips" role="group" aria-label="Categoria do gasto">
          {(todasCats ? ordem : ordem.slice(0, 5)).map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={cat === c} onPointerDown={(e) => e.preventDefault()} onClick={() => setCat(c)}>{c}</button>
          ))}
          {!todasCats && <button type="button" className="chip" aria-expanded={false} onClick={() => setTodasCats(true)}>Mais categorias</button>}
        </div>
        {repetidos.length === 0 && (
          <div className="chips num" style={{ marginTop: 8 }}>
            {[10, 20, 50, 100].map((v) => <button key={v} type="button" className="chip" aria-label={`Lançar ${reais(v * 100)} em ${cat}`} onClick={() => addValor(v * 100)}>+ {reais(v * 100)}</button>)}
          </div>
        )}
        <p className="help" style={{ marginTop: 12 }}>Escolha a categoria e digite o valor.</p>
        <div className="gin" style={{ marginTop: 8 }}>
          <input inputMode="decimal" enterKeyHint="done" placeholder={`Valor em ${cat} (R$)`} aria-label={`Valor em reais, categoria ${cat}`} value={outro} aria-invalid={erroValor ? true : undefined}
            onChange={(e) => { setOutro(e.target.value); setErroValor('') }} onKeyDown={(e) => e.key === 'Enter' && addOutro()} />
          {/* não rouba o foco: o teclado continua aberto para o próximo valor */}
          <button type="button" className="chip" style={{ background: 'var(--s3)' }} onPointerDown={(e) => e.preventDefault()} onClick={addOutro}>Adicionar</button>
        </div>
        {erroValor && <p className="err" role="alert">{erroValor}</p>}
        {gastos.length ? (
          <>
            {gastos.map((g, i) => (
              <div key={i} className={`exp ${g.fala ? 'falado' : ''}`}>
                <span className="sp">{g.category}{g.fala && <small className="mut"> · {g.note ? `${g.note} · ` : ''}pela fala</small>}</span>
                {g.fala && <span className="selo fala" aria-hidden="true"><Icone nome="mic" /></span>}
                <b className="num">{reais(g.amount_cents)}</b>
                <button type="button" className="ghost" style={{ color: 'var(--mu2)' }} aria-label={`Remover gasto de ${reais(g.amount_cents)} em ${g.category}`}
                  onClick={() => setGastos(gastos.filter((_, j) => j !== i))}><Icone nome="x" /></button>
              </div>
            ))}
            <p className="help">Total de hoje: <b className="num">{reais(total)}</b></p>
          </>
        ) : <div className="empty" style={{ marginTop: 12, padding: 16 }}><b style={{ fontSize: 'calc(15 * var(--pt))' }}>Sem gastos lançados</b>Sem gastos? Tudo bem, salve assim.</div>}
        {fixosDoMes > 0 && <p className="help">Fixos já lançados este mês: <b className="num">{reais(fixosDoMes)}</b></p>}
        {doBolsoHoje > 0 && <p className="help">Lançados pelo Bolso hoje: <b className="num">{reais(doBolsoHoje)}</b></p>}
      </div>

      <div className="savebar"><button type="button" className="cta" disabled={salvando} onClick={() => void salvar()}>{salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />Salvar check-in da noite</>}</button></div>

      <Dialogo aberto={confirmarPendentes} aoFechar={() => setConfirmarPendentes(false)}
        titulo={`${quantos} ${semValor ? 'sem valor' : 'por completar'}. Salvar sem ${pendentes.length === 1 ? 'ele' : 'eles'}?`}>
        <p className="mut">{pendentes.map((p) => p.descricao).join(', ')}: complete em "Falta completar" ou salve assim mesmo.</p>
        <div className="acoes">
          <button type="button" className="cta" onClick={() => void salvar(true)}>Salvar sem {pendentes.length === 1 ? 'ele' : 'eles'}</button>
          <button type="button" className="btn2" onClick={() => setConfirmarPendentes(false)}>Voltar e completar</button>
        </div>
      </Dialogo>
    </>
  )
}
