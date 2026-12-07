// Falar: a única chamada de rede do app. POST direto do navegador para a API Messages, com a chave do próprio usuário.
// Uma chamada por toque, sem reenvio automático (RN76), cortada aos 15 s (RN77). Nada daqui escreve no console:
// frase, resposta e chave não podem aparecer em log, aviso ou texto de erro (RN69).
import type { ErroIa } from '../dominio/falar'
import { LIMITES, montarPedido, PEDIDO_DE_TESTE, type ContextoFalar, type TelaFalar } from '../dominio/falar-prompts'
import type { EstadoChave } from './banco'

const URL_IA = 'https://api.anthropic.com/v1/messages'
const VERSAO_API = '2026-10-21'

export type RespostaIa = { ok: true; dados: unknown } | { ok: false; erro: ErroIa }
export interface OpcoesIa { fetch?: typeof fetch; sinal?: AbortSignal; tempoMs?: number }

type Reg = Record<string, unknown>
const ehObj = (x: unknown): x is Reg => typeof x === 'object' && x !== null && !Array.isArray(x)

/** Tipo do erro pelo status e pelo corpo do erro da API. O texto do serviço nunca é repassado à tela. */
export function classificarErro(status: number, corpo: unknown): ErroIa {
  const erro = ehObj(corpo) && ehObj(corpo.error) ? corpo.error : {}
  const mensagem = typeof erro.message === 'string' ? erro.message : ''
  if (status === 401) return mensagem.startsWith('CORS requests are not allowed') ? 'navegador_bloqueado' : 'chave_recusada'
  if (status === 403) return 'chave_recusada'
  if (status === 402 || status === 429) return 'limite'
  if (status === 400 && mensagem.startsWith('You have reached your specified')) return 'limite'
  return 'indisponivel'
}

/** Extrai o JSON da resposta: só `end_turn` segue; o bloco é achado pelo tipo, porque pode haver blocos de raciocínio antes. */
export function lerResposta(corpo: unknown): RespostaIa {
  if (!ehObj(corpo) || corpo.stop_reason !== 'end_turn' || !Array.isArray(corpo.content)) return { ok: false, erro: 'indisponivel' }
  const bloco = corpo.content.find((b) => ehObj(b) && b.type === 'text' && typeof b.text === 'string') as { text: string } | undefined
  if (!bloco) return { ok: false, erro: 'indisponivel' }
  try {
    const dados: unknown = JSON.parse(bloco.text)
    return ehObj(dados) ? { ok: true, dados } : { ok: false, erro: 'indisponivel' }
  } catch {
    return { ok: false, erro: 'indisponivel' }
  }
}

async function enviar(corpo: object, chave: string, op: OpcoesIa = {}): Promise<{ ok: true; corpo: unknown } | { ok: false; erro: ErroIa }> {
  if (op.sinal?.aborted) return { ok: false, erro: 'cancelado' }
  const controle = new AbortController()
  let estourou = false
  const relogio = setTimeout(() => {
    estourou = true
    controle.abort()
  }, op.tempoMs ?? LIMITES.tempoMs)
  const aoCancelar = () => controle.abort()
  op.sinal?.addEventListener('abort', aoCancelar)
  try {
    const r = await (op.fetch ?? fetch)(URL_IA, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': chave,
        'anthropic-version': VERSAO_API,
        'anthropic-dangerous-direct-browser-access': 'true',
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

/** Teste da chave (RN65): passou vira "ativa"; o serviço recusou vira "recusada"; sem rede, tempo ou limite fica "não testada". */
export async function testarChave(chave: string, op?: OpcoesIa): Promise<{ estado: EstadoChave; erro?: ErroIa }> {
  const r = await enviar(PEDIDO_DE_TESTE, chave, op)
  if (r.ok) return { estado: 'ativa' }
  return { estado: r.erro === 'chave_recusada' || r.erro === 'navegador_bloqueado' ? 'recusada' : 'nao_testada', erro: r.erro }
}
