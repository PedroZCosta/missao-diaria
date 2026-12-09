import { useEffect, useRef, useState } from 'react'
import { aceitarVoz, lerChaveIa, marcarChaveIa } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { transcrever } from '../dados/ia'
import { MENSAGEM_ERRO_CONVERSA } from '../dominio/conversar'
import { escolherTipo, LIMITES_AUDIO, MENSAGEM_AUDIO, mensagemDoMicrofone, mimeParaEnviar, podeComecarAGravar, podePedirMicrofone } from '../dominio/transcrever'
import { Icone } from './Icone'

/** Texto do aviso da voz, o mesmo antes da primeira gravação e em "O que sai do aparelho" de Ajustes. */
export function AvisoVoz() {
  return (
    <>
      <p>Ao usar o microfone, a gravação da sua voz vai para o Google (Gemini), com a sua chave, só para virar texto. No microfone ao lado do campo, o texto aparece no campo para você conferir antes de enviar. No botão de falar do canto da tela, o texto vai direto como pergunta para a IA e aparece na conversa; nada é gravado sem o seu toque em Confirmar. A gravação não fica guardada no aparelho.</p>
      <p style={{ marginTop: 8 }}><b>No uso gratuito da chave, o Google pode usar o que recebe para melhorar os produtos dele,</b> e revisores humanos podem ouvir a gravação ou ler o texto.</p>
      <p style={{ marginTop: 8 }}>Prefere não enviar a voz? O ditado do teclado continua funcionando no mesmo campo.</p>
    </>
  )
}

/** Gravação possível neste navegador: `MediaRecorder`, `getUserMedia` e um dos formatos aceitos. Sem isso, o microfone não aparece. */
function tipoSuportado() {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null
  return escolherTipo((t) => MediaRecorder.isTypeSupported(t))
}

const emBase64 = (b: Blob) => new Promise<string>((ok, falha) => {
  const leitor = new FileReader()
  leitor.onload = () => ok(String(leitor.result).replace(/^data:[^,]*,/, ''))
  leitor.onerror = () => falha(leitor.error)
  leitor.readAsDataURL(b)
})

export type FaseGravador = 'parado' | 'aviso' | 'gravando' | 'transcrevendo'

interface Opcoes {
  ctx: Ctx
  /** O texto transcrito, para o campo. Nada é enviado sozinho. */
  aoTexto: (texto: string, cursor: number | null) => void
  /** Posição do cursor no campo na hora do toque: o texto entra ali. */
  cursor: () => number | null
  online: boolean
}

/**
 * Gravador de áudio do Perguntar e do Falar (Parte B do contrato): grava mono, até 60 s, e manda só o áudio ao Gemini para virar texto.
 * O áudio fica só na memória e é descartado depois da transcrição, ao cancelar, ao sair da tela ou ao esconder o app. Nunca reenvia sozinho.
 */
export function useGravador({ ctx, aoTexto, cursor, online }: Opcoes) {
  const [tipo] = useState(tipoSuportado)
  const [fase, setFase] = useState<FaseGravador>('parado')
  const [ms, setMs] = useState(0)
  const [erro, setErro] = useState<string | null>(null)
  const [nota, setNota] = useState<string | null>(null)
  const sessao = useRef<{ rec: MediaRecorder; fluxo: MediaStream; pedacos: Blob[]; inicio: number; relogio: number; vigia: number; descartar: boolean; cursor: number | null } | null>(null)
  const emCurso = useRef<AbortController | null>(null)
  // pedido do microfone aberto; cada pedido tem um número, e cancelar ou fechar a tela invalida o que estiver aberto
  const iniciando = useRef(false)
  const pedido = useRef(0)
  const montado = useRef(true)
  const retornos = useRef({ aoTexto })
  useEffect(() => {
    retornos.current = { aoTexto }
  })

  /** Encerra as faixas na hora (apaga o indicador do microfone) e solta o fluxo. */
  function soltar() {
    const s = sessao.current
    if (!s) return
    clearInterval(s.relogio)
    clearTimeout(s.vigia)
    for (const f of s.fluxo.getTracks()) f.stop()
  }

  function cancelar() {
    const s = sessao.current
    emCurso.current?.abort()
    emCurso.current = null
    pedido.current++
    iniciando.current = false
    if (s) {
      s.descartar = true
      soltar()
      if (s.rec.state !== 'inactive') s.rec.stop()
      sessao.current = null
    }
    setMs(0)
    setFase('parado')
  }

  // sair da tela ou esconder o app (trocar de aba, ligação) cancela e descarta, sem mensagem
  useEffect(() => {
    montado.current = true
    const aoEsconder = () => {
      if (document.visibilityState === 'hidden' && (sessao.current || iniciando.current)) cancelar()
    }
    document.addEventListener('visibilitychange', aoEsconder)
    return () => {
      montado.current = false
      document.removeEventListener('visibilitychange', aoEsconder)
      cancelar()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na montagem: cancelar usa refs
  }, [])

  async function enviarAudio(audio: Blob, mime: string, pos: number | null) {
    if (!montado.current) return
    const controle = new AbortController()
    emCurso.current = controle
    setFase('transcrevendo')
    let mensagem: string | null = null
    try {
      const chave = await lerChaveIa(ctx.db)
      const base64 = chave ? await emBase64(audio) : ''
      if (emCurso.current !== controle || !montado.current) return // cancelada ou tela fechada antes do envio: nada sai
      const r = chave ? await transcrever(base64, mime, chave, { sinal: controle.signal }) : { ok: false as const, erro: 'chave_recusada' as const }
      if (emCurso.current !== controle) return // cancelada ou tela fechada: a resposta é descartada
      if (r.ok) {
        retornos.current.aoTexto(r.texto, pos)
        if (r.cortada) setNota(MENSAGEM_AUDIO.cortada)
      } else if (r.erro === 'sem_fala') mensagem = MENSAGEM_AUDIO.semFala
      else if (r.erro === 'inaudivel') mensagem = MENSAGEM_AUDIO.inaudivel
      else if (r.erro === 'sem_rede') mensagem = MENSAGEM_AUDIO.semRede
      else if (r.erro !== 'cancelado') {
        mensagem = MENSAGEM_ERRO_CONVERSA[r.erro]
        if (r.erro === 'chave_recusada') {
          await marcarChaveIa(ctx.db, 'recusada').catch(() => undefined)
          await ctx.recarregar().catch(() => undefined)
        }
      }
    } catch {
      if (emCurso.current !== controle) return
      mensagem = MENSAGEM_ERRO_CONVERSA.indisponivel
    }
    emCurso.current = null
    setErro(mensagem)
    setFase('parado')
  }

  /** Fim da gravação: confere duração, tamanho e conteúdo antes de qualquer chamada. */
  function aoParar(s: NonNullable<typeof sessao.current>, mimeEscolhido: string, enviar: string) {
    soltar()
    if (sessao.current === s) sessao.current = null
    if (s.descartar || !montado.current) return
    const duracao = performance.now() - s.inicio
    const audio = new Blob(s.pedacos, { type: s.rec.mimeType || mimeEscolhido })
    s.pedacos = []
    setMs(0)
    const falha = audio.size === 0 ? MENSAGEM_AUDIO.naoGravou : duracao < LIMITES_AUDIO.minMs ? MENSAGEM_AUDIO.curta : audio.size > LIMITES_AUDIO.maxBytes ? MENSAGEM_AUDIO.grande : null
    if (falha) {
      setErro(falha)
      setFase('parado')
      return
    }
    void enviarAudio(audio, mimeParaEnviar(audio.type, enviar), s.cursor)
  }

  /** Começa a gravar. Precisa vir de um toque: é a condição para o navegador pedir o microfone. */
  async function gravar(pos: number | null): Promise<boolean> {
    if (!tipo || !podePedirMicrofone({ suportado: true, iniciando: iniciando.current, gravando: sessao.current !== null, transcrevendo: fase === 'transcrevendo' })) return false
    setErro(null)
    setNota(null)
    if (!navigator.onLine) {
      setErro(MENSAGEM_AUDIO.semRede)
      return false
    }
    // marcado antes de pedir: um segundo toque com o pedido aberto não abre outra gravação
    iniciando.current = true
    const meu = ++pedido.current
    let fluxo: MediaStream
    try {
      // o app não guarda "permitido": pergunta ao navegador a cada vez
      fluxo = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      if (pedido.current !== meu || !montado.current) return false // pedido cancelado ou tela fechada: sem mensagem
      iniciando.current = false
      setFase('parado')
      setErro(mensagemDoMicrofone(e instanceof Error ? e.name : ''))
      return false
    }
    const pedidoValido = pedido.current === meu
    if (pedidoValido) iniciando.current = false
    // tela fechada, app escondido, pedido cancelado ou outra gravação já aberta: desliga este microfone e não grava
    if (!podeComecarAGravar({ montado: montado.current, escondida: document.visibilityState === 'hidden', gravando: sessao.current !== null, pedidoValido })) {
      for (const f of fluxo.getTracks()) f.stop()
      return false
    }
    let rec: MediaRecorder
    try {
      rec = new MediaRecorder(fluxo, { mimeType: tipo.gravar, audioBitsPerSecond: LIMITES_AUDIO.bitsPorSegundo })
    } catch {
      for (const f of fluxo.getTracks()) f.stop()
      setFase('parado')
      setErro(MENSAGEM_AUDIO.naoGravou)
      return false
    }
    const s = { rec, fluxo, pedacos: [] as Blob[], inicio: performance.now(), relogio: 0, vigia: 0, descartar: false, cursor: pos }
    sessao.current = s
    rec.ondataavailable = (e) => { if (e.data.size) s.pedacos.push(e.data) }
    rec.onstop = () => aoParar(s, tipo.gravar, tipo.enviar)
    rec.onerror = () => {
      s.descartar = true
      cancelar()
      setErro(MENSAGEM_AUDIO.naoGravou)
    }
    try {
      rec.start(1000)
    } catch {
      cancelar()
      setErro(MENSAGEM_AUDIO.naoGravou)
      return false
    }
    setMs(0)
    setFase('gravando')
    s.relogio = window.setInterval(() => {
      const passou = performance.now() - s.inicio
      setMs(passou)
      if (passou >= LIMITES_AUDIO.maxMs) parar() // parada automática em 60 s
    }, 250)
    // gravação que não começa: nenhum pedaço em 2 s
    s.vigia = window.setTimeout(() => {
      if (sessao.current === s && s.pedacos.length === 0 && rec.state === 'recording') {
        cancelar()
        setErro(MENSAGEM_AUDIO.naoGravou)
      }
    }, LIMITES_AUDIO.semDadosMs + 500)
    return true
  }

  function parar() {
    const s = sessao.current
    if (!s || s.rec.state === 'inactive') return
    // as faixas param na hora; o último pedaço chega no `onstop`
    s.rec.stop()
    for (const f of s.fluxo.getTracks()) f.stop()
  }

  /** Toque no microfone: na primeira vez, o aviso da voz; depois, grava direto. */
  function tocar() {
    if (fase === 'gravando') return parar()
    if (fase !== 'parado') return
    if (ctx.dados.falar.vozAceita === null) {
      setErro(null)
      return setFase('aviso')
    }
    void gravar(cursor())
  }

  /** "Entendi, gravar": o aceite é guardado e a gravação começa no mesmo toque. */
  function aceitarEGravar() {
    void aceitarVoz(ctx.db).then(() => ctx.recarregar()).catch(() => ctx.avisar('Não consegui guardar o aceite. Tente de novo.', 'erro'))
    setFase('parado')
    void gravar(cursor())
  }

  return {
    suportado: tipo !== null, online, fase, ms, erro, nota, tocar, parar, cancelar, aceitarEGravar,
    /** Começa a gravar sem o aviso (quem chama já cuidou dele): verdadeiro se a gravação começou. Mesmas travas do toque. */
    comecar: () => gravar(cursor()),
    recusar: () => setFase('parado'), limparAvisos: () => { setErro(null); setNota(null) },
  }
}

export type Gravador = ReturnType<typeof useGravador>

const tempo = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Botão do microfone, ao lado do campo. Some quando o navegador não grava; sem internet fica desativado. */
export function BotaoMic({ g, desativado }: { g: Gravador; desativado: boolean }) {
  if (!g.suportado) return null
  const gravando = g.fase === 'gravando'
  return (
    <button type="button" className={`gravmic${gravando ? ' gravando' : ''}`} aria-label={gravando ? 'Parar a gravação' : 'Gravar áudio'}
      aria-pressed={gravando} disabled={(desativado && !gravando) || !g.online || g.fase === 'transcrevendo'} onClick={g.tocar}>
      <Icone nome="mic" />
    </button>
  )
}

/** Painel do gravador, embaixo do campo: aviso da voz, tempo com "Parar" e "Cancelar", "Ouvindo o áudio..." e os erros. */
export function PainelGravador({ g }: { g: Gravador }) {
  if (!g.suportado) return null
  if (g.fase === 'aviso') {
    return (
      <div className="gravaviso" role="group" aria-label="Antes de gravar">
        <h4>Antes de gravar</h4>
        <AvisoVoz />
        <div className="gravacoes">
          <button type="button" className="fbtn" onClick={g.aceitarEGravar}>Entendi, gravar</button>
          <button type="button" className="ghost" onClick={g.recusar}>Agora não</button>
        </div>
      </div>
    )
  }
  const restam = Math.max(0, Math.ceil((LIMITES_AUDIO.maxMs - g.ms) / 1000))
  return (
    <div role="status" aria-live="polite">
      {g.fase === 'gravando' && (
        <div className="gravando-lin">
          <span className="gravponto" aria-hidden="true" />
          <span className="sp">Gravando {tempo(g.ms)}{g.ms >= LIMITES_AUDIO.avisoMs ? `, faltam ${restam} s` : ''}</span>
          <button type="button" className="fbtn" onClick={g.parar}>Parar</button>
          <button type="button" className="ghost" onClick={g.cancelar}>Cancelar</button>
        </div>
      )}
      {g.fase === 'transcrevendo' && (
        <p className="fnota pergpensa"><span className="gira" />Ouvindo o áudio...<button type="button" className="ghost" onClick={g.cancelar}>Cancelar</button></p>
      )}
      {g.erro && <p className="fnota alerta" role="alert"><Icone nome="alert" />{g.erro}</p>}
      {g.nota && <p className="fnota alerta"><Icone nome="alert" />{g.nota}</p>}
    </div>
  )
}
