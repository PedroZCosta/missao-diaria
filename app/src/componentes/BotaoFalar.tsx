import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as EventoMouse, type PointerEvent as EventoPonteiro } from 'react'
import { aceitarPerguntar, aceitarPerguntarBolso, aceitarVoz } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import {
  bloqueioFalar, CANCELADO_MS, dicaFalar, MENSAGEM_FALAR, OCIOSO, passoFalar, soltouDentro, type EstadoFalar, type EventoFalar,
} from '../dominio/apertar-falar'
import { NOME_ASSUNTO, type Assunto } from '../dominio/conversar'
import { LIMITES_AUDIO, MENSAGEM_AUDIO } from '../dominio/transcrever'
import { AvisoPerguntar, AvisoPerguntarBolso } from './Conversar'
import { Dialogo } from './Dialogo'
import { assinarRede } from './Falar'
import { AvisoVoz, useGravador } from './Gravador'
import { Icone } from './Icone'

const tempo = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const vibrar = (ms: number) => {
  try {
    navigator.vibrate?.(ms)
  } catch { /* navegador sem vibração */ }
}

/**
 * Botão "apertar para falar", no canto inferior direito de Hoje, Semana, Agenda e Bolso: segura, fala e solta (ou toca, fala e toca de
 * novo). A fala é transcrita pelo mesmo gravador do Perguntar e vai direto como pergunta no assunto da aba, na folha do Perguntar, que
 * mostra a frase entendida, a resposta e os cartões. Nada é gravado sem o toque em "Confirmar". Montado de novo a cada aba: trocar de aba
 * no meio cancela e descarta, como fechar a tela no gravador.
 */
export function BotaoFalar({ ctx, assunto, posicao, aoFalado, aoAbrirPerguntar }: {
  ctx: Ctx; assunto: Assunto; posicao: '' | 'sobrefab' | 'sobrebarra'; aoFalado: (texto: string) => void; aoAbrirPerguntar: () => void
}) {
  const online = useSyncExternalStore(assinarRede, () => navigator.onLine)
  const [estado, setEstado] = useState<EstadoFalar>(OCIOSO)
  const atual = useRef<EstadoFalar>(OCIOSO)
  const [fora, setFora] = useState(false)
  const [aviso, setAviso] = useState(false)
  const [mensagem, setMensagem] = useState<string | null>(null)
  // toque que começou bloqueado (sem internet, sem chave, sem aceite): a ação vem quando o dedo sobe em cima do botão
  const bloqueado = useRef(false)
  const g = useGravador({ ctx, online, cursor: () => null, aoTexto: (texto) => aoFalado(texto) })

  function despachar(ev: EventoFalar) {
    const { estado: novo, efeito } = passoFalar(atual.current, ev)
    atual.current = novo
    setEstado(novo)
    if (efeito === 'pedir') {
      setMensagem(null)
      g.limparAvisos()
      void g.comecar().then((ok) => {
        if (ok) vibrar(15)
        despachar({ tipo: ok ? 'liberado' : 'falhou' })
      })
    } else if (efeito === 'enviar') {
      vibrar(10)
      g.parar()
    } else if (efeito === 'descartar') g.cancelar()
  }

  // o gravador manda no fim: parou sozinho em 60 s (foi transcrever) ou voltou a parado (transcrição pronta, erro, app escondido)
  useEffect(() => {
    if (g.fase === 'transcrevendo') despachar({ tipo: 'parou' })
    if (g.fase === 'parado') despachar({ tipo: 'pronto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reage só à fase do gravador
  }, [g.fase])
  // o "Cancelado" some sozinho
  useEffect(() => {
    if (estado.fase !== 'cancelado') return
    const t = window.setTimeout(() => despachar({ tipo: 'limpar' }), CANCELADO_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- despachar usa refs
  }, [estado.fase])
  // erro do microfone ou da transcrição: mensagem curta perto do botão, que some depois de um tempo
  const erro = g.erro === MENSAGEM_AUDIO.semFala ? MENSAGEM_FALAR.semFala : g.erro
  const texto = mensagem ?? erro
  useEffect(() => {
    if (!texto) return
    const t = window.setTimeout(() => { setMensagem(null); g.limparAvisos() }, 6000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- limparAvisos só mexe no estado do gravador
  }, [texto])

  if (!g.suportado) return null

  const bloqueio = () => bloqueioFalar({
    online, estadoChave: ctx.dados.falar.estado, vozAceita: ctx.dados.falar.vozAceita, perguntarAceito: ctx.dados.falar.perguntarAceito,
    perguntarBolsoAceito: ctx.dados.falar.perguntarBolsoAceito, bolso: assunto === 'bolso',
  })
  /** Toque com bloqueio: sem internet avisa; sem chave abre a folha com a orientação para Ajustes; sem aceite mostra os avisos. */
  function tratarBloqueio(b: NonNullable<ReturnType<typeof bloqueio>>) {
    g.limparAvisos()
    if (b === 'sem_rede') setMensagem(MENSAGEM_FALAR.semRede)
    else if (b === 'sem_chave') aoAbrirPerguntar()
    else setAviso(true)
  }

  const dentro = (e: EventoPonteiro<HTMLButtonElement>) => soltouDentro(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())

  function aoApertar(e: EventoPonteiro<HTMLButtonElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    // o botão continua recebendo o dedo mesmo fora dele, para saber onde ele subiu
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setFora(false)
    const livre = atual.current.fase === 'ocioso' || atual.current.fase === 'cancelado'
    bloqueado.current = livre && bloqueio() !== null
    if (!bloqueado.current) despachar({ tipo: 'apertar', em: performance.now() })
  }
  function aoSoltar(e: EventoPonteiro<HTMLButtonElement>) {
    setFora(false)
    if (bloqueado.current) {
      bloqueado.current = false
      const b = bloqueio()
      if (b && dentro(e)) tratarBloqueio(b)
      return
    }
    despachar({ tipo: 'soltar', em: performance.now(), dentro: dentro(e) })
  }
  function aoMover(e: EventoPonteiro<HTMLButtonElement>) {
    if (atual.current.fase === 'gravando' || atual.current.fase === 'pedindo') setFora(!dentro(e))
  }
  function aoInterromper() {
    setFora(false)
    if (bloqueado.current) bloqueado.current = false
    else despachar({ tipo: 'interrompido' })
  }
  /** Enter, Espaço e o toque do leitor de tela chegam como clique sem ponteiro (`detail` 0): alternam. */
  function aoClicar(e: EventoMouse<HTMLButtonElement>) {
    if (e.detail !== 0) return
    const livre = atual.current.fase === 'ocioso' || atual.current.fase === 'cancelado'
    const b = livre ? bloqueio() : null
    if (b) return tratarBloqueio(b)
    despachar({ tipo: 'teclado' })
  }

  /** "Entendi, gravar": guarda os aceites que faltam e começa a gravar no mesmo toque (o navegador só pede o microfone a partir de um toque). */
  function aceitarEGravar() {
    const { vozAceita, perguntarAceito, perguntarBolsoAceito } = ctx.dados.falar
    setAviso(false)
    despachar({ tipo: 'teclado' })
    const aceites: Promise<unknown>[] = []
    if (vozAceita === null) aceites.push(aceitarVoz(ctx.db))
    if (perguntarAceito === null) aceites.push(aceitarPerguntar(ctx.db))
    if (assunto === 'bolso' && perguntarBolsoAceito === null) aceites.push(aceitarPerguntarBolso(ctx.db))
    void Promise.all(aceites).then(() => ctx.recarregar()).catch(() => ctx.avisar('Não consegui guardar o aceite. Tente de novo.', 'erro'))
  }

  const { fase, modo } = estado
  const gravando = fase === 'gravando'
  const ativo = fase === 'pedindo' || gravando || fase === 'enviando'
  const dica = dicaFalar(estado, fora)
  const restam = Math.max(0, Math.ceil((LIMITES_AUDIO.maxMs - g.ms) / 1000))
  const { vozAceita, perguntarAceito, perguntarBolsoAceito } = ctx.dados.falar
  const rotulo = gravando
    ? (modo === 'alternar' ? 'Parar e enviar' : 'Gravando. Solte para enviar')
    : `Falar com a IA sobre ${NOME_ASSUNTO[assunto]}. Segure para falar ou toque para começar`

  return (
    <>
      <div className={`falafab${posicao ? ` ${posicao}` : ''}`}>
        <div className="falabalao" role="status" aria-live="polite">
          {ativo || fase === 'cancelado' ? (
            <p className={`falainfo${fora ? ' fora' : ''}`}>
              {gravando && <span className="gravponto" aria-hidden="true" />}
              {fase === 'enviando' && <span className="gira" aria-hidden="true" />}
              {gravando && <b>{tempo(g.ms)}{g.ms >= LIMITES_AUDIO.avisoMs ? `, faltam ${restam} s` : ''}</b>}
              <span>{dica}</span>
              {fase === 'enviando' && <button type="button" className="ghost" onClick={() => despachar({ tipo: 'cancelar' })}>Cancelar</button>}
            </p>
          ) : texto ? (
            <p className="falainfo erro" role="alert"><Icone nome="alert" />{texto}</p>
          ) : null}
        </div>
        <button type="button" className={`falabtn${gravando ? ' gravando' : ''}${fora ? ' fora' : ''}${!online ? ' esmaecido' : ''}`}
          aria-label={rotulo} aria-pressed={gravando} aria-disabled={!online || fase === 'enviando' ? true : undefined}
          onPointerDown={aoApertar} onPointerUp={aoSoltar} onPointerMove={aoMover} onPointerCancel={aoInterromper} onClick={aoClicar}
          onKeyDown={(e) => { if (e.key === 'Escape' && ativo) { e.preventDefault(); despachar({ tipo: 'cancelar' }) } }}
          onContextMenu={(e) => e.preventDefault()}>
          {fase === 'enviando' ? <span className="gira" aria-hidden="true" /> : <Icone nome="mic" />}
        </button>
      </div>
      {/* fora do botão: a regra que esconde o botão com folha aberta não esconde este aviso */}
      <Dialogo aberto={aviso} aoFechar={() => setAviso(false)} titulo="Antes de falar" idTitulo="falar-aviso-titulo">
        <div className="pergaviso">
          {vozAceita === null && <><h4>Sua voz</h4><AvisoVoz /></>}
          {perguntarAceito === null && <><h4 style={{ marginTop: 12 }}>O que vai para a IA</h4><AvisoPerguntar /></>}
          {perguntarAceito !== null && assunto === 'bolso' && perguntarBolsoAceito === null && <><h4 style={{ marginTop: 12 }}>O que mudou no Perguntar</h4><AvisoPerguntarBolso /></>}
        </div>
        <div className="acoes">
          <button type="button" className="cta" onClick={aceitarEGravar}>Entendi, gravar</button>
          <button type="button" className="btn2" onClick={() => setAviso(false)}>Agora não</button>
        </div>
      </Dialogo>
    </>
  )
}
