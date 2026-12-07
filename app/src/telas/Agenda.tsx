import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import {
  apagarEvento, apagarOcorrencia, importarEventos, lerUltimaAreaAgenda, restaurarEvento, salvarEvento, salvarExcecao,
} from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { lerArquivosIcs, MENSAGEM_MUITOS_ARQUIVOS, type ArquivoIcs } from '../dados/ics-arquivos'
import {
  fimDe, inicioPadrao, marcar, MIN_DIA, nomeAcessivel, ocorrencias, segmentosDoDia, textoDaSemana, type CamposEvento, type Ocorrencia,
} from '../dominio/agenda'
import { dataLonga, diaDaSemana, localDe, segundaDaSemana, somarDias } from '../dominio/datas'
import { LIMITES_ICS } from '../dominio/ics'
import { agendaEstaVazia } from '../dominio/personalizacao'
import type { AgendaEvent, AreaBloco } from '../dominio/tipos'
import { agendaEstado } from './agenda-estado'
import { corDaArea, DetalheEvento, FolhaEvento, nomeDaArea, TITULO_DA_FOLHA, type ModoFolha } from './AgendaFolha'
import { mensagemDaImportacao, PreviaImportacao } from './AgendaImportar'
import { AgendaSemana } from './AgendaSemana'

const ERRO_SALVAR = 'Não consegui salvar o evento. Tente de novo.'
const ERRO_TETO = 'Esta série já tem alterações avulsas demais. Edite ou apague todos.'
const ERRO_APAGADO = 'Este evento foi apagado em outro aparelho.'
const ERRO_IMPORTAR = 'Não consegui importar. Nada foi alterado.'
const LETRA_DIA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']

type Folha =
  | { tipo: 'form'; modo: ModoFolha; id: string; inicial: CamposEvento; original: AgendaEvent | null; chave: string }
  | { tipo: 'detalhe'; oc: Ocorrencia }
  | { tipo: 'apagar'; oc: Ocorrencia }

// A visão depende da largura da janela (RN176): a partir de 1024 px, grade semanal; abaixo, visão de dia.
const LARGO = '(min-width:1024px)'
const assinarLargura = (aoMudar: () => void) => {
  const mq = window.matchMedia(LARGO)
  mq.addEventListener('change', aoMudar)
  return () => mq.removeEventListener('change', aoMudar)
}
const ehLargo = () => window.matchMedia(LARGO).matches

/** Aba Agenda: trabalha com o dia civil (RN177), mostra o dia ou a semana e abre as folhas de evento e de importação. */
export function Agenda({ ctx }: { ctx: Ctx }) {
  const { dados, db, agora } = ctx
  const local = localDe(agora)
  const hojeCivil = local.dia
  const areas = dados.config.areas
  const largo = useSyncExternalStore(assinarLargura, ehLargo)
  // ao entrar na aba vale o dia civil de agora; voltar a ela na mesma sessão mantém o último dia escolhido
  const [dia, setDiaLocal] = useState(() => agendaEstado.dia ?? hojeCivil)
  const irParaDia = (d: string) => {
    agendaEstado.dia = d
    setDiaLocal(d)
  }
  const [folha, setFolha] = useState<Folha | null>(null)
  const [ultimaArea, setUltimaArea] = useState<AreaBloco>('trabalho')
  const [lendo, setLendo] = useState(false)
  const [previa, setPrevia] = useState<ArquivoIcs[] | null>(null)
  const seletor = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let vivo = true
    lerUltimaAreaAgenda(db).then((a) => { if (vivo && a) setUltimaArea(a) }, () => { /* sem a preferência, vale o padrão */ })
    return () => { vivo = false }
  }, [db])

  const segunda = segundaDaSemana(dia)
  const semana = useMemo(() => Array.from({ length: 7 }, (_, i) => somarDias(segunda, i)), [segunda])
  // as ocorrências são calculadas só para a semana mostrada, e só de novo quando os eventos ou a semana mudam (RN235)
  const daSemana = useMemo(() => ocorrencias(dados.events, segunda, somarDias(segunda, 6)), [dados.events, segunda])
  const doDia = useMemo(() => ocorrencias(dados.events, dia, dia), [dados.events, dia])
  // o ponto da faixa marca o dia que tem ao menos uma ocorrência, inclusive a que veio da véspera
  const diasComEvento = useMemo(() => new Set(semana.filter((d) => segmentosDoDia(daSemana, d).length > 0)), [daSemana, semana])
  const vazia = dados.events.length === 0
  const eventoDe = (oc: Ocorrencia) => dados.events.find((e) => e.id === oc.evento_id)

  // ---------- abrir as folhas ----------
  function abrirNovo(noDia: string = dia, inicio?: string) {
    setFolha({
      tipo: 'form', modo: 'novo', id: crypto.randomUUID(), original: null, chave: noDia,
      inicial: { title: '', area_slug: ultimaArea, day: noDia, start: inicio ?? inicioPadrao(noDia, hojeCivil, local.minutos), duration_min: 60, note: null, weekdays: [], until: null },
    })
  }
  function abrirEdicao(oc: Ocorrencia, modo: Exclude<ModoFolha, 'novo'>) {
    const e = eventoDe(oc)
    if (!e) return setFolha(null)
    const inicial: CamposEvento = modo === 'so_este'
      ? { title: oc.title, area_slug: oc.area_slug, day: oc.day, start: oc.start, duration_min: oc.duration_min, note: oc.note, weekdays: [], until: null }
      : { title: e.title, area_slug: e.area_slug, day: e.day, start: e.start, duration_min: e.duration_min, note: e.note, weekdays: e.weekdays, until: e.until }
    setFolha({ tipo: 'form', modo, id: e.id, inicial, original: e, chave: oc.chave })
  }

  // ---------- gravar ----------
  async function salvar(f: Extract<Folha, { tipo: 'form' }>, campos: CamposEvento): Promise<string | null> {
    let apagadoFora = false
    try {
      if (f.modo === 'so_este') {
        const r = await salvarExcecao(db, f.id, f.chave, { day: campos.day, start: campos.start, duration_min: campos.duration_min, title: campos.title, area_slug: campos.area_slug, note: campos.note })
        if (r.estado === 'teto') return ERRO_TETO
        apagadoFora = r.estado === 'apagado'
      } else await salvarEvento(db, f.id, campos, f.original)
    } catch {
      return ERRO_SALVAR
    }
    setFolha(null)
    if (f.modo === 'novo') setUltimaArea(campos.area_slug)
    await ctx.recarregar()
    if (apagadoFora) ctx.avisar(ERRO_APAGADO, 'erro')
    else ctx.avisar('Evento salvo.')
    return null
  }

  /** Apaga sem perguntar e oferece "Desfazer" por 8 segundos, que regrava o registro como estava (RN186, RN196). */
  async function apagar(oc: Ocorrencia, alcance: 'unico' | 'so_este' | 'todos') {
    setFolha(null)
    try {
      let antes: AgendaEvent | null
      if (alcance === 'so_este') {
        const r = await apagarOcorrencia(db, oc.evento_id, oc.chave)
        if (r.estado !== 'ok') {
          await ctx.recarregar()
          return ctx.avisar(r.estado === 'teto' ? ERRO_TETO : ERRO_APAGADO, 'erro')
        }
        antes = r.antes
      } else antes = await apagarEvento(db, oc.evento_id)
      await ctx.recarregar()
      const texto = alcance === 'unico' ? 'Evento apagado.' : alcance === 'so_este' ? 'Este dia foi apagado.' : 'Todos os dias foram apagados.'
      if (!antes) return ctx.avisar(texto)
      const registro = antes
      ctx.avisarComAcao(texto, 'Desfazer', () => {
        restaurarEvento(db, registro).then(() => ctx.recarregar()).then(() => ctx.avisar('Evento de volta.'), () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro'))
      })
    } catch {
      ctx.avisar('Não consegui apagar o evento. Tente de novo.', 'erro')
    }
  }

  // ---------- importar .ics ----------
  async function escolherArquivos(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivos = [...(e.target.files ?? [])]
    e.target.value = ''
    if (!arquivos.length || lendo) return
    if (arquivos.length > LIMITES_ICS.arquivos) return ctx.avisar(MENSAGEM_MUITOS_ARQUIVOS, 'erro')
    setLendo(true)
    try {
      setPrevia(await lerArquivosIcs(arquivos, areas))
    } catch {
      ctx.avisar(ERRO_IMPORTAR, 'erro')
    } finally {
      setLendo(false)
    }
  }
  async function confirmarImportacao(registros: Omit<AgendaEvent, 'updated_at'>[], novos: number, atualizados: number): Promise<boolean> {
    try {
      await importarEventos(db, registros)
    } catch {
      return false
    }
    setPrevia(null)
    await ctx.recarregar()
    ctx.avisar(mensagemDaImportacao(novos, atualizados))
    return true
  }
  const pedirArquivos = () => seletor.current?.click()

  // ---------- teclado na grade (RN205): não dispara com o foco num campo nem com uma folha aberta ----------
  const atalhos = useRef<{ semana: (n: number) => void; hoje: () => void; novo: () => void }>({ semana: () => {}, hoje: () => {}, novo: () => {} })
  useEffect(() => {
    atalhos.current = { semana: (n) => irParaDia(somarDias(dia, n * 7)), hoje: () => irParaDia(hojeCivil), novo: () => abrirNovo() }
  })
  useEffect(() => {
    if (!largo) return
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if ((e.target as HTMLElement).closest?.('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return
      const tecla = e.key.toLowerCase()
      if (tecla === 'arrowleft') atalhos.current.semana(-1)
      else if (tecla === 'arrowright') atalhos.current.semana(1)
      else if (tecla === 't') atalhos.current.hoje()
      else if (tecla === 'n') atalhos.current.novo()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', aoTeclar)
    return () => window.removeEventListener('keydown', aoTeclar)
  }, [largo])

  // no celular, "Hoje" só aparece fora de hoje (RN199); na grade fica sempre no cabeçalho (RN202)
  const botaoHoje = largo || dia !== hojeCivil
  const botoesTopo = (
    <>
      {largo && (
        <>
          <button type="button" className="agseta" aria-label="Semana anterior" onClick={() => irParaDia(somarDias(dia, -7))}><Icone nome="back" /></button>
          <button type="button" className="agseta prox" aria-label="Próxima semana" onClick={() => irParaDia(somarDias(dia, 7))}><Icone nome="back" /></button>
        </>
      )}
      {botaoHoje && <button type="button" className="ghost" onClick={() => irParaDia(hojeCivil)}>Hoje</button>}
      <button type="button" className="ghost" disabled={lendo} onClick={pedirArquivos}>{lendo ? 'Lendo...' : 'Importar'}</button>
      <button type="button" className="cta so-pc" onClick={() => abrirNovo()}><Icone nome="plus" />Novo evento</button>
    </>
  )

  const marcadas = marcar(doDia, dia, dia === hojeCivil ? local.minutos : null)

  return (
    <div className={largo ? 'agpc' : 'agcel'}>
      <header className="top agtop">
        <div className="sp">
          <h1>Agenda</h1>
          <p className="sub">{largo ? textoDaSemana(segunda) : dataLonga(dia)}</p>
        </div>
        {botoesTopo}
      </header>
      <input ref={seletor} type="file" accept=".ics,text/calendar" multiple hidden onChange={escolherArquivos} aria-label="Arquivos de calendário (.ics)" />

      {vazia ? (
        <div className="empty agvazia">
          <Icone nome="calendar" />
          <b>Sua agenda está vazia</b>Crie um evento ou traga seus arquivos de calendário.
          <div className="agvaziabot">
            <button type="button" className="cta" onClick={() => abrirNovo()}><Icone nome="plus" />Criar evento</button>
            <button type="button" className="btn2" disabled={lendo} onClick={pedirArquivos}><Icone nome="upload" />{lendo ? 'Lendo...' : 'Importar arquivo .ics'}</button>
          </div>
          {!agendaEstaVazia(dados.config.agenda) && <p className="help">A agenda do arquivo de configuração continua em Hoje até você criar ou importar o primeiro evento.</p>}
        </div>
      ) : largo ? (
        <AgendaSemana segunda={segunda} lista={daSemana} hojeCivil={hojeCivil} minutosAgora={local.minutos} areas={areas}
          aoCriar={abrirNovo} aoAbrir={(oc) => setFolha({ tipo: 'detalhe', oc })} />
      ) : (
        <>
          <div className="agsem" role="group" aria-label="Semana">
            <button type="button" className="agseta" aria-label="Semana anterior" onClick={() => irParaDia(somarDias(dia, -7))}><Icone nome="back" /></button>
            {semana.map((d) => (
              <button key={d} type="button" className="agdia" aria-pressed={d === dia} aria-current={d === hojeCivil ? 'date' : undefined}
                aria-label={`${dataLonga(d)}${d === hojeCivil ? ', hoje' : ''}${diasComEvento.has(d) ? ', com eventos' : ''}`} onClick={() => irParaDia(d)}>
                <small aria-hidden="true">{LETRA_DIA[diaDaSemana(d)]}</small><b className="num" aria-hidden="true">{+d.slice(8, 10)}</b>
                <i className={diasComEvento.has(d) ? 'on' : ''} aria-hidden="true" />
              </button>
            ))}
            <button type="button" className="agseta prox" aria-label="Próxima semana" onClick={() => irParaDia(somarDias(dia, 7))}><Icone nome="back" /></button>
          </div>
          {marcadas.length ? (
            <div className="aglista">
              {marcadas.map((o) => {
                const fim = fimDe(o.start, o.duration_min)
                const nome = nomeAcessivel(o, nomeDaArea(o.area_slug, areas))
                return (
                  <button key={`${o.evento_id}|${o.chave}`} type="button" className={`ag agb ${o.passou ? 'past' : o.agora ? 'now' : ''}`}
                    style={{ ['--c' as string]: corDaArea(o.area_slug) }} aria-label={`${nome}${o.agora ? ', agora' : o.passou ? ', passou' : ''}`}
                    onClick={() => setFolha({ tipo: 'detalhe', oc: o })}>
                    <b className={o.ini < 0 ? 'ontem' : ''}>{o.ini < 0 ? 'desde ontem' : o.start}</b>
                    <span className="sp">{o.title}{o.duration_min > 0 && <small className="num">até {fim.hora}{o.fim > MIN_DIA ? ' de amanhã' : ''}</small>}</span>
                    {o.repete && <Icone nome="repeat" className="rep" />}
                    {o.passou ? <span className="st"><Icone nome="check" />Passou</span> : o.agora ? <span className="st">Agora</span> : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="empty">
              <Icone nome="calendar" />
              <b>Nada marcado neste dia.</b>
              <button type="button" className="ghost" onClick={() => abrirNovo()}>Criar evento</button>
            </div>
          )}
        </>
      )}
      {!largo && <button type="button" className="agfab" aria-label="Novo evento" onClick={() => abrirNovo()}><Icone nome="plus" /></button>}

      <Dialogo aberto={folha !== null} aoFechar={() => setFolha(null)}
        titulo={!folha ? '' : folha.tipo === 'form' ? TITULO_DA_FOLHA[folha.modo] : folha.tipo === 'detalhe' ? folha.oc.title : 'Apagar o quê?'}>
        {folha?.tipo === 'form' && (
          <FolhaEvento key={`${folha.modo}|${folha.id}|${folha.chave}`} modo={folha.modo} inicial={folha.inicial} areas={areas}
            aoSalvar={(campos) => salvar(folha, campos)} aoCancelar={() => setFolha(null)} />
        )}
        {folha?.tipo === 'detalhe' && (
          <DetalheEvento oc={folha.oc} evento={eventoDe(folha.oc)} areas={areas} aoEditar={(modo) => abrirEdicao(folha.oc, modo)}
            aoApagar={() => (folha.oc.repete ? setFolha({ tipo: 'apagar', oc: folha.oc }) : void apagar(folha.oc, 'unico'))} />
        )}
        {folha?.tipo === 'apagar' && (
          <div className="acoes">
            <button type="button" className="btn2 danger" onClick={() => void apagar(folha.oc, 'so_este')}>Apagar só este dia</button>
            <button type="button" className="btn2 danger" onClick={() => void apagar(folha.oc, 'todos')}>Apagar todos os dias</button>
            <button type="button" className="btn2" onClick={() => setFolha(null)}>Cancelar</button>
          </div>
        )}
      </Dialogo>

      <Dialogo aberto={previa !== null} aoFechar={() => setPrevia(null)} titulo="Importar agenda">
        {previa && <PreviaImportacao arquivos={previa} existentes={dados.events} areas={areas} aoConfirmar={confirmarImportacao} aoFechar={() => setPrevia(null)} />}
      </Dialogo>
    </div>
  )
}
