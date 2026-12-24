import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BotaoFalar } from './componentes/BotaoFalar'
import { Ceu } from './componentes/Ceu'
import { Conversar } from './componentes/Conversar'
import { cronometro } from './componentes/cronometro-estado'
import { MicHoje } from './componentes/Falar'
import { Icone, type NomeIcone } from './componentes/Icone'
import { abrirBanco, carregarTudo, gerarFixos, type Banco, type Dados } from './dados/banco'
import { definirMeta } from './dados/banco-sync'
import type { Ctx, Tela } from './dados/contexto'
import { sincronizar, type Deps, type Progresso, type ResultadoSync } from './dados/sync'
import { META_SYNC } from './dados/sync-estado'
import { configDoBuild, criarCliente } from './dados/sync-http'
import type { Assunto } from './dominio/conversar'
import { diaLogico, horaLocal } from './dominio/datas'
import { checkinPendente, microfoneFlutuante, rolarMicrofone, type RolagemMicrofone } from './dominio/sugestoes'
import { Agenda } from './telas/Agenda'
import { Ajustes } from './telas/Ajustes'
import { Bolso } from './telas/Bolso'
import { Dieta } from './telas/Dieta'
import { CheckinManha } from './telas/CheckinManha'
import { CheckinNoite } from './telas/CheckinNoite'
import { Fotos } from './telas/Fotos'
import { Hoje } from './telas/Hoje'
import { Semana } from './telas/Semana'
import { avisoDeConflito, avisoDeRestauracao, MENSAGEM_CONTA_APAGADA } from './telas/sync-textos'

const ABAS: { tela: Tela; nome: string; icone: NomeIcone }[] = [
  { tela: 'hoje', nome: 'Hoje', icone: 'home' },
  { tela: 'semana', nome: 'Semana', icone: 'week' },
  { tela: 'agenda', nome: 'Agenda', icone: 'calendar' },
  { tela: 'gastos', nome: 'Bolso', icone: 'wallet' },
  { tela: 'ajustes', nome: 'Ajustes', icone: 'gear' },
]

/** Assunto em que o Perguntar abre a partir de cada aba (RN267). Nos check-ins o botão não existe. */
const ASSUNTO_DA_TELA: Partial<Record<Tela, Assunto>> = { hoje: 'hoje', semana: 'semana', agenda: 'agenda', gastos: 'bolso', ajustes: 'hoje' }

const ERRO_FIXOS = 'Não consegui lançar os fixos do mês. Tento de novo na próxima abertura.'

// Sincronização: só existe quando o build traz o endereço do servidor e a chave pública. Sem isso o app é o de sempre.
const SERVIDOR = configDoBuild()
const CLIENTE = SERVIDOR ? criarCliente(SERVIDOR) : null
/** Espera depois da última gravação local antes de enviar. */
const ESPERA_APOS_GRAVAR_MS = 2000
/** Com o app aberto e visível, busca mudanças neste intervalo (alvo da RN136: até 30 s entre aparelhos). */
const INTERVALO_MS = 20_000
/** Novas tentativas depois de falha, com espera crescente (RN169). */
const ESPERAS_APOS_FALHA_MS = [5_000, 30_000, 120_000, 600_000]

interface Aviso { texto: string; tipo: 'ok' | 'erro'; acao?: { rotulo: string; aoTocar: () => void } }

export default function App() {
  const [db, setDb] = useState<Banco | null>(null)
  const [dados, setDados] = useState<Dados | null>(null)
  const [erroBanco, setErroBanco] = useState(false)
  const [tela, setTela] = useState<Tela>('hoje')
  const [agora, setAgora] = useState(() => new Date())
  const [persistente, setPersistente] = useState<boolean | null>(null)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  // folha "Perguntar": o assunto em que abriu, ou nulo com ela fechada. A conversa vive só dentro da folha (RN285).
  const [perguntando, setPerguntando] = useState<Assunto | null>(null)
  // frase do botão de falar: vai direto como pergunta ao abrir a folha, e some ao fechar
  const [falada, setFalada] = useState<string | null>(null)
  const fecharPerguntar = useCallback(() => { setPerguntando(null); setFalada(null) }, [])
  const timer = useRef<number>(0)
  const telaRef = useRef<HTMLDivElement>(null)
  // microfone flutuante: sai ao rolar para baixo e volta ao rolar para cima (E.1)
  const rolagem = useRef<RolagemMicrofone>({ recolhido: false, ancora: 0 })
  const [micRecolhido, setMicRecolhido] = useState(false)
  const aoRolar = useCallback((e: React.UIEvent<HTMLElement>) => {
    rolagem.current = rolarMicrofone(rolagem.current, e.currentTarget.scrollTop)
    setMicRecolhido(rolagem.current.recolhido)
  }, [])
  const diaDosFixos = useRef('') // último dia lógico em que os fixos do mês foram conferidos
  const hoje = diaLogico(agora)
  const mostrar = useCallback((a: Aviso) => {
    setAviso(a)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAviso(null), a.acao ? 8000 : 4200)
  }, [])
  const avisar = useCallback((texto: string, tipo: 'ok' | 'erro' = 'ok') => mostrar({ texto, tipo }), [mostrar])
  const avisarComAcao = useCallback((texto: string, rotulo: string, aoTocar: () => void) =>
    mostrar({ texto, tipo: 'ok', acao: { rotulo, aoTocar: () => { setAviso(null); aoTocar() } } }), [mostrar])
  const dispensarAcao = useCallback(() => setAviso((a) => (a?.acao ? null : a)), [])
  // o aviso com botão não some enquanto o foco está nele (teclado ou leitor de tela, RN308); ao sair, o tempo recomeça
  const segurarAviso = useCallback(() => clearTimeout(timer.current), [])
  const soltarAviso = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAviso(null), 4200)
  }, [])

  useEffect(() => {
    abrirBanco().then(async (b) => {
      // fixos do mês antes da primeira leitura, para a tela já abrir com eles (RN42); falha não impede abrir
      const dia = diaLogico(new Date())
      diaDosFixos.current = dia
      const falhou = await gerarFixos(b, dia).then(() => false, () => true)
      setDb(b)
      setDados(await carregarTudo(b))
      if (falhou) avisar(ERRO_FIXOS, 'erro')
    }).catch(() => setErroBanco(true))
    // pede proteção contra limpeza do armazenamento (navigator.storage.persist)
    const s = navigator.storage
    const pedido = s?.persist ? s.persist() : Promise.resolve(false)
    pedido.then(setPersistente, () => setPersistente(false))
    const t = setInterval(() => setAgora(new Date()), 30_000)
    return () => clearInterval(t)
  }, [avisar])

  // ---------- sincronização em segundo plano (RN134 a RN136) ----------
  const [online, setOnline] = useState(() => navigator.onLine)
  const [ocupado, setOcupado] = useState(false)
  const [progresso, setProgresso] = useState<Progresso | null>(null)
  const [abrirVersoes, setAbrirVersoes] = useState(false)
  const [chaveAjustes, setChaveAjustes] = useState(0)
  const fecharVersoes = useCallback(() => setAbrirVersoes(false), [])
  const [versaoForm, setVersaoForm] = useState(0) // muda quando um check-in aberto e intocado deve mostrar o que chegou
  const [formMudouFora, setFormMudouFora] = useState(false)
  const formMexido = useRef(false)
  const telaAtual = useRef<Tela>('hoje')
  const temConta = useRef(false)
  const falhas = useRef(0)
  const proxima = useRef(0)
  const rodar = useRef<() => Promise<ResultadoSync | null>>(async () => null)
  useEffect(() => {
    telaAtual.current = tela
    temConta.current = Boolean(dados?.sync.conta)
  })

  const deps = useMemo<Deps | null>(() => (CLIENTE
    ? { cliente: CLIENTE, hoje: () => diaLogico(new Date()), online: () => navigator.onLine, aoProgresso: setProgresso }
    : null), [])

  // marca "pronto para ditar": vive só na memória, do toque no microfone do Hoje até o Falar dar foco ao campo (RN259)
  const ditar = useRef(false)
  const consumirDitar = useCallback(() => {
    const v = ditar.current
    ditar.current = false
    return v
  }, [])
  const irPara = useCallback((t: Tela, comDitar = false) => {
    if (t === 'manha' || t === 'noite') cronometro.inicio = Date.now()
    ditar.current = comDitar && (t === 'manha' || t === 'noite')
    formMexido.current = false
    setFormMudouFora(false)
    setTela(t)
    rolagem.current = { recolhido: false, ancora: 0 }
    setMicRecolhido(false)
    telaRef.current?.scrollTo(0, 0)
  }, [])

  // conflito resolvido: um aviso só, discreto, com o app visível; escondido, fica para o próximo ciclo depois de voltar (RN146)
  // a conta restaurada de um backup em outro aparelho tem aviso próprio, que cobre as versões guardadas na mesma rodada (RN166)
  const avisarConflitos = useCallback((d: Dados, b: Banco, restauracao: ResultadoSync['restauracao'] = null) => {
    if ((d.sync.novosConflitos === 0 && !restauracao) || document.visibilityState !== 'visible') return
    mostrar({
      texto: restauracao ? avisoDeRestauracao(restauracao.em, restauracao.perdidas) : avisoDeConflito(d.sync.substituidas, d.sync.novosConflitos), tipo: 'ok',
      acao: { rotulo: 'Ver', aoTocar: () => { setAviso(null); setAbrirVersoes(true); setChaveAjustes((n) => n + 1); irPara('ajustes') } },
    })
    void definirMeta(b, META_SYNC.novos, null)
  }, [mostrar, irPara])

  const agendar = useCallback((ms: number) => {
    if (!deps) return
    clearTimeout(proxima.current)
    proxima.current = window.setTimeout(() => void rodar.current(), ms)
  }, [deps])

  const sincronizarAgora = useCallback(async (): Promise<ResultadoSync | null> => {
    if (!db || !deps) return null
    // "enviando" só aparece se durar mais de 1 segundo, para o ícone não piscar a cada toque (RN156)
    const demora = window.setTimeout(() => setOcupado(true), 1000)
    let r: ResultadoSync | null = null
    try {
      r = await sincronizar(db, deps)
    } catch { /* falha inesperada: os registros já estão salvos no aparelho, e o próximo gatilho tenta de novo */ }
    clearTimeout(demora)
    setOcupado(false)
    if (!r || r.estado === 'sem_conta') return r
    const d = await carregarTudo(db)
    setDados(d)
    avisarConflitos(d, db, r.restauracao)
    if (r.estado === 'conta_apagada') avisar(MENSAGEM_CONTA_APAGADA)
    // check-in aberto: se já foi mexido, fica como está e ganha a linha de aviso; se não, mostra o que chegou (RN137)
    const emCheckin = telaAtual.current === 'manha' || telaAtual.current === 'noite'
    if (emCheckin && r.mudouLocal && r.dias.includes(diaLogico(new Date()))) {
      if (formMexido.current) setFormMudouFora(true)
      else setVersaoForm((v) => v + 1)
    }
    if (r.estado === 'erro' || r.estado === 'offline') {
      agendar(ESPERAS_APOS_FALHA_MS[Math.min(falhas.current, ESPERAS_APOS_FALHA_MS.length - 1)])
      falhas.current++
    } else falhas.current = 0
    return r
  }, [db, deps, avisar, agendar, avisarConflitos])
  useEffect(() => {
    rodar.current = sincronizarAgora
  }, [sincronizarAgora])

  // gatilhos: abrir o app, voltar ao primeiro plano, a rede voltar e, com o app visível, de tempos em tempos
  useEffect(() => {
    if (!db || !deps) return
    void rodar.current()
    const aoVoltar = () => { if (document.visibilityState === 'visible') void rodar.current() }
    const aoConectar = () => { setOnline(true); void rodar.current() }
    const aoCair = () => setOnline(false)
    document.addEventListener('visibilitychange', aoVoltar)
    window.addEventListener('online', aoConectar)
    window.addEventListener('offline', aoCair)
    const t = window.setInterval(() => { if (temConta.current && document.visibilityState === 'visible') void rodar.current() }, INTERVALO_MS)
    return () => {
      document.removeEventListener('visibilitychange', aoVoltar)
      window.removeEventListener('online', aoConectar)
      window.removeEventListener('offline', aoCair)
      clearInterval(t)
      clearTimeout(proxima.current)
    }
  }, [db, deps])

  const recarregar = useCallback(async () => {
    const d = await carregarTudo(db!)
    setDados(d)
    if (navigator.storage?.persisted) navigator.storage.persisted().then(setPersistente)
    // toda gravação das telas passa por aqui: o envio vem depois, sem a tela esperar
    if (d.sync.conta) agendar(ESPERA_APOS_GRAVAR_MS)
    return d
  }, [db, agendar])
  // a cada troca de dia lógico (app aberto na virada das 4h), confere de novo os fixos
  useEffect(() => {
    if (!db || !diaDosFixos.current || diaDosFixos.current === hoje) return
    diaDosFixos.current = hoje
    gerarFixos(db, hoje).then((n) => (n > 0 ? recarregar() : undefined)).catch(() => avisar(ERRO_FIXOS, 'erro'))
  }, [db, hoje, recarregar, avisar])

  if (erroBanco) {
    return <div className="phone"><div className="screen"><div className="empty"><b>Não consegui abrir o armazenamento</b>Este navegador bloqueou o IndexedDB. Saia da aba privativa ou libere o armazenamento do site e recarregue.</div></div></div>
  }
  if (!db || !dados) {
    return (
      <div className="phone"><div className="screen" aria-busy="true">
        <p className="sr" role="status">Carregando seus dados...</p>
        <div className="esq" style={{ height: 112 }} /><div className="esq" style={{ height: 180 }} /><div className="esq" style={{ height: 60 }} />
      </div></div>
    )
  }

  const ctx: Ctx = {
    db, dados, hoje, agora, persistente, recarregar, avisar, avisarComAcao, dispensarAcao, irPara, consumirDitar,
    sync: { deps, online, ocupado, progresso, sincronizar: sincronizarAgora, abrirVersoes, fecharVersoes },
  }
  const checkin = tela === 'manha' || tela === 'noite'
  // as fotos, como os check-ins, abrem sem menu e sem Perguntar
  const semMenu = checkin || tela === 'fotos'
  const abrirPerguntar = () => setPerguntando(ASSUNTO_DA_TELA[tela] ?? 'hoje')
  // M1: a ação mais frequente fica fixa acima da navegação, sem rolar
  const pendente = tela === 'hoje'
    ? checkinPendente(dados.checkins.some((c) => c.id === `${hoje}:morning`), dados.checkins.some((c) => c.id === `${hoje}:night`), horaLocal(agora))
    : null
  // um microfone só por tela (H4.1): no Hoje com check-in pendente ele abre o check-in; no resto, pergunta à IA
  const mic = microfoneFlutuante(tela, pendente, dados.falar.estado, online)
  const assuntoFalar = mic ? ASSUNTO_DA_TELA[tela]! : null
  const irParaMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    document.querySelector<HTMLElement>('#menu button[aria-current=page]')?.focus()
  }
  // selo de XP separado do texto; leitores de tela ouvem a frase inteira
  const selos = aviso?.texto.match(/\+\d+ XP/g) ?? []
  const textoSemXp = aviso ? aviso.texto.replace(/\.?\s*\+\d+ XP/g, '') : ''
  const corpo = {
    hoje: <Hoje ctx={ctx} />, semana: <Semana ctx={ctx} />, agenda: <Agenda ctx={ctx} />, gastos: <Bolso ctx={ctx} />, ajustes: <Ajustes key={chaveAjustes} ctx={ctx} />,
    manha: <CheckinManha key={versaoForm} ctx={ctx} />, noite: <CheckinNoite key={versaoForm} ctx={ctx} />, fotos: <Fotos ctx={ctx} />, dieta: <Dieta ctx={ctx} />,
  }[tela]
  // um campo mexido no check-in: a partir daí, o que chegar de outro aparelho não troca o que está na tela (RN137)
  const mexeu = (e: React.SyntheticEvent) => {
    if (checkin && !(e.target as HTMLElement).closest?.('.back')) formMexido.current = true
  }

  return (
    <div className={`phone${micRecolhido ? ' micrecolhido' : ''}`}>
      {/* teclado: o primeiro Tab leva direto ao menu, que no computador vem depois do conteúdo (A.5) */}
      {!semMenu && <a className="pularmenu" href="#menu" onClick={irParaMenu}>Ir para o menu</a>}
      {/* céu de ambiente atrás de tudo; mais presente no Hoje */}
      <Ceu forte={tela === 'hoje'} />
      <div className={`toast ${aviso ? 'on' : ''} ${aviso?.tipo === 'erro' ? 'erro' : ''}`} role="status" aria-live="polite" onFocus={segurarAviso} onBlur={soltarAviso}>
        {aviso && (
          <>
            <span className="ti"><Icone nome={aviso.tipo === 'erro' ? 'alert' : 'check'} /></span>
            <span className="sr">{aviso.texto}</span>
            <span className="sp" aria-hidden="true">{textoSemXp}</span>
            {selos.map((x, i) => <span key={i} className="xpb" aria-hidden="true">{x}</span>)}
            {aviso.acao && <button type="button" className="ghost" onClick={aviso.acao.aoTocar}>{aviso.acao.rotulo}</button>}
          </>
        )}
      </div>
      <main className={`screen ${checkin ? 'ck' : pendente ? 'combarra' : ''}${assuntoFalar ? ` comfala${tela === 'agenda' ? ' comfab' : ''}` : ''}`} ref={telaRef} key={tela} onChangeCapture={mexeu} onClickCapture={mexeu} onScroll={assuntoFalar ? aoRolar : undefined}>
        {checkin && formMudouFora && <p className="mudou" role="status">Este registro mudou em outro aparelho. Ao salvar, vale o que está aqui.</p>}
        {/* celular: o botão fica no fim do cabeçalho de cada aba e rola junto com ele (RN266); no computador ele é um item do menu */}
        {!semMenu && tela !== 'dieta' && (
          <div className="pergtopo"><button type="button" className="pergbtn comrot" onClick={abrirPerguntar}><Icone nome="chat" /><span className="pergrot">Perguntar</span></button></div>
        )}
        {corpo}
      </main>
      {pendente && (
        <div className="acaobar">
          <button type="button" className="cta" onClick={() => irPara(pendente)}>
            <Icone nome={pendente === 'manha' ? 'sun' : 'moon'} />{pendente === 'manha' ? 'Fazer check-in da manhã' : 'Fazer check-in da noite'}
          </button>
        </div>
      )}
      {!semMenu && (
        <nav className="nav" id="menu" aria-label="Navegação principal">
          <div className="marca" aria-hidden="true"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="32" height="32" />Missão Diária</div>
          {ABAS.map((a) => (
            <button key={a.tela} type="button" aria-current={tela === a.tela || (tela === 'dieta' && a.tela === 'hoje') ? 'page' : undefined} onClick={() => irPara(a.tela)}>
              <span className="ni"><Icone nome={a.icone} /></span>{a.nome}
            </button>
          ))}
          <button type="button" className="navperg" onClick={abrirPerguntar}><span className="ni"><Icone nome="chat" /></span>Perguntar</button>
        </nav>
      )}
      {mic?.modo === 'checkin' && <MicHoje ctx={ctx} mic={mic} posicao={pendente ? 'sobrebarra' : ''} />}
      {mic?.modo === 'perguntar' && assuntoFalar && (
        <BotaoFalar key={`falar-${tela}`} ctx={ctx} assunto={assuntoFalar} posicao={tela === 'agenda' ? 'sobrefab' : pendente ? 'sobrebarra' : ''}
          aoFalado={(texto) => { setFalada(texto); setPerguntando(assuntoFalar) }} aoAbrirPerguntar={() => setPerguntando(assuntoFalar)} />
      )}
      {!semMenu && <Conversar ctx={ctx} assunto={perguntando} falada={falada} aoFechar={fecharPerguntar} />}
    </div>
  )
}
