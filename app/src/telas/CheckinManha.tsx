import { useEffect, useRef, useState } from 'react'
import { ConfirmarPeso } from '../componentes/ConfirmarPeso'
import { Cronometro, mmss } from '../componentes/Cronometro'
import { segundosDecorridos } from '../componentes/cronometro-estado'
import { Falar, SeloFala } from '../componentes/Falar'
import { Icone } from '../componentes/Icone'
import { BotaoArea, SeletorArea } from '../componentes/SeletorArea'
import { BlocoFotos } from './Fotos'
import { salvarManha } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { metasDoDia, pesosPorDia, xpDoDia } from '../dados/derivados'
import { aplicarManha, type FormManha, type MarcasManha } from '../dominio/falar'
import { formatarHoras, metaSono, xpSono } from '../dominio/sono'
import { linhasVisiveis, metasDeOntem, preencherVazias, sonoInicial, type MetaRascunho } from '../dominio/sugestoes'
import { formatarKg, lerPeso, precisaConfirmarPeso } from '../dominio/peso'
import type { Sugestao } from '../dominio/personalizacao'
import { MAX_METAS_DIA } from '../dominio/tipos'
import { guardarRascunho, lerRascunho, limparRascunho } from '../dominio/rascunho-checkin'

const ENERGIA = ['Baixa', 'Fraca', 'Ok', 'Boa', 'Alta']

type FormTela = FormManha & { marcas: MarcasManha }

export function CheckinManha({ ctx }: { ctx: Ctx }) {
  const { dados, hoje, db } = ctx
  const meta = metaSono(hoje)
  const existente = dados.checkins.find((c) => c.id === `${hoje}:morning`)
  const pesos = pesosPorDia(dados)
  const pesoHoje = pesos.find((p) => p.dia === hoje)
  const ultimo = [...pesos].reverse().find((p) => p.dia < hoje) ?? null
  const titulo = useRef<HTMLHeadingElement>(null)

  const atuais = metasDoDia(dados, hoje)
  // estado salvo do dia: ponto de partida e destino do Descartar
  const [inicial] = useState<FormTela>(() => {
    // uma linha por vaga (posição 1 a 6): 3 de início, ou até a última preenchida (RN330, RN331)
    const vagas = Array.from({ length: MAX_METAS_DIA }, (_, i) => {
      const g = atuais.find((x) => x.position === i + 1)
      return { title: g?.title ?? '', area_slug: g?.area_slug ?? 'trabalho' }
    })
    return {
      peso: pesoHoje ? formatarKg(pesoHoje.kg) : '',
      // O sono começa vazio: registrar pede um toque, para o valor ser sempre conferido.
      sono: existente ? existente.sleep_hours : null,
      energia: existente?.energy ?? null,
      metas: vagas.slice(0, linhasVisiveis(vagas)),
      marcas: { metas: {} },
    }
  })
  // o que foi preenchido e não salvo volta ao reabrir no mesmo dia (H5.1)
  const [partida] = useState(() => lerRascunho<FormTela>('manha', hoje) ?? inicial)
  const [recuperado, setRecuperado] = useState(partida !== inicial)

  const [peso, setPeso] = useState(partida.peso)
  const [erroPeso, setErroPeso] = useState('')
  const [sono, setSono] = useState<number | null>(partida.sono)
  // O habitual do mesmo tipo de dia serve só de ponto de partida dos botões de meia hora.
  const habitual = sonoInicial(dados.checkins, hoje) ?? meta
  const [energia, setEnergia] = useState<number | null>(partida.energia)
  const [metas, setMetas] = useState<MetaRascunho[]>(partida.metas)
  const [areaDe, setAreaDe] = useState<number | null>(null) // linha com a folha "Área" aberta
  const focarMeta = useRef<number | null>(null)
  const ontem = metasDeOntem(dados.goals, hoje)
  const [confirmar, setConfirmar] = useState<number | null>(null)
  const [salvando, setSalvando] = useState(false)

  // Falar: marcas "pela fala" por campo e o estado de antes da última fala, para o Desfazer (RN81, RN82)
  const [marcas, setMarcas] = useState<MarcasManha>(partida.marcas)
  const aoTocar = useRef<(FormManha & { marcas: MarcasManha }) | null>(null)
  const antesDaFala = useRef<(FormManha & { marcas: MarcasManha }) | null>(null)
  const semMarca = (campo: 'peso' | 'sono' | 'energia') => setMarcas((m) => (m[campo] ? { ...m, [campo]: undefined } : m))
  function restaurar(f: FormManha & { marcas: MarcasManha }) {
    setPeso(f.peso)
    setErroPeso('')
    setSono(f.sono)
    setEnergia(f.energia)
    setMetas(f.metas)
    setMarcas(f.marcas)
  }
  function aoEntender(bruto: unknown) {
    const r = aplicarManha(bruto, { peso, sono, energia, metas }, { ultimoPeso: ultimo?.kg ?? null, sugestoes: dados.config.metas_sugeridas })
    if (r.aplicou) {
      antesDaFala.current = aoTocar.current
      restaurar({ ...r.form, marcas: { ...marcas, ...r.marcas, metas: { ...marcas.metas, ...r.marcas.metas } } })
    }
    return r
  }

  // cada mudança atualiza o rascunho; sem mudança em relação ao salvo, não há rascunho
  useEffect(() => {
    guardarRascunho('manha', hoje, inicial, { peso, sono, energia, metas, marcas })
  }, [hoje, inicial, peso, sono, energia, metas, marcas])
  function descartar() {
    restaurar(inicial)
    antesDaFala.current = null
    setRecuperado(false)
    titulo.current?.focus() // o botão some; o foco vai para o título
  }

  // aberto pelo microfone do Hoje, o foco já está no campo do Falar e fica lá (RN259)
  useEffect(() => {
    if (!document.activeElement?.closest('.falar')) titulo.current?.focus()
  }, [])

  const base = (() => {
    const l = lerPeso(peso)
    return l.ok ? l.kg : ultimo?.kg ?? null
  })()
  const lido = lerPeso(peso)
  const dif = lido.ok && ultimo ? Math.round((lido.kg - ultimo.kg) * 10) / 10 : 0
  const variacao = dif ? `${dif < 0 ? '▼' : '▲'} ${formatarKg(Math.abs(dif))}` : ''
  function passo(delta: number) {
    if (base === null) return
    setPeso(formatarKg(Math.round((base + delta) * 10) / 10))
    setErroPeso('')
    semMarca('peso')
  }

  async function gravar(pesoKg: number | null) {
    if (salvando) return // clique duplo não grava duas vezes (CA2)
    setSalvando(true)
    const antes = xpDoDia(dados, hoje)
    const seg = segundosDecorridos()
    try {
      await salvarManha(db, { day: hoje, pesoKg, sleepHours: sono, energy: energia, goals: metas })
      limparRascunho('manha')
      const novo = await ctx.recarregar()
      ctx.irPara('hoje')
      const ganho = xpDoDia(novo, hoje) - antes
      ctx.avisar(`Check-in salvo em ${mmss(seg)}${ganho > 0 ? `. +${ganho} XP` : ''}`)
    } catch {
      setSalvando(false)
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
    }
  }
  function salvar() {
    if (peso.trim() === '') return void gravar(null)
    const l = lerPeso(peso)
    if (!l.ok) {
      setErroPeso(l.erro)
      document.getElementById('peso')?.focus()
      return
    }
    if (precisaConfirmarPeso(l.kg, ultimo?.kg ?? null)) return setConfirmar(l.kg)
    void gravar(l.kg)
  }
  function sugerir(s: Sugestao) {
    setMetas(preencherVazias(metas, [{ title: s.titulo, area_slug: s.area }]))
  }
  const preenchidas = metas.every((m) => m.title.trim())
  const cheias = preenchidas && metas.length >= MAX_METAS_DIA
  function adicionarMeta() {
    focarMeta.current = metas.length
    setMetas([...metas, { title: '', area_slug: 'trabalho' }])
  }
  // a linha nova já vem com o foco no título (RN330)
  useEffect(() => {
    if (focarMeta.current === null) return
    document.getElementById(`meta-${focarMeta.current}`)?.focus()
    focarMeta.current = null
  }, [metas.length])
  const ontemNovas = ontem.filter((o) => !metas.some((m) => m.title.trim() === o.title.trim()))
  const mudarMeta = (i: number, parte: Partial<(typeof metas)[number]>) => {
    setMetas(metas.map((m, j) => (j === i ? { ...m, ...parte } : m)))
    setMarcas((m) => (m.metas[i] ? { ...m, metas: Object.fromEntries(Object.entries(m.metas).filter(([k]) => +k !== i)) } : m))
  }
  const horas = [5, 6, 7, 8, 9]
  const escolherSono = (h: number | null) => {
    setSono(h)
    semMarca('sono')
  }
  const mudarSono = (h: number) => escolherSono(Math.min(12, Math.max(3, h)))

  return (
    <>
      <div className="chead">
        <button type="button" className="back" onClick={() => ctx.irPara('hoje')} aria-label="Voltar para Hoje"><Icone nome="back" /></button>
        <div className="sp"><h1 ref={titulo} tabIndex={-1} className="t2">Check-in da manhã</h1></div>
        <Cronometro />
      </div>

      {recuperado && (
        <div className="banner neutro" role="status">
          <Icone nome="repeat" />
          <span className="sp">Recuperamos o que você tinha preenchido.</span>
          <button type="button" className="ghost" onClick={descartar}>Descartar</button>
        </div>
      )}

      <Falar ctx={ctx} tela="manha" contexto={{ hoje, areas: dados.config.areas }} aoEntender={aoEntender}
        aoIniciar={() => { aoTocar.current = { peso, sono, energia, metas, marcas } }}
        aoDesfazer={() => { if (antesDaFala.current) restaurar(antesDaFala.current); antesDaFala.current = null }} />

      <div className="field falar-prox">
        <div className="lbrow"><label htmlFor="peso">Peso de hoje</label><SeloFala marca={marcas.peso} id="peso-fala" /></div>
        <div className="step">
          <button type="button" className="sbtn" disabled={base === null} onClick={() => passo(-0.1)} aria-label="Diminuir 0,1 kg"><Icone nome="minus" /></button>
          <input id="peso" className={`big ${marcas.peso ? 'falado' : ''}`} inputMode="decimal" autoComplete="off" placeholder={ultimo ? formatarKg(ultimo.kg) : '0,0'} value={peso} aria-invalid={erroPeso ? true : undefined}
            aria-describedby={`peso-ajuda${marcas.peso ? ' peso-fala' : ''}`} onChange={(e) => { setPeso(e.target.value); setErroPeso(''); semMarca('peso') }} />
          <button type="button" className="sbtn" disabled={base === null} onClick={() => passo(0.1)} aria-label="Aumentar 0,1 kg"><Icone nome="plus" /></button>
        </div>
        <p className="unit" id="peso-ajuda">
          {ultimo ? <>kg · toque − ou + para ajustar a partir de {formatarKg(ultimo.kg)}</> : 'kg · opcional, vírgula ou ponto'}
          {variacao && <span className="mini num">{variacao}</span>}
        </p>
        {ultimo && !peso.trim() && (
          <button type="button" className="chip" style={{ marginTop: 8 }} onClick={() => { setPeso(formatarKg(ultimo.kg)); setErroPeso(''); semMarca('peso') }}>
            Igual a ontem ({formatarKg(ultimo.kg)} kg)
          </button>
        )}
        {erroPeso && <p className="err" role="alert">{erroPeso}</p>}
      </div>

      {/* opcional e fora do rascunho: a foto grava na hora, sem esperar o Salvar */}
      <BlocoFotos ctx={ctx} />

      <div className="field">
        <div className="lbrow" id="sono-rot">
          <span className="lb">Quanto você dormiu? <span className="mut" style={{ fontWeight: 400 }}>(meta de hoje: {meta} h)</span></span><SeloFala marca={marcas.sono} />
        </div>
        <div className={`chips ${marcas.sono ? 'falado' : ''}`} role="group" aria-labelledby="sono-rot">
          {horas.map((h) => (
            <button key={h} type="button" className="chip num" aria-pressed={sono === h} style={{ minWidth: 56, justifyContent: 'center' }} onClick={() => escolherSono(sono === h ? null : h)}>{h} h</button>
          ))}
          <button type="button" className="chip" aria-label="Menos meia hora" style={{ width: 44, padding: 0, justifyContent: 'center' }} onClick={() => mudarSono((sono ?? habitual) - 0.5)}><Icone nome="minus" /></button>
          <button type="button" className="chip" aria-label="Mais meia hora" style={{ width: 44, padding: 0, justifyContent: 'center' }} onClick={() => mudarSono((sono ?? habitual) + 0.5)}><Icone nome="plus" /></button>
        </div>
        <p className="sstat">
          <Icone nome={sono !== null && sono >= meta ? 'check' : 'moon'} />
          {sono === null ? <span>Sem registro de sono. Pode pular.</span> : (
            <span><b className="num">{formatarHoras(sono)}</b> · meta {meta} h · <b className="num">+{xpSono(sono, meta)} XP</b></span>
          )}
        </p>
      </div>

      <div className="field">
        <div className="lbrow" id="en-rot"><span className="lb">Energia agora</span><SeloFala marca={marcas.energia} /></div>
        <div className={`seg c5 ${marcas.energia ? 'falado' : ''}`} role="radiogroup" aria-labelledby="en-rot">
          {ENERGIA.map((nome, i) => (
            <button key={nome} type="button" className="opt en" role="radio" aria-checked={energia === i + 1} aria-label={`Energia ${i + 1}, ${nome}`} onClick={() => { setEnergia(i + 1); semMarca('energia') }}>{i + 1}<small>{nome}</small></button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="lb">Metas de hoje</span>
        {cheias ? <p className="help" style={{ marginTop: 0, marginBottom: 8 }}>As 6 metas estão preenchidas. Limpe uma para trocar.</p> : (
          <div className="chips" style={{ marginBottom: 12 }} role="group" aria-label="Sugestões de meta">
            {ontemNovas.length > 0 && (
              <button type="button" className="chip" onClick={() => setMetas(preencherVazias(metas, ontem))}><Icone nome="back" />Repetir metas de ontem</button>
            )}
            {dados.config.metas_sugeridas.filter((s) => !metas.some((m) => m.title === s.titulo)).map((s) => (
              <button key={s.titulo} type="button" className="chip" onClick={() => sugerir(s)}><Icone nome="plus" />{s.titulo}</button>
            ))}
          </div>
        )}
        {metas.map((m, i) => (
          <div key={i} className={`gin ${marcas.metas[i] ? 'falado' : ''}`}>
            <BotaoArea ctx={ctx} area={m.area_slug} rotulo={`Área da meta ${i + 1}`} aoAbrir={() => setAreaDe(i)} />
            <input id={`meta-${i}`} aria-label={`Meta ${i + 1}${marcas.metas[i] ? ', pela fala' : ''}`} placeholder={`Meta ${i + 1}`} maxLength={80} value={m.title} enterKeyHint="next" autoCapitalize="sentences"
              onChange={(e) => mudarMeta(i, { title: e.target.value })} />
            {marcas.metas[i] && <span className="selo fala" title="pela fala"><Icone nome="mic" /><span className="sr">pela fala</span></span>}
            <button type="button" className="tr" aria-label={`Limpar meta ${i + 1}`} onClick={() => mudarMeta(i, { title: '' })}><Icone nome="x" /></button>
          </div>
        ))}
        {preenchidas && metas.length < MAX_METAS_DIA && (
          <button type="button" className="btn2 maismeta" onClick={adicionarMeta}><Icone nome="plus" />Adicionar meta</button>
        )}
      </div>

      <SeletorArea ctx={ctx} aberto={areaDe !== null} atual={areaDe !== null ? metas[areaDe]?.area_slug ?? 'trabalho' : 'trabalho'}
        aoEscolher={(slug) => { if (areaDe !== null) mudarMeta(areaDe, { area_slug: slug }) }} aoFechar={() => setAreaDe(null)} />

      <div className="savebar"><button type="button" className="cta" disabled={salvando} onClick={salvar}>{salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />Salvar check-in da manhã</>}</button></div>

      <ConfirmarPeso kg={confirmar} ultimoKg={ultimo?.kg ?? null} aoFechar={() => setConfirmar(null)}
        aoConfirmar={() => { const k = confirmar; setConfirmar(null); if (k !== null) void gravar(k) }}
        aoCorrigir={() => { setConfirmar(null); document.getElementById('peso')?.focus() }} />
    </>
  )
}
