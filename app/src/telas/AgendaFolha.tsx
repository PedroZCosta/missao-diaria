import { useEffect, useRef, useState } from 'react'
import { Icone } from '../componentes/Icone'
import {
  DIAS_DA_REPETICAO, duracaoEntre, erroDosCampos, fimDe, MAX_AGENDA, MIN_DIA, NOME_DIA_SEMANA, nomeAcessivel, ORDEM_SEMANA, textoHorario, textoRepeticao,
  tipoRepeticao, type CamposEvento, type Ocorrencia, type OcorrenciaMarcada, type TipoRepeticao,
} from '../dominio/agenda'
import { dataLonga, diaDaSemana, ehDiaValido } from '../dominio/datas'
import { SeletorArea } from '../componentes/SeletorArea'
import type { Ctx } from '../dados/contexto'
import { corDaArea, infoArea, maisUsadas, nomeDaArea, type ConfigAreas } from '../dominio/areas'
import type { AgendaEvent } from '../dominio/tipos'
import '../estilos-lotes/lote6.css'

export type ModoFolha = 'novo' | 'editar' | 'so_este' | 'todos'
export const TITULO_DA_FOLHA: Record<ModoFolha, string> = {
  novo: 'Novo evento', editar: 'Editar evento', so_este: 'Editar só este dia', todos: 'Editar todos os dias',
}

const ATALHOS = [{ min: 30, rotulo: '30 min' }, { min: 60, rotulo: '1 h' }, { min: 90, rotulo: '1h30' }, { min: 120, rotulo: '2 h' }]
const REPETICOES: { tipo: TipoRepeticao; rotulo: string }[] = [
  { tipo: 'nao', rotulo: 'Não repete' }, { tipo: 'todo_dia', rotulo: 'Todo dia' }, { tipo: 'uteis', rotulo: 'Dias úteis' }, { tipo: 'dias', rotulo: 'Dias da semana' },
]
const LETRA_DIA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']

/**
 * Linha de uma ocorrência na lista do dia e na folha do dia do mês (RN200, RN249). O marcador "Agora" ou "Passou" fica embaixo
 * da hora, à esquerda, para nunca cair sob o "+" do canto direito; o título ocupa uma linha só (RN255).
 */
export function LinhaOcorrencia({ o, areas, aoAbrir }: { o: OcorrenciaMarcada; areas: ConfigAreas; aoAbrir: (o: OcorrenciaMarcada) => void }) {
  const fim = fimDe(o.start, o.duration_min)
  return (
    <button type="button" className={`ag agb ${o.passou ? 'past' : o.agora ? 'now' : ''}`} style={{ ['--c' as string]: corDaArea(o.area_slug, areas) }}
      aria-label={`${nomeAcessivel(o, nomeDaArea(o.area_slug, areas))}${o.agora ? ', agora' : o.passou ? ', passou' : ''}`} onClick={() => aoAbrir(o)}>
      <span className="aghora">
        <b className={o.ini < 0 ? 'ontem' : ''}>{o.ini < 0 ? 'desde ontem' : o.start}</b>
        {o.passou ? <span className="st"><Icone nome="check" />Passou</span> : o.agora ? <span className="st">Agora</span> : null}
      </span>
      <span className="sp">
        <span className="agtit">
          {o.principal && <Icone nome="star" className="estrela" />}
          <span className="tx">{o.title}</span>
          {o.repete && <Icone nome="repeat" className="rep" />}
        </span>
        {o.duration_min > 0 && <small className="num">até {fim.hora}{o.fim > MIN_DIA ? ' de amanhã' : ''}</small>}
      </span>
    </button>
  )
}

/**
 * Formulário de "Novo evento" e das três edições (seção 7.3 da spec da agenda). `aoSalvar` devolve a mensagem de erro,
 * ou nulo quando gravou: com erro, a folha continua aberta com o que foi digitado (RN236).
 */
export function FolhaEvento({ modo, inicial, ctx, aoSalvar, aoCancelar }: {
  modo: ModoFolha
  inicial: CamposEvento
  ctx: Ctx
  aoSalvar: (campos: CamposEvento) => Promise<string | null>
  aoCancelar: () => void
}) {
  const [titulo, setTitulo] = useState(inicial.title)
  const [dia, setDia] = useState(inicial.day)
  const [inicio, setInicio] = useState(inicial.start)
  const [duracao, setDuracao] = useState(inicial.duration_min)
  const [area, setArea] = useState(inicial.area_slug)
  const [outras, setOutras] = useState(false) // folha "Área" aberta sobre esta (RN344)
  const areas = ctx.dados.config
  // as 6 mais usadas viram chips; a área atual entra junto se não estiver entre elas (inclusive apagada ou desconhecida)
  const chips = maisUsadas(areas, ctx.dados.goals, ctx.dados.events, ctx.hoje)
  const daAtual = chips.some((a) => a.slug === area) ? null : infoArea(areas, area)
  const [repete, setRepete] = useState<TipoRepeticao>(tipoRepeticao(inicial.weekdays))
  const [dias, setDias] = useState<number[]>(inicial.weekdays)
  const [ate, setAte] = useState(inicial.until ?? '')
  const [nota, setNota] = useState(inicial.note ?? '')
  const [notaAberta, setNotaAberta] = useState(Boolean(inicial.note))
  const [principal, setPrincipal] = useState(inicial.featured === true)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [tentou, setTentou] = useState(false) // tocou em "Salvar" com algo faltando: o motivo vira erro
  const campoTitulo = useRef<HTMLInputElement>(null)
  // a folha pode trocar de conteúdo com o diálogo já aberto (do detalhe para a edição): o foco vai para o título do mesmo jeito
  useEffect(() => campoTitulo.current?.focus(), [])

  const comRepeticao = modo !== 'so_este'
  const weekdays = !comRepeticao ? [] : repete === 'dias' ? [...dias].sort((a, b) => a - b) : DIAS_DA_REPETICAO[repete]
  const campos: CamposEvento = {
    title: titulo, area_slug: area, day: dia, start: inicio, duration_min: duracao, note: nota, weekdays, until: weekdays.length && ate ? ate : null,
    // "Editar só este dia" não tem o interruptor: a ocorrência segue a série (RN241)
    ...(comRepeticao ? { featured: principal } : {}),
  }
  const problema = erroDosCampos(campos)
  const faltaDia = comRepeticao && repete === 'dias' && dias.length === 0
  const fim = fimDe(inicio, duracao)
  // o que impede salvar, em palavras; a data final errada já tem o próprio aviso em "Repete"
  const motivo = faltaDia ? 'Marque ao menos um dia da semana.'
    : problema === null ? null
    : problema ? 'Confira a data final em Repete.'
    : !titulo.trim() ? 'Dê um nome ao evento.'
    : !ehDiaValido(dia) ? 'Escolha o dia do evento.'
    : 'Confira o horário do evento.'

  function escolherRepeticao(tipo: TipoRepeticao) {
    setRepete(tipo)
    // em "Dias da semana", o dia da semana da data escolhida já vem marcado
    if (tipo === 'dias' && dias.length === 0 && ehDiaValido(dia)) setDias([diaDaSemana(dia)])
  }
  async function enviar(e: React.FormEvent) {
    e.preventDefault()
    if (salvando) return
    // o botão fica ativo: o toque explica o que falta e leva ao campo do título quando é ele
    if (motivo !== null) {
      setTentou(true)
      if (!titulo.trim()) campoTitulo.current?.focus()
      return
    }
    // o botão desabilita no primeiro toque: clique duplo não grava duas vezes (B18)
    setSalvando(true)
    setErro('')
    const falha = await aoSalvar(campos)
    if (falha !== null) {
      setErro(falha)
      setSalvando(false)
    }
  }

  return (
    <form className="agform" onSubmit={enviar} noValidate>
      <label className="agcampo">
        <span className="lb">Título</span>
        <input ref={campoTitulo} data-foco className="fld" type="text" value={titulo} maxLength={MAX_AGENDA.titulo} placeholder="Ex.: Treino"
          autoComplete="off" enterKeyHint="done" onChange={(e) => setTitulo(e.target.value)} />
      </label>

      {comRepeticao && (
        <div className="agcampo">
          <button type="button" role="switch" className="agprin" aria-checked={principal} onClick={() => setPrincipal(!principal)}>
            <Icone nome="star" className="estrela" /><span className="sp">Principal</span><i className="chave" aria-hidden="true" />
          </button>
          {modo === 'todos' && <p className="help">Vale para todos os dias da série.</p>}
        </div>
      )}

      <div className="agduo">
        <label className="agcampo">
          <span className="lb">{modo === 'todos' ? 'Começa em' : 'Dia'}</span>
          <input className="fld num" type="date" value={dia} required onChange={(e) => setDia(e.target.value)} />
        </label>
        <label className="agcampo">
          <span className="lb">Início</span>
          <input className="fld num" type="time" step={300} value={inicio} required onChange={(e) => { if (e.target.value) setInicio(e.target.value.slice(0, 5)) }} />
        </label>
      </div>

      <div className="agcampo" role="group" aria-labelledby="ag-lb-duracao">
        <span className="lb" id="ag-lb-duracao">Duração</span>
        <div className="agduo fim">
          <div className="chips">
            {ATALHOS.map((a) => (
              <button key={a.min} type="button" className="chip" aria-pressed={duracao === a.min} onClick={() => setDuracao(a.min)}>{a.rotulo}</button>
            ))}
          </div>
          <label className="agfim">
            <span className="lb">Fim</span>
            <input className="fld num" type="time" step={300} value={fim.hora} onChange={(e) => { if (e.target.value) setDuracao(duracaoEntre(inicio, e.target.value.slice(0, 5))) }} />
          </label>
        </div>
        {fim.diaSeguinte && <p className="help" role="status">Termina no dia seguinte.</p>}
        {duracao === 0 && <p className="help" role="status">Evento pontual, sem duração.</p>}
      </div>

      <div className="agcampo" role="radiogroup" aria-labelledby="ag-lb-area">
        <span className="lb" id="ag-lb-area">Área</span>
        <div className="chips">
          {[...(daAtual ? [daAtual] : []), ...chips].map((a) => (
            <button key={a.slug} type="button" role="radio" className="chip achip" aria-checked={area === a.slug} style={{ ['--c' as string]: a.cor }} onClick={() => setArea(a.slug)}>
              <i className="dot" aria-hidden="true" />{a.apagada ? `${a.nome} (apagada)` : a.nome}
            </button>
          ))}
          <button type="button" className="chip" onClick={() => setOutras(true)}><Icone nome="plus" />Outras áreas</button>
        </div>
        <SeletorArea ctx={ctx} aberto={outras} atual={area} aoEscolher={setArea} aoFechar={() => setOutras(false)} />
      </div>

      {comRepeticao && (
        <div className="agcampo" role="group" aria-labelledby="ag-lb-repete">
          <span className="lb" id="ag-lb-repete">Repete</span>
          <div className="chips" role="radiogroup" aria-labelledby="ag-lb-repete">
            {REPETICOES.map((r) => (
              <button key={r.tipo} type="button" role="radio" className="chip" aria-checked={repete === r.tipo} onClick={() => escolherRepeticao(r.tipo)}>{r.rotulo}</button>
            ))}
          </div>
          {repete === 'dias' && (
            <div className="agdias" role="group" aria-label="Dias da semana em que repete">
              {ORDEM_SEMANA.map((d) => (
                <button key={d} type="button" className="agletra" aria-pressed={dias.includes(d)} aria-label={NOME_DIA_SEMANA[d]}
                  onClick={() => setDias(dias.includes(d) ? dias.filter((x) => x !== d) : [...dias, d])}>{LETRA_DIA[d]}</button>
              ))}
            </div>
          )}
          {repete !== 'nao' && (
            <div className="agate">
              <label className="agcampo">
                <span className="lb">Até <small className="mut">{ate ? '' : '(sem data final)'}</small></span>
                <input className="fld num" type="date" value={ate} min={dia} onChange={(e) => setAte(e.target.value)} />
              </label>
              {ate && <button type="button" className="ghost" onClick={() => setAte('')}>Limpar</button>}
            </div>
          )}
          {problema && <p className="err" role="alert">{problema}</p>}
        </div>
      )}

      <div className="agcampo">
        {notaAberta ? (
          <label>
            <span className="lb">Nota</span>
            <textarea className="fld agnota" value={nota} maxLength={MAX_AGENDA.nota} rows={3} onChange={(e) => setNota(e.target.value)} />
          </label>
        ) : <button type="button" className="ghost agmais" onClick={() => setNotaAberta(true)}><Icone nome="plus" />Adicionar nota</button>}
      </div>

      <div className="agbarra">
        {erro && <p className="err" role="alert">{erro}</p>}
        {/* com o mesmo id nos dois estados, o "Salvar" sempre anuncia o motivo */}
        {motivo !== null && (tentou
          ? <p className="err agmotivo" id="ag-motivo" role="alert">{motivo}</p>
          : <p className="help agmotivo" id="ag-motivo">{motivo}</p>)}
        {/* ação principal primeiro e "Cancelar" por último, como nas outras folhas */}
        <button type="submit" className="cta" disabled={salvando} aria-describedby={motivo !== null ? 'ag-motivo' : undefined}>
          {salvando ? <><span className="gira" />Salvando...</> : 'Salvar'}
        </button>
        <button type="button" className="btn2" disabled={salvando} onClick={aoCancelar}>Cancelar</button>
      </div>
    </form>
  )
}

/** Folha "Detalhe" (seção 7.5): o que é a ocorrência e o que dá para fazer com ela. Série oferece "só este" e "todos" (RN193). */
export function DetalheEvento({ oc, evento, areas, aoEditar, aoApagar, aoMarcar }: {
  oc: Ocorrencia
  evento: AgendaEvent | undefined
  areas: ConfigAreas
  aoEditar: (modo: Exclude<ModoFolha, 'novo'>) => void
  aoApagar: () => void
  /** Grava a marca de principal na hora. Devolve a mensagem de erro, ou nulo quando gravou (RN242). */
  aoMarcar: (principal: boolean) => Promise<string | null>
}) {
  const repeticao = evento ? textoRepeticao(evento.weekdays, evento.until) : ''
  // a estrela muda no toque, antes de a gravação terminar; se falhar, volta ao que o registro diz
  const [otimista, setOtimista] = useState<boolean | null>(null)
  const [retorno, setRetorno] = useState<{ texto: string; erro: boolean } | null>(null)
  const principal = otimista ?? (evento ? evento.featured : oc.principal)
  async function alternar() {
    const novo = !principal
    setOtimista(novo)
    const falha = await aoMarcar(novo)
    if (falha !== null) setOtimista(null)
    setRetorno(falha !== null ? { texto: falha, erro: true } : { texto: novo ? 'Marcado como principal.' : 'Não é mais principal.', erro: false })
  }
  return (
    <>
      <p className="agquando num">{dataLonga(oc.day)} · {textoHorario(oc)}</p>
      <p className="aglinha" style={{ ['--c' as string]: corDaArea(oc.area_slug, areas) }}><i className="dot" aria-hidden="true" /><span className="sr">Área: </span>{nomeDaArea(oc.area_slug, areas)}</p>
      {repeticao && <p className="aglinha mut"><Icone nome="repeat" />{repeticao}</p>}
      {oc.alterada && <p className="aglinha mut">Este dia foi alterado.</p>}
      {oc.note && <p className="agtexto">{oc.note}</p>}
      <button type="button" className="agprin" aria-pressed={principal} onClick={() => void alternar()}>
        <Icone nome="star" className="estrela" /><span className="sp">{oc.repete ? 'Principal em todos os dias' : 'Principal'}</span>
      </button>
      {/* a mensagem fica dentro da folha: o aviso da tela ficaria atrás do diálogo */}
      <p className={retorno?.erro ? 'err' : 'help'} role={retorno?.erro ? 'alert' : 'status'}>{retorno?.texto}</p>
      <div className="acoes">
        {oc.repete ? (
          <>
            <button type="button" className="cta" onClick={() => aoEditar('so_este')}>Editar só este</button>
            <button type="button" className="btn2" onClick={() => aoEditar('todos')}>Editar todos</button>
          </>
        ) : <button type="button" className="cta" onClick={() => aoEditar('editar')}>Editar</button>}
        <button type="button" className="btn2 danger" onClick={aoApagar}>Apagar</button>
      </div>
    </>
  )
}
