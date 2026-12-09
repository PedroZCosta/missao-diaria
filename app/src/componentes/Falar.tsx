import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { lerChaveIa, marcarChaveIa } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { entender, type RespostaIa } from '../dados/ia'
import { MENSAGEM_ERRO, NADA_ENTENDIDO, type Marca, type NaoEntrou, type Retorno } from '../dominio/falar'
import { LIMITES, type ContextoFalar, type TelaFalar } from '../dominio/falar-prompts'
import { microfoneDoHoje } from '../dominio/sugestoes'
import { juntarAoCampo } from '../dominio/transcrever'
import { BotaoMic, PainelGravador, useGravador } from './Gravador'
import { Icone } from './Icone'

const EXEMPLO: Record<TelaFalar, string> = {
  manha: 'pesei 78,4, dormi sete e meia, energia 4, metas treinar e estudar AWS',
  noite: 'bebi 2 litros, treinei, cumpri as duas primeiras metas, gastei 32 no almoço',
  bolso: 'gastei 32 no almoço e 15 de uber',
}

export const assinarRede = (avisar: () => void) => {
  window.addEventListener('online', avisar)
  window.addEventListener('offline', avisar)
  return () => {
    window.removeEventListener('online', avisar)
    window.removeEventListener('offline', avisar)
  }
}

/**
 * Microfone do Hoje, ao lado do botão do check-in pendente (RN257): abre o mesmo check-in pronto para ditar.
 * Não grava áudio nem pede permissão; some sem chave, e sem internet fica esmaecido e abre sem foco (RN261, RN262).
 */
export function MicHoje({ ctx, pendente, className = '' }: { ctx: Ctx; pendente: 'manha' | 'noite' | null; className?: string }) {
  const online = useSyncExternalStore(assinarRede, () => navigator.onLine)
  const mic = microfoneDoHoje(pendente, ctx.dados.falar.estado, online)
  if (!mic) return null
  return (
    <button type="button" className={`micbtn ${mic.semRede ? 'semrede' : ''} ${className}`} aria-label={mic.nome} onClick={() => ctx.irPara(mic.destino, navigator.onLine)}>
      <Icone nome="mic" />
    </button>
  )
}

/** Selo "pela fala" de um campo preenchido pela frase (RN81): ícone e texto, não só cor; "antes: X" e "confira" quando couber. */
export function SeloFala({ marca, id }: { marca?: Marca; id?: string }) {
  if (!marca) return null
  return (
    <span className="pfala" id={id}>
      <span className="selo fala"><Icone nome="mic" />pela fala</span>
      {marca.confira && <span className="selo confira"><Icone nome="alert" />confira</span>}
      {marca.antes && <small>antes: {marca.antes}</small>}
    </span>
  )
}

export function ListaNaoEntrou({ itens }: { itens: NaoEntrou[] }) {
  if (!itens.length) return null
  return (
    <div className="fnao">
      <b>Não entrou</b>
      <ul>{itens.map((n, i) => <li key={i}><span>{n.trecho}</span>: {n.motivo}</li>)}</ul>
    </div>
  )
}

interface Props {
  ctx: Ctx
  tela: TelaFalar
  /** Tudo o que acompanha a frase na chamada (RN70). */
  contexto: ContextoFalar
  /** Toque em "Entender": a tela guarda o estado do formulário para o Desfazer (caso B12). */
  aoIniciar?: () => void
  /** Resposta da IA ainda não confiável: a tela valida, aplica no formulário e devolve o que mostrar. Nunca grava (RN79). */
  aoEntender: (bruto: unknown) => Retorno
  aoDesfazer?: () => void
  /** Bolso: o resultado abre a folha de conferência e a frase fica no campo até lançar. */
  folha?: boolean
  /** Bloco "Falta completar" da tela. */
  children?: ReactNode
}

type Fase = 'vazio' | 'entendendo' | 'entendido' | 'erro'

/** Cartão "Falar" do topo dos check-ins e do Bolso (RN61 a RN63, RN75 a RN87, RN106, RN109). */
export function Falar({ ctx, tela, contexto, aoIniciar, aoEntender, aoDesfazer, folha = false, children }: Props) {
  const id = useId()
  const estado = ctx.dados.falar.estado
  const online = useSyncExternalStore(assinarRede, () => navigator.onLine)
  const [frase, setFrase] = useState('')
  const [fase, setFase] = useState<Fase>('vazio')
  const [demorando, setDemorando] = useState(false)
  const [resultado, setResultado] = useState<(Retorno & { frase: string }) | null>(null)
  const [erro, setErro] = useState<{ texto: string; dica?: string; naoEntrou: NaoEntrou[] } | null>(null)
  const [desfeito, setDesfeito] = useState(false)
  const [campoAberto, setCampoAberto] = useState(false)
  const campo = useRef<HTMLTextAreaElement>(null)
  const emCurso = useRef<AbortController | null>(null)
  // a resposta chega depois de um await: os retornos da tela precisam ser os da renderização mais recente
  const acoes = useRef({ aoIniciar, aoEntender, aoDesfazer })
  useEffect(() => {
    acoes.current = { aoIniciar, aoEntender, aoDesfazer }
  })
  // sair da tela abandona a chamada: nada é aplicado depois (RN77)
  useEffect(() => () => {
    emCurso.current?.abort()
    emCurso.current = null
  }, [])
  // aberto pelo microfone do Hoje: foco no campo na mesma passada do toque, senão o iPhone não abre o teclado (RN259).
  // A marca é consumida uma vez; sem internet o campo está desativado e fica sem foco, mesmo se a rede voltar (RN262).
  useLayoutEffect(() => {
    if (ctx.consumirDitar() && navigator.onLine) campo.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na abertura da tela
  }, [])
  // o campo cresce com o texto, até 4 linhas
  useEffect(() => {
    const el = campo.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 3}px`
  }, [frase, fase, campoAberto])

  // áudio: o texto transcrito entra no campo para conferir e editar; "Entender" continua sendo do usuário
  const gravador = useGravador({
    ctx, online,
    cursor: () => campo.current?.selectionStart ?? null,
    aoTexto: (novo, cursor) => {
      setFrase((f) => juntarAoCampo(f, novo, cursor))
      setDesfeito(false)
      campo.current?.focus()
    },
  })
  const ouvindo = gravador.fase === 'gravando' || gravador.fase === 'transcrevendo'

  const tamanho = frase.trim().length
  const longa = tamanho > LIMITES.frase
  const podeEnviar = online && fase !== 'entendendo' && tamanho > 0 && !longa && !ouvindo

  async function enviar() {
    const texto = frase.trim()
    if (!podeEnviar || emCurso.current) return // uma chamada por vez (RN76)
    const controle = new AbortController()
    emCurso.current = controle
    acoes.current.aoIniciar?.()
    setFase('entendendo')
    setErro(null)
    setDesfeito(false)
    setDemorando(false)
    const relogio = window.setTimeout(() => setDemorando(true), LIMITES.demoraMs)
    let r: RespostaIa
    try {
      const chave = await lerChaveIa(ctx.db)
      r = chave ? await entender(tela, texto, contexto, chave, { sinal: controle.signal }) : { ok: false, erro: 'chave_recusada' }
    } catch {
      r = { ok: false, erro: 'indisponivel' }
    }
    clearTimeout(relogio)
    if (emCurso.current !== controle) return // cancelada ou tela fechada: a resposta é descartada
    emCurso.current = null
    setDemorando(false)
    if (!r.ok) {
      setFase('erro')
      setErro({ texto: MENSAGEM_ERRO[r.erro], naoEntrou: [] })
      if (r.erro === 'chave_recusada') {
        // o estado em Ajustes passa a "recusada" (RN87); a frase continua aqui
        await marcarChaveIa(ctx.db, 'recusada').catch(() => undefined)
        await ctx.recarregar().catch(() => undefined)
      }
      return
    }
    const ret = acoes.current.aoEntender(r.dados)
    if (!ret.aplicou) {
      setFase('erro')
      setErro({ texto: NADA_ENTENDIDO, dica: ret.dica, naoEntrou: ret.naoEntrou })
      return
    }
    if (folha) return setFase('vazio')
    setResultado({ ...ret, frase: texto })
    setFrase('')
    setCampoAberto(false)
    setFase('entendido')
    campo.current?.blur() // fecha o teclado
  }

  function cancelar() {
    emCurso.current?.abort()
    emCurso.current = null
    setDemorando(false)
    setFase('vazio')
  }

  function desfazer() {
    if (!resultado) return
    acoes.current.aoDesfazer?.()
    setFrase(resultado.frase)
    setResultado(null)
    setErro(null)
    setFase('vazio')
    setDesfeito(true)
  }

  if (estado === 'sem_chave' || estado === 'recusada') {
    return (
      <section className="falar off" aria-label="Falar">
        <div className="flin">
          <Icone nome="mic" />
          <p className="sp" role="status">{estado === 'sem_chave' ? 'Falar está desligado. Cole a chave em Ajustes.' : MENSAGEM_ERRO.chave_recusada}</p>
          <button type="button" className="ghost" onClick={() => ctx.irPara('ajustes')}>Abrir Ajustes</button>
        </div>
        {frase.trim() && <p className="fdisse">Sua frase: {frase}</p>}
        {children}
      </section>
    )
  }

  const entendendo = fase === 'entendendo'
  const mostraCampo = fase !== 'entendido' || campoAberto
  return (
    <section className={`falar ${entendendo ? 'ocupado' : ''}`} aria-label="Falar por frase">
      {mostraCampo && (
        <div className="flin">
          <label htmlFor={id}><Icone nome="mic" />Falar</label>
          <textarea id={id} ref={campo} rows={1} value={frase} placeholder={EXEMPLO[tela]} disabled={!online} readOnly={entendendo || ouvindo}
            enterKeyHint="send" autoCapitalize="none" aria-describedby={`${id}-nota`} aria-invalid={longa ? true : undefined}
            onChange={(e) => { setFrase(e.target.value.replace(/\n/g, ' ')); setDesfeito(false); gravador.limparAvisos() }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              void enviar()
            }} />
          <BotaoMic g={gravador} desativado={entendendo} />
          <button type="button" className="fbtn" disabled={!podeEnviar} onClick={() => void enviar()}>
            {entendendo ? <><span className="gira" />Entendendo...</> : fase === 'erro' ? 'Tentar de novo' : 'Entender'}
          </button>
        </div>
      )}

      {mostraCampo && <PainelGravador g={gravador} />}
      <div id={`${id}-nota`}>
        {!online ? <p className="fnota alerta" role="status"><Icone nome="alert" />Sem internet. Preencha à mão.</p>
          : longa ? <p className="fnota over" role="alert">{tamanho} de {LIMITES.frase}. Encurte a frase.</p>
            : fase === 'vazio' && !desfeito && mostraCampo ? <p className="fnota">A frase vai para a IA. Seu histórico, não.</p> : null}
      </div>
      <div role="status" aria-live="polite">
        {entendendo && <span className="sr">Entendendo...</span>}
        {entendendo && demorando && (
          <p className="fnota">Está demorando.<button type="button" className="ghost" onClick={cancelar}>Cancelar</button></p>
        )}
        {desfeito && <p className="fnota"><Icone nome="check" />Voltei ao que estava antes da fala.</p>}
      </div>

      {fase === 'erro' && erro && online && (
        <div className="ferr" role="alert">
          <p className="err">{erro.texto}</p>
          {erro.dica && <p className="fnota">{erro.dica}</p>}
        </div>
      )}
      {fase === 'erro' && erro && <ListaNaoEntrou itens={erro.naoEntrou} />}

      {resultado && fase !== 'erro' && (
        <>
          <div className="fres" role="status">
            <p className="fent"><Icone nome="check" /><span>Entendi: {resultado.resumo}</span></p>
            <p className="fdisse">Você disse: {resultado.frase}</p>
          </div>
          <ListaNaoEntrou itens={resultado.naoEntrou} />
        </>
      )}
      {children}
      {resultado && (
        <div className="facoes">
          <button type="button" className="ghost" aria-describedby={`${id}-desfazer`} onClick={desfazer}>Desfazer</button>
          {!mostraCampo && (
            <button type="button" className="ghost" onClick={() => { setCampoAberto(true); window.setTimeout(() => campo.current?.focus(), 0) }}>Falar de novo</button>
          )}
          <small id={`${id}-desfazer`}>Desfazer volta ao que estava antes da fala.</small>
        </div>
      )}
    </section>
  )
}
