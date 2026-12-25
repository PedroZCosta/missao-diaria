// Falar e Perguntar: as chamadas de rede à IA, pelo mesmo caminho. POST direto do navegador para a API do Gemini (generateContent), com a chave do próprio usuário.
// Uma chamada por toque, sem reenvio automático (RN76), cortada aos 15 s no Falar (RN77) e aos 20 s no Perguntar. Nada daqui escreve no console:
// frase, pergunta, contexto, resposta e chave não podem aparecer em log, aviso ou texto de erro (RN69).
import { LIMITES_CONVERSA, limparResposta, MODELO_CONVERSA, montarPedidoConversa, type Troca } from '../dominio/conversar'
import { montarPedidoAgenda } from '../dominio/conversar-agenda'
import { montarPedidoBolso } from '../dominio/conversar-ajustes'
import { montarPedidoHoje } from '../dominio/conversar-hoje'
import { lerEstimativa, montarPedidoEstimativa, type Estimativa, type MotivoRecusaEstimativa } from '../dominio/dieta/estimar-ia'
import { validarChave, type ErroIa } from '../dominio/falar'
import { LIMITES, MODELO_IA, montarPedido, PEDIDO_DE_TESTE, type ContextoFalar, type TelaFalar } from '../dominio/falar-prompts'
import { LIMITES_AUDIO, lerTranscricao, montarPedidoTranscricao, type Transcricao } from '../dominio/transcrever'
import type { EstadoChave } from './banco'

// A chave vai no cabeçalho x-goog-api-key, nunca na URL: endereço fica em histórico e em log de servidor.
const urlDoModelo = (modelo: string) => `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`

export type RespostaIa = { ok: true; dados: unknown } | { ok: false; erro: ErroIa }
/** Resposta do Perguntar: texto já limpo, pronto para a tela. `cortada`: o serviço parou por tamanho ou o texto passou do teto. */
export type RespostaConversa = { ok: true; texto: string; cortada: boolean } | { ok: false; erro: ErroIa }
export interface OpcoesIa { fetch?: typeof fetch; sinal?: AbortSignal; tempoMs?: number }

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)

/**
 * Tipo do erro pelo status HTTP e pelo corpo `{ error: { code, message, status, details } }`. O texto do serviço nunca é repassado à tela.
 * Chave inválida chega como 400 (motivo API_KEY_INVALID), não como 401; 403 é chave bloqueada, vazada ou projeto restrito.
 */
export function classificarErro(status: number, corpo: unknown): ErroIa {
  const erro = ehObj(corpo) && ehObj(corpo.error) ? corpo.error : {}
  const mensagem = typeof erro.message === 'string' ? erro.message : ''
  const detalhes = Array.isArray(erro.details) ? erro.details : []
  const daChave = detalhes.some((d) => ehObj(d) && typeof d.reason === 'string' && d.reason.startsWith('API_KEY_')) || /^API key (not valid|expired)/i.test(mensagem)
  if (status === 401 || status === 403 || (status === 400 && daChave)) return 'chave_recusada'
  if (status === 402 || status === 429) return 'limite'
  // nível gratuito indisponível para o projeto ou a região: só segue com faturamento ativo
  if (status === 400 && erro.status === 'FAILED_PRECONDITION') return 'limite'
  return 'indisponivel'
}

/**
 * Extrai o JSON da resposta. Só `STOP` segue: resposta cortada (MAX_TOKENS), bloqueio de segurança (SAFETY e afins) e
 * pedido bloqueado (sem candidato, só `promptFeedback`) viram erro. Partes de raciocínio (`thought`) ficam de fora.
 */
export function lerResposta(corpo: unknown): RespostaIa {
  const ruim: RespostaIa = { ok: false, erro: 'indisponivel' }
  const candidato = ehObj(corpo) && Array.isArray(corpo.candidates) ? (corpo.candidates[0] as unknown) : null
  if (!ehObj(candidato) || candidato.finishReason !== 'STOP' || !ehObj(candidato.content) || !Array.isArray(candidato.content.parts)) return ruim
  const texto = candidato.content.parts.map((p) => (ehObj(p) && p.thought !== true && typeof p.text === 'string' ? p.text : '')).join('')
  if (!texto.trim()) return ruim
  try {
    const dados: unknown = JSON.parse(texto)
    return ehObj(dados) ? { ok: true, dados } : ruim
  } catch {
    return ruim
  }
}

/**
 * Texto livre da resposta do Perguntar, pela mesma porta: sem candidato ou bloqueada vira erro, e raciocínio (`thought`) fica de fora.
 * Parada por tamanho (MAX_TOKENS) com texto é mostrada como veio, marcada como cortada (RN280); sem texto, é erro.
 */
export function lerTexto(corpo: unknown): RespostaConversa {
  const ruim: RespostaConversa = { ok: false, erro: 'indisponivel' }
  const candidato = ehObj(corpo) && Array.isArray(corpo.candidates) ? (corpo.candidates[0] as unknown) : null
  if (!ehObj(candidato) || (candidato.finishReason !== 'STOP' && candidato.finishReason !== 'MAX_TOKENS')) return ruim
  if (!ehObj(candidato.content) || !Array.isArray(candidato.content.parts)) return ruim
  const bruto = candidato.content.parts.map((p) => (ehObj(p) && p.thought !== true && typeof p.text === 'string' ? p.text : '')).join('')
  const { texto, cortada } = limparResposta(bruto)
  return texto ? { ok: true, texto, cortada: cortada || candidato.finishReason === 'MAX_TOKENS' } : ruim
}

async function enviar(corpo: object, chave: string, op: OpcoesIa = {}, modelo: string = MODELO_IA): Promise<{ ok: true; corpo: unknown } | { ok: false; erro: ErroIa }> {
  if (op.sinal?.aborted) return { ok: false, erro: 'cancelado' }
  // chave fora do formato (a do provedor anterior, guardada no aparelho) nem sai daqui: não vai para outro serviço
  if (!validarChave(chave).ok) return { ok: false, erro: 'chave_recusada' }
  const controle = new AbortController()
  let estourou = false
  const relogio = setTimeout(() => {
    estourou = true
    controle.abort()
  }, op.tempoMs ?? LIMITES.tempoMs)
  const aoCancelar = () => controle.abort()
  op.sinal?.addEventListener('abort', aoCancelar)
  try {
    const r = await (op.fetch ?? fetch)(urlDoModelo(modelo), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': chave,
      },
      body: JSON.stringify(corpo),
      signal: controle.signal,
      cache: 'no-store',
    })
    const json: unknown = await r.json().catch(() => null)
    return r.ok ? { ok: true, corpo: json } : { ok: false, erro: classificarErro(r.status, json) }
  } catch {
    // falha de rede e bloqueio de CORS chegam iguais (TypeError), sem como distinguir
    return { ok: false, erro: estourou ? 'tempo' : op.sinal?.aborted ? 'cancelado' : 'sem_rede' }
  } finally {
    clearTimeout(relogio)
    op.sinal?.removeEventListener('abort', aoCancelar)
  }
}

/** Interpreta uma frase. Devolve o JSON bruto da IA, ainda não confiável: a validação é de dominio/falar. */
export async function entender(tela: TelaFalar, frase: string, contexto: ContextoFalar, chave: string, op?: OpcoesIa): Promise<RespostaIa> {
  const r = await enviar(montarPedido(tela, frase, contexto), chave, op)
  return r.ok ? lerResposta(r.corpo) : r
}

/**
 * Perguntar: uma pergunta sobre os registros, com o contexto do assunto (o texto de `textoDoContexto`, o mesmo de "Ver o que vai") e as
 * trocas anteriores da conversa. Só leitura: o pedido não declara ferramentas e a resposta é só texto.
 */
export async function perguntar(contexto: string, pergunta: string, historico: readonly Troca[], chave: string, op: OpcoesIa = {}): Promise<RespostaConversa> {
  const r = await enviar(montarPedidoConversa(contexto, pergunta, historico), chave, { ...op, tempoMs: op.tempoMs ?? LIMITES_CONVERSA.tempoMs }, MODELO_CONVERSA)
  return r.ok ? lerTexto(r.corpo) : r
}

/**
 * Perguntar no assunto Bolso (Adendo 1): a resposta vem presa ao esquema `{ resposta, propostas }` e é lida por `lerResposta`, como no
 * Falar. Devolve o JSON bruto, ainda não confiável: quem confere é `lerAjustes`, em dominio/conversar-ajustes. O pedido continua sem
 * ferramentas, e daqui nada grava. Resposta cortada por tamanho, bloqueada ou fora de JSON é erro `indisponivel`.
 */
export async function perguntarNoBolso(contexto: string, pergunta: string, historico: readonly Troca[], chave: string, op: OpcoesIa = {}): Promise<RespostaIa> {
  const r = await enviar(montarPedidoBolso(contexto, pergunta, historico), chave, { ...op, tempoMs: op.tempoMs ?? LIMITES_CONVERSA.tempoMs }, MODELO_CONVERSA)
  return r.ok ? lerResposta(r.corpo) : r
}

/**
 * Perguntar no assunto Agenda: igual ao Bolso, com a instrução e o esquema da Agenda (`areas` são os identificadores que a proposta pode
 * usar). Devolve o JSON bruto, ainda não confiável: quem confere é `lerAjustesAgenda`, em dominio/conversar-agenda. Daqui nada grava.
 */
export async function perguntarNaAgenda(contexto: string, pergunta: string, historico: readonly Troca[], areas: readonly string[], chave: string, op: OpcoesIa = {}): Promise<RespostaIa> {
  const r = await enviar(montarPedidoAgenda(contexto, pergunta, historico, areas), chave, { ...op, tempoMs: op.tempoMs ?? LIMITES_CONVERSA.tempoMs }, MODELO_CONVERSA)
  return r.ok ? lerResposta(r.corpo) : r
}

/**
 * Perguntar no assunto Hoje: igual ao Bolso, com a instrução e o esquema do Hoje (água, metas do dia e peso). Devolve o JSON bruto,
 * ainda não confiável: quem confere é `lerAjustesHoje`, em dominio/conversar-hoje. Daqui nada grava.
 */
export async function perguntarNoHoje(contexto: string, pergunta: string, historico: readonly Troca[], chave: string, op: OpcoesIa = {}): Promise<RespostaIa> {
  const r = await enviar(montarPedidoHoje(contexto, pergunta, historico), chave, { ...op, tempoMs: op.tempoMs ?? LIMITES_CONVERSA.tempoMs }, MODELO_CONVERSA)
  return r.ok ? lerResposta(r.corpo) : r
}

/**
 * Primeira das duas chamadas do áudio: só o áudio (base64) e uma instrução fixa saem do aparelho, e volta o texto, que só preenche o
 * campo. Nada é reenviado sozinho (RN76). O áudio não passa por log nem por texto de erro.
 */
export async function transcrever(audioBase64: string, mime: string, chave: string, op: OpcoesIa = {}): Promise<Transcricao> {
  const r = await enviar(montarPedidoTranscricao(audioBase64, mime), chave, { ...op, tempoMs: op.tempoMs ?? LIMITES_AUDIO.tempoMs }, MODELO_CONVERSA)
  if (!r.ok) return r
  const lido = lerResposta(r.corpo)
  return lido.ok ? lerTranscricao(lido.dados) : lido
}

/** Estimativa de um alimento: ou os valores já conferidos, ou o erro da chamada, ou a recusa da conferência. */
export type RespostaEstimativa = { ok: true; estimativa: Estimativa } | { ok: false; erro: ErroIa } | { ok: false; recusa: MotivoRecusaEstimativa }

/**
 * Dieta, "Estimar com IA": só o texto digitado do alimento sai do aparelho (montarPedidoEstimativa). Uma chamada por toque,
 * cortada aos 15 s como o Falar. A resposta passa por `lerEstimativa` aqui mesmo; daqui nada grava.
 */
export async function estimarAlimento(texto: string, chave: string, op: OpcoesIa = {}): Promise<RespostaEstimativa> {
  const r = await enviar(montarPedidoEstimativa(texto), chave, op)
  if (!r.ok) return r
  const lido = lerResposta(r.corpo)
  if (!lido.ok) return { ok: false, recusa: 'formato' }
  const e = lerEstimativa(lido.dados)
  return e.ok ? e : { ok: false, recusa: e.motivo }
}

/** Teste da chave (RN65): passou vira "ativa"; o serviço recusou vira "recusada"; sem rede, tempo ou limite fica "não testada". */
export async function testarChave(chave: string, op?: OpcoesIa): Promise<{ estado: EstadoChave; erro?: ErroIa }> {
  const r = await enviar(PEDIDO_DE_TESTE, chave, op)
  if (r.ok) return { estado: 'ativa' }
  return { estado: r.erro === 'chave_recusada' ? 'recusada' : 'nao_testada', erro: r.erro }
}
