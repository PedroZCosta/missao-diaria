import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import {
  aceitarPerguntar, aceitarPerguntarBolso, apagarEvento, apagarGasto, apagarOcorrencia, criarMeta, definirMetaDoDia, desfazerAgua, desfazerEvento, desfazerGasto, desfazerMeta,
  desfazerMetaDoDia, desfazerPeso, editarGasto, editarMeta, encerrarMeta, lancarGasto, lerChaveIa, lerUltimaAreaAgenda, marcarChaveIa, registrarPeso, salvarEvento, salvarExcecao,
  somarAgua, type ResultadoEvento,
} from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { pesosPorDia } from '../dados/derivados'
import { perguntar, perguntarNaAgenda, perguntarNoBolso, perguntarNoHoje, type RespostaConversa } from '../dados/ia'
import { nomeDaArea } from '../dominio/areas'
import {
  ASSUNTOS, contextoDaAgenda, contextoDoBolso, contextoDoHoje, LIMITES_CONVERSA, MENSAGEM_ERRO_CONVERSA, NOME_ASSUNTO, SUGESTOES_CONVERSA, textoDoContexto, trocasDoAssunto,
  type Assunto, type EntradaConversa, type PropostaDaConversa, type Troca,
} from '../dominio/conversar'
import {
  cartaoDaAgenda, conferirPropostaAgenda, ehPropostaAgenda, itemDaConversaAgenda, lerAjustesAgenda, SUGESTAO_DE_AJUSTE_AGENDA, TEXTO_AGENDA,
  TEXTO_DESFAZER_RECUSADO_AGENDA, textoDaVencidaAgenda, type CartaoAgenda, type PropostaAgenda,
} from '../dominio/conversar-agenda'
import {
  cartaoDe, conferirProposta, itemDaConversa, lerAjustes, SUGESTAO_DE_AJUSTE, TEXTO_AJUSTE, textoDaVencida, textoDoDesfazerRecusado, type MotivoVencida, type Proposta,
} from '../dominio/conversar-ajustes'
import {
  cartaoDoHoje, conferirPropostaHoje, desfazerTravadoHoje, ehPropostaHoje, itemDaConversaHoje, lerAjustesHoje, passoDoConfirmarHoje, SUGESTAO_DE_AJUSTE_HOJE, TEXTO_HOJE,
  textoDaVencidaHoje, textoDoDesfazerRecusadoHoje, textoDoInvalidoHoje, type PropostaHoje,
} from '../dominio/conversar-hoje'
import { diaLogico, localDe } from '../dominio/datas'
import { ConfirmarPeso } from './ConfirmarPeso'
import { juntarAoCampo } from '../dominio/transcrever'
import { Dialogo } from './Dialogo'
import { assinarRede } from './Falar'
import { BotaoMic, PainelGravador, useGravador } from './Gravador'
import { Icone } from './Icone'

const ehLargo = () => window.matchMedia('(min-width:1024px)').matches

/**
 * O que os montadores do contexto recebem: só as tabelas de registros, os nomes das áreas e o orçamento, lidos na hora do envio (RN277).
 * A chave, o nome do usuário e a conta de sincronização não passam por aqui.
 */
function entradaDe({ dados }: Ctx): EntradaConversa {
  const agora = new Date()
  return {
    checkins: dados.checkins, goals: dados.goals, water_logs: dados.water_logs, rest_days: dados.rest_days, expenses: dados.expenses,
    savings_deposits: dados.savings_deposits, events: dados.events, pesos: pesosPorDia(dados), weights: dados.weights, areas: dados.config.areas, areas_proprias: dados.config.areas_proprias, bolso: dados.config.bolso, fixed_removals: dados.fixed_removals,
    hoje: diaLogico(agora), agora,
  }
}

/** Texto do aviso "O que vai para a IA" (RN271, RN325), o mesmo antes da primeira pergunta e em "O que sai do aparelho" de Ajustes (RN287). */
export function AvisoPerguntar() {
  return (
    <>
      <p>Para responder, o app envia para a IA do Google (Gemini), pela internet, a sua pergunta, as últimas trocas da conversa e um resumo dos seus dados do assunto escolhido:</p>
      <ul style={{ margin: '8px 0', paddingLeft: 18 }}>
        <li>Hoje: os check-ins de hoje e de ontem, as médias de 7 dias (sono, energia, água e peso), a água e o peso de hoje, o último peso, as metas do dia, a sequência e a agenda de hoje (título, horário e área);</li>
        <li>Semana: os check-ins dos últimos 14 dias (sono, energia, treino, dieta, água, peso e metas do dia);</li>
        <li>Agenda: seus eventos dos próximos 30 dias (título, dia, horário, duração e área);</li>
        <li>Bolso: o mês atual (renda, orçamento por categoria, metas de poupança, entradas extras e quem te deve, com o que cada um deve) e os gastos deste mês e do mês passado, com a descrição de cada um. De outras pessoas (Pix importado do extrato e quem te deve) vai só o primeiro nome.</li>
      </ul>
      <p>Não envia: seu nome, as notas dos eventos, os nomes dos itens do orçamento, o XP, os meses mais antigos do Bolso, o backup, a conta de sincronização nem a chave. O que você escrever na pergunta vai como está. Os títulos dos eventos e das metas, os nomes das áreas e das metas de poupança e a descrição dos gastos vão como foram escritos.</p>
      <p style={{ marginTop: 8 }}><b>No nível gratuito, o Google pode usar a pergunta, o resumo e a resposta para melhorar os produtos dele,</b> e revisores humanos podem ler esse conteúdo. Se isso incomoda, ative o faturamento no projeto da chave ou não use o Perguntar.</p>
      <p style={{ marginTop: 8 }}>No Bolso, a IA pode propor ajustes em gastos e metas; na Agenda, criar, mudar ou apagar um evento avulso, ou mudar e apagar um dia de uma série; em Hoje, somar água, marcar ou desmarcar uma meta do dia e registrar o peso de hoje. Ela não grava nada: você vê o antes e o depois e só o seu toque em "Confirmar" grava. Na Semana, ela só responde.</p>
      <p style={{ marginTop: 8 }}>Se você gravar um áudio, a voz vai para o Google só para virar texto. No microfone ao lado do campo, o texto aparece no campo para você conferir antes de enviar; no botão de falar do canto da tela, ele vai direto como pergunta e aparece na conversa.</p>
      <p style={{ marginTop: 8 }}>A conversa não é guardada e some ao fechar. O uso conta no limite ou na cobrança da sua conta da IA.</p>
    </>
  )
}

/** Aviso do aceite novo do Bolso (RN325), o mesmo na folha e antes da primeira fala no Bolso. */
export function AvisoPerguntarBolso() {
  return (
    <>
      <p>Para responder, vão para a IA os seus gastos, metas, entradas extras e quem te deve, com o que cada um deve. Nada disso fica salvo lá.</p>
      <p style={{ marginTop: 8 }}>No assunto Bolso, a IA pode propor ajustes em gastos e metas. Para ela saber de qual gasto você fala, o app envia também a descrição de cada gasto e os gastos do mês passado.</p>
      <p style={{ marginTop: 8 }}>Ela não grava nada sozinha: só o seu toque em "Confirmar" grava, e dá para desfazer.</p>
    </>
  )
}

interface Item { tipo: 'voce' | 'ia' | 'assunto'; texto: string; cortada?: boolean; aviso?: string | null; cartoes?: number[] }

/**
 * Cartão de uma proposta da IA (RN313 a RN316). Vive só na memória da folha, como as mensagens: nada dele vai para o banco, e fechar a
 * folha descarta os pendentes sem gravar. `desfazer` guarda o que a função da tela devolveu ao confirmar.
 */
interface CartaoDaConversa {
  id: number
  proposta: Proposta | PropostaAgenda | PropostaHoje
  estado: 'pendente' | 'salvando' | 'feito' | 'desfeito' | 'descartada' | 'vencida'
  nota: string
  desfazer: (() => Promise<boolean>) | null
  /** Quando o cartão entrou na conversa, em ms. */
  nasceu: number
}

/**
 * O cartão aparece quando a resposta chega, na hora em que o "Cancelar" some: um toque que já vinha para outro botão pode cair no
 * "Confirmar". Nesse intervalo o toque é ignorado, sem mudar o visual.
 */
const ESPERA_DO_CONFIRMAR_MS = 700

const SITUACAO: Record<CartaoDaConversa['estado'], PropostaDaConversa['situacao']> = {
  pendente: 'pendente', salvando: 'pendente', feito: 'confirmada', desfeito: 'descartada', descartada: 'descartada', vencida: 'expirada',
}

/** O que o cartão desenha, do Bolso, da Agenda ou do Hoje, no mesmo formato. */
function vistaDo(ctx: Ctx, p: Proposta | PropostaAgenda | PropostaHoje): CartaoAgenda {
  if (ehPropostaHoje(p)) return cartaoDoHoje(p, { nomeArea: (slug) => nomeDaArea(slug, ctx.dados.config) })
  if (ehPropostaAgenda(p)) {
    const local = localDe(ctx.agora)
    return cartaoDaAgenda(p, { events: ctx.dados.events, hoje: local.dia, agora: local.hora, nomeArea: (slug) => nomeDaArea(slug, ctx.dados.config) })
  }
  const v = cartaoDe(p, { expenses: ctx.dados.expenses, savings_deposits: ctx.dados.savings_deposits, hoje: ctx.hoje })
  return { ...v, avisos: v.repetido ? [TEXTO_AJUSTE.repetido] : [], apaga: p.acao === 'apagar_gasto' }
}

/** O cartão é montado pelo app: o "antes" vem do registro local e o "depois" dos campos validados, nunca do texto da IA (RN313). */
function CartaoProposta({ ctx, c, aoConfirmar, aoDescartar, aoDesfazer }: {
  ctx: Ctx; c: CartaoDaConversa; aoConfirmar: () => void; aoDescartar: () => void; aoDesfazer: () => void
}) {
  const v = vistaDo(ctx, c.proposta)
  const aberto = c.estado === 'pendente' || c.estado === 'salvando'
  const invalida = c.proposta.invalida
  return (
    <div className={`pergcard${v.apaga ? ' apaga' : ''}${aberto ? '' : ' fechado'}`} role="group" aria-label={v.nome}>
      <h5>{v.titulo}</h5>
      <p className="pergalvo">{v.alvo}</p>
      {v.mudancas.length > 0 && (
        <ul>
          {v.mudancas.map((m) => (
            <li key={m.campo}>
              <b>{m.campo}:</b> <span aria-hidden="true">{m.antes} → {m.depois}</span><span className="sr">de {m.antes} para {m.depois}</span>
            </li>
          ))}
        </ul>
      )}
      {v.notas.map((n) => <p key={n} className="pergnota">{n}</p>)}
      {aberto && !invalida && v.avisos.map((a) => <p key={a} className="pergnota alerta"><Icone nome="alert" />{a}</p>)}
      {aberto && invalida && <p className="err">{invalida.texto}</p>}
      {c.nota && <p className={c.estado === 'vencida' ? 'pergnota' : 'err'} role="alert">{c.nota}</p>}
      {aberto ? (
        <div className="pergcardacoes">
          {/* sem foco automático e fora do formulário: só o toque neste botão grava (RN314) */}
          {!invalida && <button type="button" className="fbtn" disabled={c.estado === 'salvando'} onClick={aoConfirmar}>Confirmar</button>}
          <button type="button" className="ghost" disabled={c.estado === 'salvando'} onClick={aoDescartar}>Descartar</button>
        </div>
      ) : (
        <div className="pergcardacoes">
          <b className="pergestado">{c.estado === 'feito' ? 'Feito.' : c.estado === 'desfeito' ? 'Desfeito.' : c.estado === 'descartada' ? 'Descartada' : 'Vencida'}</b>
          {c.estado === 'feito' && c.desfazer && <button type="button" className="ghost" onClick={aoDesfazer}>Desfazer</button>}
        </div>
      )}
    </div>
  )
}

/** Conteúdo da folha. Só existe com a folha aberta: fechar desmonta, e a conversa some com o estado (RN285). */
function Folha({ ctx, inicial, falada, aoFechar }: { ctx: Ctx; inicial: Assunto; falada: string | null; aoFechar: () => void }) {
  const id = useId()
  const { estado, perguntarAceito, perguntarBolsoAceito } = ctx.dados.falar
  const semChave = estado === 'sem_chave' || estado === 'recusada'
  const aceito = perguntarAceito !== null
  const online = useSyncExternalStore(assinarRede, () => navigator.onLine)
  const [assunto, setAssunto] = useState<Assunto>(inicial)
  const [itens, setItens] = useState<Item[]>([])
  const [cartoes, setCartoes] = useState<CartaoDaConversa[]>([])
  const proximoCartao = useRef(1)
  // cartões com gravação em curso ou já gravados: o toque duplo em "Confirmar" grava uma vez só (RN314)
  const travados = useRef(new Set<number>())
  // cartões com "Desfazer" em curso: o toque duplo desfaz uma vez só
  const desfazendo = useRef(new Set<number>())
  const [trocas, setTrocas] = useState<Troca[]>([])
  // a frase do botão de falar já começa no campo: se não puder seguir (aviso, sem internet), fica ali para conferir
  const [texto, setTexto] = useState(falada ?? '')
  const [pendente, setPendente] = useState<string | null>(null)
  const [demorando, setDemorando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [vendo, setVendo] = useState<string | null>(null)
  const [aceitando, setAceitando] = useState(false)
  // cartão de peso esperando a segunda confirmação (peso fora da faixa de 3 kg)
  const [pesoEmConferencia, setPesoEmConferencia] = useState<{ id: number; kg: number; ultimoKg: number | null } | null>(null)
  const campo = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const emCurso = useRef<AbortController | null>(null)
  // áudio: o texto transcrito entra no campo, no lugar do cursor, para conferir e editar antes de enviar
  const gravador = useGravador({
    ctx, online,
    cursor: () => campo.current?.selectionStart ?? null,
    aoTexto: (novo, cursor) => {
      setTexto((t) => juntarAoCampo(t, novo, cursor))
      setErro(null)
      campo.current?.focus()
    },
  })
  const ouvindo = gravador.fase === 'gravando' || gravador.fase === 'transcrevendo'

  // fechar a folha abandona a chamada: a resposta atrasada é descartada (RN282)
  useEffect(() => () => {
    emCurso.current?.abort()
    emCurso.current = null
  }, [])
  // botão de falar: a frase transcrita vai direto como pergunta, pelo mesmo envio do campo. Propostas viram cartões, e nada grava sem Confirmar
  useEffect(() => {
    if (falada && aceito && !semChave) void enviar(falada)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na abertura da folha
  }, [])
  // o campo cresce com o texto, até 4 linhas
  useEffect(() => {
    const el = campo.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [texto, vendo, aceito])
  // a conversa desce para a mensagem nova
  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight)
  }, [itens, pendente, demorando, vendo, cartoes.length])
  // no computador o cursor vai para o campo, ao abrir e depois de cada resposta; no celular não, para o teclado não esconder as sugestões (RN288)
  useEffect(() => {
    if (aceito && ehLargo()) campo.current?.focus()
  }, [aceito, vendo, itens])

  // quem aceitou o aviso antigo precisa do aceite novo antes do primeiro envio no Bolso; os outros assuntos seguem (RN325)
  const faltaAceiteBolso = assunto === 'bolso' && perguntarBolsoAceito === null
  /** O que aconteceu com as propostas da conversa, contado à IA no envio seguinte; cartão inválido não conta, e cada assunto vê só as suas. */
  const situacoes = () => cartoes.filter((c) => !c.proposta.invalida && !ehPropostaAgenda(c.proposta) && !ehPropostaHoje(c.proposta)).map((c) => itemDaConversa(c.proposta as Proposta, SITUACAO[c.estado]))
  const situacoesHoje = () => cartoes.flatMap((c) => (!c.proposta.invalida && ehPropostaHoje(c.proposta) ? [itemDaConversaHoje(c.proposta, SITUACAO[c.estado])] : []))
  const situacoesAgenda = () => cartoes.flatMap((c) => (!c.proposta.invalida && ehPropostaAgenda(c.proposta) ? [itemDaConversaAgenda(c.proposta, SITUACAO[c.estado])] : []))
  /** O texto exato do bloco de dados do assunto: é o que "Ver o que vai" mostra e o que o envio leva. */
  const oQueVai = (a: Assunto) => (a === 'bolso' ? contextoDoBolso(entradaDe(ctx), situacoes()).texto
    : a === 'agenda' ? contextoDaAgenda(entradaDe(ctx), situacoesAgenda()).texto
      : a === 'hoje' ? contextoDoHoje(entradaDe(ctx), situacoesHoje()).texto : textoDoContexto(a, entradaDe(ctx)))
  const tamanho = texto.trim().length
  const longa = tamanho > LIMITES_CONVERSA.pergunta
  const cheia = trocas.length >= LIMITES_CONVERSA.perguntas
  const pensando = pendente !== null
  const livre = online && !pensando && !cheia && !ouvindo
  const ultimo = itens[itens.length - 1]
  const mostraSugestoes = !pensando && !cheia && (!ultimo || ultimo.tipo === 'assunto')
  const sugestaoDeAjuste = assunto === 'bolso' ? SUGESTAO_DE_AJUSTE : assunto === 'agenda' ? SUGESTAO_DE_AJUSTE_AGENDA : assunto === 'hoje' ? SUGESTAO_DE_AJUSTE_HOJE : null

  async function enviar(bruto: string) {
    const pergunta = bruto.trim()
    if (!livre || faltaAceiteBolso || emCurso.current || !pergunta || pergunta.length > LIMITES_CONVERSA.pergunta) return // uma chamada por vez (RN282)
    const controle = new AbortController()
    emCurso.current = controle
    setPendente(pergunta)
    setTexto('')
    setErro(null)
    setDemorando(false)
    const relogio = window.setTimeout(() => setDemorando(true), LIMITES_CONVERSA.demoraMs)
    let r: RespostaConversa
    let propostas: (Proposta | PropostaAgenda | PropostaHoje)[] = []
    let aviso: string | null = null
    try {
      const chave = await lerChaveIa(ctx.db)
      // só as trocas do assunto marcado acompanham a pergunta: depois de trocar de assunto, as anteriores ficam na tela e não são reenviadas
      const historico = trocasDoAssunto(trocas, assunto)
      if (!chave) r = { ok: false, erro: 'chave_recusada' }
      else if (assunto === 'agenda') {
        // na Agenda a resposta também pode trazer propostas; o mapa dos identificadores curtos vale só para esta resposta
        const entrada = entradaDe(ctx)
        const { texto: contexto, mapa } = contextoDaAgenda(entrada, situacoesAgenda())
        const bruto = await perguntarNaAgenda(contexto, pergunta, historico, mapa.areas, chave, { sinal: controle.signal })
        if (!bruto.ok) r = bruto
        else {
          const lido = lerAjustesAgenda(bruto.dados, mapa, entrada.events, (await lerUltimaAreaAgenda(ctx.db).catch(() => null)) ?? 'trabalho')
          r = lido.texto ? { ok: true, texto: lido.texto, cortada: lido.cortada } : { ok: false, erro: 'indisponivel' }
          propostas = lido.propostas
          aviso = lido.aviso
        }
      } else if (assunto === 'hoje') {
        // no Hoje a resposta pode trazer água, meta do dia e peso; o mapa dos identificadores curtos vale só para esta resposta
        const { texto: contexto, mapa } = contextoDoHoje(entradaDe(ctx), situacoesHoje())
        const bruto = await perguntarNoHoje(contexto, pergunta, historico, chave, { sinal: controle.signal })
        if (!bruto.ok) r = bruto
        else {
          const lido = lerAjustesHoje(bruto.dados, mapa)
          r = lido.texto ? { ok: true, texto: lido.texto, cortada: lido.cortada } : { ok: false, erro: 'indisponivel' }
          propostas = lido.propostas
          aviso = lido.aviso
        }
      } else if (assunto !== 'bolso') r = await perguntar(textoDoContexto(assunto, entradaDe(ctx)), pergunta, historico, chave, { sinal: controle.signal })
      else {
        // só no Bolso a resposta pode trazer propostas (RN309). O mapa dos identificadores curtos vale só para esta resposta (RN317)
        const entrada = entradaDe(ctx)
        const { texto: contexto, mapa } = contextoDoBolso(entrada, situacoes())
        const bruto = await perguntarNoBolso(contexto, pergunta, historico, chave, { sinal: controle.signal })
        if (!bruto.ok) r = bruto
        else {
          const lido = lerAjustes(bruto.dados, mapa, entrada.bolso)
          r = lido.texto ? { ok: true, texto: lido.texto, cortada: lido.cortada } : { ok: false, erro: 'indisponivel' }
          propostas = lido.propostas
          aviso = lido.aviso
        }
      }
    } catch {
      r = { ok: false, erro: 'indisponivel' }
    }
    clearTimeout(relogio)
    if (emCurso.current !== controle) return // cancelada ou folha fechada: a resposta é descartada
    emCurso.current = null
    setDemorando(false)
    setPendente(null)
    if (!r.ok) {
      // a pergunta volta para o campo e nada entra na conversa (RN280)
      setTexto(pergunta)
      setErro(MENSAGEM_ERRO_CONVERSA[r.erro])
      if (r.erro === 'chave_recusada') {
        await marcarChaveIa(ctx.db, 'recusada').catch(() => undefined)
        await ctx.recarregar().catch(() => undefined)
      }
      return
    }
    // cada proposta conferida vira um cartão embaixo do texto; nada é gravado aqui (RN311)
    const nasceu = new Date().getTime()
    const novos = propostas.map((proposta): CartaoDaConversa => ({ id: proximoCartao.current++, proposta, estado: 'pendente', nota: '', desfazer: null, nasceu }))
    if (novos.length) setCartoes((l) => [...l, ...novos])
    setItens((l) => [...l, { tipo: 'voce', texto: pergunta }, { tipo: 'ia', texto: r.texto, cortada: r.cortada, aviso, cartoes: novos.map((c) => c.id) }])
    setTrocas((l) => [...l, { pergunta, resposta: r.texto, assunto }])
  }

  const mudarCartao = (id: number, mudanca: Partial<CartaoDaConversa>) => setCartoes((l) => l.map((c) => (c.id === id ? { ...c, ...mudanca } : c)))

  /**
   * "Confirmar" (RN312, RN314, RN322): grava esta proposta, e só ela, pelas mesmas funções da tela, que releem o alvo e validam de novo
   * dentro da transação, com o `hoje` do toque. O que não passa vira "Vencida", sem gravar; nunca existe "aplicar mesmo assim".
   */
  async function confirmar(c: CartaoDaConversa, pesoConferido = false) {
    const p = c.proposta
    if (c.estado !== 'pendente' || p.invalida || travados.current.has(c.id)) return
    if (new Date().getTime() - c.nasceu <ESPERA_DO_CONFIRMAR_MS) return // toque que vinha para outro botão: não grava
    // peso fora da faixa de 3 kg, recalculado no toque: a mesma segunda confirmação do check-in, sem gravar até "Confirmar peso"
    // a proposta é conferida antes: vencida nunca abre a conferência de peso, e segue para virar "Vencida" no confirmarNoHoje
    if (ehPropostaHoje(p) && !pesoConferido) {
      const passo = passoDoConfirmarHoje(p, atualDoHoje(), false)
      if (passo.passo === 'conferir_peso') return setPesoEmConferencia({ id: c.id, kg: passo.kg, ultimoKg: passo.ultimoKg })
    }
    travados.current.add(c.id)
    mudarCartao(c.id, { estado: 'salvando', nota: '' })
    let vencida: MotivoVencida | null
    let desfazer: CartaoDaConversa['desfazer'] = null
    if (ehPropostaAgenda(p)) return confirmarNaAgenda(c, p)
    if (ehPropostaHoje(p)) return confirmarNoHoje(c, p)
    try {
      const hoje = diaLogico(new Date())
      const conferida = conferirProposta(p, { expenses: ctx.dados.expenses, bolso: ctx.dados.config.bolso, hoje })
      vencida = conferida.ok ? null : conferida.motivo
      if (vencida === null && (p.acao === 'lancar_gasto' || p.acao === 'editar_gasto' || p.acao === 'apagar_gasto')) {
        const r = p.acao === 'lancar_gasto' ? await lancarGasto(ctx.db, p.campos, hoje)
          : p.acao === 'editar_gasto' ? await editarGasto(ctx.db, p.antes, p.campos, hoje) : await apagarGasto(ctx.db, p.antes, hoje)
        if (r.estado === 'ok') desfazer = () => desfazerGasto(ctx.db, r.antes, r.depois)
        else vencida = r.estado === 'sumiu' ? 'sumiu' : r.estado === 'fora' ? 'dia_fora_da_janela' : 'mudou'
      } else if (vencida === null && (p.acao === 'criar_meta' || p.acao === 'editar_meta' || p.acao === 'encerrar_meta')) {
        const r = p.acao === 'criar_meta' ? await criarMeta(ctx.db, p.campos)
          : p.acao === 'editar_meta' ? await editarMeta(ctx.db, p.antes, p.campos) : await encerrarMeta(ctx.db, p.antes)
        if (r.estado === 'ok') desfazer = () => desfazerMeta(ctx.db, r.desfazer)
        else vencida = r.estado === 'sumiu' || r.estado === 'sem_orcamento' ? 'sumiu' : r.estado === 'limite' ? 'limite_metas' : r.estado === 'invalido' ? 'nome_repetido' : 'mudou'
      }
    } catch {
      // falhou ao gravar: nada mudou, o cartão continua pendente e pode ser tentado de novo
      travados.current.delete(c.id)
      mudarCartao(c.id, { estado: 'pendente', nota: TEXTO_AJUSTE.falhaAoSalvar })
      return
    }
    // o banco já respondeu: o cartão fecha aqui e segue travado. Reler a tela é à parte, e a falha dela não reabre o "Confirmar"
    mudarCartao(c.id, vencida === null ? { estado: 'feito', nota: '', desfazer } : { estado: 'vencida', nota: textoDaVencida(p, vencida) })
    await ctx.recarregar().catch(() => undefined)
  }

  /**
   * "Confirmar" na Agenda: confere o alvo com os eventos de agora e grava pelas mesmas funções da tela, que conferem o carimbo dentro da
   * transação (`esperado`). Série inteira nunca é gravada aqui: só um evento avulso ou um dia de série.
   */
  async function confirmarNaAgenda(c: CartaoDaConversa, p: PropostaAgenda) {
    let vencida: ReturnType<typeof textoDaVencidaAgenda> | null = null
    let desfazer: CartaoDaConversa['desfazer'] = null
    try {
      const conferida = conferirPropostaAgenda(p, { events: ctx.dados.events, hoje: localDe(new Date()).dia })
      if (!conferida.ok) vencida = textoDaVencidaAgenda(p, conferida.motivo)
      else {
        const { esperado } = conferida
        let r: ResultadoEvento
        if (p.acao === 'criar_evento') r = await salvarEvento(ctx.db, crypto.randomUUID(), p.campos, null)
        else if (p.acao === 'editar_evento') r = await salvarEvento(ctx.db, p.antes.id, p.campos, p.antes, esperado)
        else if (p.acao === 'apagar_evento') r = await apagarEvento(ctx.db, p.antes.id, esperado)
        else if (p.acao === 'mover_ocorrencia') r = await salvarExcecao(ctx.db, p.antes.id, p.oc.chave, p.x, esperado)
        else r = await apagarOcorrencia(ctx.db, p.antes.id, p.oc.chave, esperado)
        if (r.estado === 'ok') desfazer = () => desfazerEvento(ctx.db, r.antes, r.depois)
        else vencida = textoDaVencidaAgenda(p, r.estado === 'apagado' ? 'sumiu' : r.estado)
      }
    } catch {
      travados.current.delete(c.id)
      mudarCartao(c.id, { estado: 'pendente', nota: TEXTO_AGENDA.falhaAoSalvar })
      return
    }
    mudarCartao(c.id, vencida === null ? { estado: 'feito', nota: '', desfazer } : { estado: 'vencida', nota: vencida })
    await ctx.recarregar().catch(() => undefined)
  }

  /** Registros de agora para conferir uma proposta do Hoje, com o dia lógico do toque. */
  const atualDoHoje = () => {
    const d = ctx.dados
    return { hoje: diaLogico(new Date()), water_logs: d.water_logs, goals: d.goals, weights: d.weights, pesos: pesosPorDia(d) }
  }

  /**
   * "Confirmar" no Hoje: confere o dia e o registro com os dados de agora e grava pelas funções do banco, que conferem o carimbo dentro da
   * transação (`esperado`) e recalculam o XP. Água é sempre acréscimo; a meta é definida, nunca alternada.
   */
  async function confirmarNoHoje(c: CartaoDaConversa, p: PropostaHoje) {
    let vencida: string | null = null
    let desfazer: CartaoDaConversa['desfazer'] = null
    try {
      const conferida = conferirPropostaHoje(p, atualDoHoje())
      if (!conferida.ok) vencida = textoDaVencidaHoje(p, conferida.motivo)
      else if (p.acao === 'registrar_agua') {
        const r = await somarAgua(ctx.db, p.dia, p.acrescimoMl, p.esperado)
        if (r.estado === 'ok') desfazer = () => desfazerAgua(ctx.db, r.antes, r.depois)
        else vencida = r.estado === 'invalido' ? textoDoInvalidoHoje(p) : textoDaVencidaHoje(p, 'mudou')
      } else if (p.acao === 'registrar_peso') {
        const r = await registrarPeso(ctx.db, p.dia, p.kg, p.esperado, p.esperadoAtalhos)
        if (r.estado === 'ok') desfazer = () => desfazerPeso(ctx.db, r.antes, r.depois)
        else vencida = r.estado === 'invalido' ? textoDoInvalidoHoje(p) : textoDaVencidaHoje(p, 'mudou')
      } else {
        const r = await definirMetaDoDia(ctx.db, p.meta.id, p.acao === 'marcar_meta', p.meta.updated_at)
        if (r.estado === 'ok') desfazer = () => desfazerMetaDoDia(ctx.db, r.antes ?? p.meta, r.depois)
        else vencida = textoDaVencidaHoje(p, r.estado === 'mudou' && r.atual === null ? 'sumiu' : 'mudou')
      }
    } catch {
      travados.current.delete(c.id)
      mudarCartao(c.id, { estado: 'pendente', nota: TEXTO_HOJE.falhaAoSalvar })
      return
    }
    mudarCartao(c.id, vencida === null ? { estado: 'feito', nota: '', desfazer } : { estado: 'vencida', nota: vencida })
    await ctx.recarregar().catch(() => undefined)
  }

  /** "Desfazer" (RN316): o mesmo desfazer da tela, disponível enquanto a folha estiver aberta. Não sobrescreve o que mudou depois. */
  async function desfazer(c: CartaoDaConversa) {
    const acao = c.desfazer
    if (c.estado !== 'feito' || !acao || desfazendo.current.has(c.id)) return
    // virou o dia: o desfazer do Hoje trava, para não mexer no dia anterior por aqui
    const travado = ehPropostaHoje(c.proposta) ? desfazerTravadoHoje(c.proposta, diaLogico(new Date())) : null
    if (travado) return mudarCartao(c.id, { desfazer: null, nota: travado })
    desfazendo.current.add(c.id)
    mudarCartao(c.id, { desfazer: null, nota: '' })
    let ok: boolean
    try {
      ok = await acao()
    } catch {
      // falhou ao desfazer: nada mudou, o botão volta e pode ser tentado de novo
      desfazendo.current.delete(c.id)
      mudarCartao(c.id, { desfazer: acao, nota: 'Não consegui desfazer. Tente de novo.' })
      return
    }
    // desfeito ou recusado, o botão não volta: a trava fica. A falha ao reler a tela não devolve o "Desfazer"
    const p = c.proposta
    mudarCartao(c.id, ok ? { estado: 'desfeito' } : {
      nota: ehPropostaAgenda(p) ? TEXTO_DESFAZER_RECUSADO_AGENDA : ehPropostaHoje(p) ? textoDoDesfazerRecusadoHoje(p) : textoDoDesfazerRecusado(p),
    })
    await ctx.recarregar().catch(() => undefined)
  }

  function cancelar() {
    emCurso.current?.abort()
    emCurso.current = null
    setDemorando(false)
    if (pendente) setTexto(pendente)
    setPendente(null)
  }

  function trocar(a: Assunto) {
    if (a === assunto || pensando) return
    setAssunto(a)
    setErro(null)
    // o histórico reenviado zera aqui: `trocasDoAssunto` só deixa ir o que foi perguntado no assunto marcado, e `trocas` segue contando o teto
    // com a conversa em andamento, a troca deixa uma linha; duas trocas seguidas ficam com a última
    if (itens.length) setItens([...(ultimo.tipo === 'assunto' ? itens.slice(0, -1) : itens), { tipo: 'assunto', texto: `Assunto: ${NOME_ASSUNTO[a]}` }])
    // sem o aceite novo, o resumo do Bolso nem é montado para mostrar
    if (vendo !== null) setVendo(a === 'bolso' && perguntarBolsoAceito === null ? null : oQueVai(a))
  }

  function recomecar() {
    setItens([])
    setCartoes([])
    setTrocas([])
    setTexto('')
    setErro(null)
  }

  async function aceitar(soDoBolso = false) {
    if (aceitando) return
    setAceitando(true)
    try {
      await (soDoBolso ? aceitarPerguntarBolso : aceitarPerguntar)(ctx.db)
      await ctx.recarregar()
    } catch {
      ctx.avisar('Não consegui guardar o aceite. Tente de novo.', 'erro')
    } finally {
      setAceitando(false)
    }
  }

  const conversa = itens.flatMap((m, i) => (m.tipo === 'assunto'
    ? [<p key={i} className="pergdiv">{m.texto}</p>]
    : [
      <div key={i} className={`pergmsg ${m.tipo}`}>
        <b>{m.tipo === 'voce' ? 'Você' : 'IA'}</b>
        {/* texto puro: nada da resposta é interpretado como HTML, marcação ou link (RN283) */}
        <p>{m.texto}</p>
        {m.cortada && <small>A resposta foi cortada.</small>}
        {m.aviso && <small>{m.aviso}</small>}
      </div>,
      ...cartoes.filter((c) => m.cartoes?.includes(c.id)).map((c) => (
        <CartaoProposta key={`c${c.id}`} ctx={ctx} c={c} aoConfirmar={() => void confirmar(c)} aoDescartar={() => mudarCartao(c.id, { estado: 'descartada', nota: '' })}
          aoDesfazer={() => void desfazer(c)} />
      )),
    ]))

  return (
    <div className="perg">
      <button type="button" className="ghost pergx" onClick={aoFechar}>Fechar</button>
      <div className="segctl pergass" role="group" aria-label="Assunto">
        {ASSUNTOS.map((a) => (
          <button key={a} type="button" aria-pressed={a === assunto} disabled={pensando || semChave || !aceito} onClick={() => trocar(a)}>{NOME_ASSUNTO[a]}</button>
        ))}
      </div>

      {semChave ? (
        <>
          <div className="perglog" ref={log} role="log" aria-label="Conversa">{conversa}</div>
          <div className="pergoff">
            <p role="status"><Icone nome="alert" />{estado === 'sem_chave' ? 'Perguntar está desligado. Cole a chave em Ajustes.' : MENSAGEM_ERRO_CONVERSA.chave_recusada}</p>
            <button type="button" className="cta" onClick={() => { aoFechar(); ctx.irPara('ajustes') }}>Abrir Ajustes</button>
          </div>
        </>
      ) : !aceito ? (
        <>
          <div className="pergaviso">
            <h4>O que vai para a IA</h4>
            <AvisoPerguntar />
          </div>
          <div className="acoes">
            <button type="button" className="cta" disabled={aceitando} onClick={() => void aceitar()}>Entendi, pode perguntar</button>
            <button type="button" className="btn2" onClick={aoFechar}>Agora não</button>
          </div>
        </>
      ) : faltaAceiteBolso ? (
        <>
          {itens.length > 0 && <div className="perglog" ref={log} role="log" aria-label="Conversa">{conversa}</div>}
          <div className="pergaviso">
            <h4>O que mudou no Perguntar</h4>
            <AvisoPerguntarBolso />
          </div>
          <div className="acoes">
            <button type="button" className="cta" disabled={aceitando} onClick={() => void aceitar(true)}>Entendi</button>
            {/* sem o aceite, o Bolso fica sem campo e nenhuma chamada sai nele; os outros assuntos seguem funcionando */}
            <button type="button" className="btn2" onClick={() => trocar('hoje')}>Agora não</button>
          </div>
        </>
      ) : vendo !== null ? (
        <div className="pergver">
          <h4>O que vai agora: {NOME_ASSUNTO[assunto]}</h4>
          <p className="fnota">Este é o resumo exato que acompanha a pergunta. Vão também as últimas {LIMITES_CONVERSA.trocas} trocas feitas neste assunto e a instrução fixa do app. Mostrar isto não faz nenhuma chamada.</p>
          <pre tabIndex={0} aria-label={`Resumo enviado no assunto ${NOME_ASSUNTO[assunto]}`}>{vendo}</pre>
          <button type="button" className="btn2" onClick={() => setVendo(null)}>Voltar para a conversa</button>
        </div>
      ) : (
        <>
          <div className="perglog" ref={log} role="log" aria-live="polite" aria-label="Conversa">
            {itens.length === 0 && !pensando && (
              <div className="pergvazio"><span><Icone nome="chat" /></span><b>Pergunte sobre {NOME_ASSUNTO[assunto]}.</b>{assunto === 'bolso'
                ? 'A IA lê um resumo dos seus registros, responde e pode propor ajustes em gastos e metas. Nada muda sem o seu toque em Confirmar.'
                : assunto === 'agenda'
                  ? 'A IA lê seus eventos, responde e pode propor criar, mudar ou apagar um evento, ou mudar um dia de uma série. Nada muda sem o seu toque em Confirmar.'
                  : assunto === 'hoje'
                    ? 'A IA lê o seu dia, responde e pode propor somar água, marcar ou desmarcar uma meta e registrar o peso. Nada muda sem o seu toque em Confirmar.'
                    : 'A IA lê um resumo dos seus registros e responde. Ela não altera nada.'}</div>
            )}
            {conversa}
            {pendente !== null && <div className="pergmsg voce"><b>Você</b><p>{pendente}</p></div>}
            {mostraSugestoes && (
              <div className="pergsug" role="group" aria-label={`Sugestões de pergunta sobre ${NOME_ASSUNTO[assunto]}`}>
                {SUGESTOES_CONVERSA[assunto].map((s) => (
                  <button key={s} type="button" disabled={!livre} onClick={() => void enviar(s)}><Icone nome="chat" />{s}</button>
                ))}
                {/* exemplo de ajuste: só preenche o campo, não envia */}
                {sugestaoDeAjuste && (
                  <button type="button" disabled={!livre} onClick={() => { setTexto(sugestaoDeAjuste); campo.current?.focus() }}>
                    <Icone nome="chat" />{sugestaoDeAjuste}
                  </button>
                )}
              </div>
            )}
          </div>
          <div role="status" aria-live="polite">
            {pensando && (
              <p className="fnota pergpensa"><span className="gira" />{demorando ? 'Está demorando.' : 'Pensando...'}
                {demorando && <button type="button" className="ghost" onClick={cancelar}>Cancelar</button>}
              </p>
            )}
          </div>
          {erro && online && (
            <div className="ferr pergerro" role="alert">
              <p className="err">{erro}</p>
              <button type="button" className="ghost" disabled={!livre || !tamanho || longa} onClick={() => void enviar(texto)}>Tente de novo</button>
            </div>
          )}
          {cheia ? (
            <div className="perglim" role="status">
              <p>Esta conversa ficou longa. Feche e abra de novo para continuar.</p>
              <button type="button" className="btn2" onClick={recomecar}>Começar outra conversa</button>
            </div>
          ) : (
            <>
              <div className="pergcampo">
                <label htmlFor={id} className="sr">Sua pergunta</label>
                <textarea id={id} ref={campo} rows={1} value={texto} placeholder="Sua pergunta" disabled={!online} readOnly={pensando || ouvindo}
                  enterKeyHint="send" aria-describedby={`${id}-nota`} aria-invalid={longa ? true : undefined} data-foco={ehLargo() ? '' : undefined}
                  onChange={(e) => { setTexto(e.target.value); setErro(null); gravador.limparAvisos() }}
                  onKeyDown={(e) => {
                    // Enter envia; Shift e Enter quebram a linha (RN281)
                    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                    e.preventDefault()
                    void enviar(texto)
                  }} />
                <BotaoMic g={gravador} desativado={pensando} />
                <button type="button" className="fbtn" disabled={!livre || !tamanho || longa} onClick={() => void enviar(texto)}>Enviar</button>
              </div>
              <PainelGravador g={gravador} />
              <div id={`${id}-nota`}>
                {!online ? <p className="fnota alerta" role="status"><Icone nome="alert" />Sem internet. Perguntar precisa de conexão.</p>
                  : longa ? <p className="fnota over" role="alert">{tamanho} de {LIMITES_CONVERSA.pergunta}. Encurte a pergunta.</p> : null}
              </div>
            </>
          )}
          <div className="pergpe">
            <p className="fnota">
              <span className="sp">Um resumo dos seus dados deste assunto vai para a IA do Google.</span>
              <button type="button" className="ghost" onClick={() => setVendo(oQueVai(assunto))}>Ver o que vai</button>
            </p>
            {assunto !== 'semana' && <p className="fnota">A IA propõe; só o seu toque em Confirmar grava.</p>}
            <p className="fnota">Os totais vêm do app. Outras contas são da IA: confira. A conversa some ao fechar.</p>
          </div>
        </>
      )}
      <ConfirmarPeso kg={pesoEmConferencia?.kg ?? null} ultimoKg={pesoEmConferencia?.ultimoKg ?? null} idTitulo={`${id}-peso`}
        aoFechar={() => setPesoEmConferencia(null)} aoCorrigir={() => setPesoEmConferencia(null)}
        aoConfirmar={() => {
          const alvo = pesoEmConferencia && cartoes.find((x) => x.id === pesoEmConferencia.id)
          setPesoEmConferencia(null)
          if (alvo) void confirmar(alvo, true)
        }} />
    </div>
  )
}

/**
 * Folha "Perguntar" (RN266 a RN288, RN309 a RN328): conversa com a IA sobre os próprios registros. Na Semana é só leitura.
 * No Bolso, na Agenda e no Hoje a IA pode propor ajustes, e as únicas gravações da folha são os aceites dos avisos e o "Confirmar" e o "Desfazer"
 * de um cartão, pelas funções da tela. `assunto` nulo é a folha fechada. `falada` é a frase do botão de falar, enviada ao abrir.
 */
export function Conversar({ ctx, assunto, falada = null, aoFechar }: { ctx: Ctx; assunto: Assunto | null; falada?: string | null; aoFechar: () => void }) {
  return (
    <Dialogo aberto={assunto !== null} aoFechar={aoFechar} titulo="Perguntar">
      {assunto && <Folha ctx={ctx} inicial={assunto} falada={falada} aoFechar={aoFechar} />}
    </Dialogo>
  )
}
