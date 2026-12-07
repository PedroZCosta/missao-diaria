import { describe, expect, it, vi } from 'vitest'
import { classificarErro, entender, lerResposta, testarChave } from './ia'

// Nenhuma chamada real: o fetch é sempre falso. A chave é fictícia.
const CHAVE = 'chave-ficticia-de-teste-0001'
const HOJE = '2026-12-07'
const SAIDA = { peso_kg: 79, sono_horas: null, energia: null, metas: [], ressalvas: [], nao_entendido: null }

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })
/** Resposta da API como o modelo devolve: um bloco de raciocínio vazio antes do texto com o JSON. */
const sucesso = (saida: unknown = SAIDA, stop = 'end_turn') => resposta(200, {
  type: 'message', stop_reason: stop,
  content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: typeof saida === 'string' ? saida : JSON.stringify(saida) }],
})
const erroApi = (status: number, type: string, message = 'erro') => resposta(status, { type: 'error', error: { type, message }, request_id: 'req_ficticio' })
const falso = (r: () => Response | Promise<Response>) => vi.fn<typeof fetch>(async () => r())
const manha = (f: typeof fetch, extra = {}) => entender('manha', 'pesei 79', { hoje: HOJE }, CHAVE, { fetch: f, ...extra })

describe('chamada à IA', () => {
  it('um POST só, com os cabeçalhos do acesso direto do navegador e a chave apenas no cabeçalho (CA102, RN69)', async () => {
    const f = falso(() => sucesso())
    expect(await manha(f)).toEqual({ ok: true, dados: SAIDA })
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({
      'content-type': 'application/json', 'x-api-key': CHAVE, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true',
    })
    const corpo = String(init?.body)
    expect(corpo).not.toContain(CHAVE)
    expect(corpo).toContain('pesei 79')
    expect(JSON.parse(corpo).model).toBe('claude-haiku-5-5')
  })
  it('acha o bloco de texto pelo tipo, mesmo com raciocínio antes', () => {
    expect(lerResposta({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"a":1}' }] })).toEqual({ ok: true, dados: { a: 1 } })
  })
  it('recusa, resposta cortada, texto que não é JSON e resposta sem bloco de texto viram erro, sem aplicar nada (CA129)', async () => {
    const ruim = { ok: false, erro: 'indisponivel' }
    expect(await manha(falso(() => sucesso(SAIDA, 'refusal')))).toEqual(ruim)
    expect(await manha(falso(() => sucesso(SAIDA, 'max_tokens')))).toEqual(ruim)
    expect(await manha(falso(() => sucesso('isto não é JSON')))).toEqual(ruim)
    expect(await manha(falso(() => sucesso('[1, 2]')))).toEqual(ruim)
    expect(await manha(falso(() => resposta(200, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }] })))).toEqual(ruim)
    expect(await manha(falso(() => new Response('<html>', { status: 200 })))).toEqual(ruim)
  })
  it('erros da API por tipo (seção 7.6)', () => {
    expect(classificarErro(401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } })).toBe('chave_recusada')
    expect(classificarErro(401, { error: { type: 'authentication_error', message: 'CORS requests are not allowed for this Organization' } })).toBe('navegador_bloqueado')
    expect(classificarErro(403, { error: { type: 'permission_error' } })).toBe('chave_recusada')
    expect(classificarErro(400, { error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' } })).toBe('limite')
    expect(classificarErro(400, { error: { type: 'invalid_request_error', message: 'outro' } })).toBe('indisponivel')
    expect(classificarErro(402, null)).toBe('limite')
    expect(classificarErro(429, { error: { type: 'rate_limit_error' } })).toBe('limite')
    for (const s of [404, 500, 504, 529]) expect(classificarErro(s, 'lixo')).toBe('indisponivel')
  })
  it('depois de um erro não há nova tentativa sozinha: cada chamada nasce de um toque (CA111, RN76)', async () => {
    const f = falso(() => erroApi(529, 'overloaded_error'))
    expect(await manha(f)).toEqual({ ok: false, erro: 'indisponivel' })
    expect(f).toHaveBeenCalledTimes(1)
    const limite = falso(() => erroApi(429, 'rate_limit_error'))
    expect(await manha(limite)).toEqual({ ok: false, erro: 'limite' })
    expect(limite).toHaveBeenCalledTimes(1)
  })
  it('falha de rede vira "sem rede" (CA91)', async () => {
    const f = vi.fn<typeof fetch>(async () => { throw new TypeError('Failed to fetch') })
    expect(await manha(f)).toEqual({ ok: false, erro: 'sem_rede' })
  })
  /** fetch que nunca responde e só termina quando o sinal aborta, como o do navegador. */
  const pendurado = () => vi.fn<typeof fetch>((_url, init) => new Promise((_ok, falha) => {
    init?.signal?.addEventListener('abort', () => falha(new DOMException('abortado', 'AbortError')))
  }))
  it('corta no tempo limite com o erro de tempo (CA113)', async () => {
    expect(await manha(pendurado(), { tempoMs: 20 })).toEqual({ ok: false, erro: 'tempo' })
  })
  it('cancelar aborta a chamada e a resposta é descartada (CA112, CA114)', async () => {
    const controle = new AbortController()
    const pedido = manha(pendurado(), { sinal: controle.signal })
    controle.abort()
    expect(await pedido).toEqual({ ok: false, erro: 'cancelado' })
    const f = falso(() => sucesso())
    expect(await manha(f, { sinal: controle.signal })).toEqual({ ok: false, erro: 'cancelado' })
    expect(f).not.toHaveBeenCalled()
  })
  it('nenhum resultado de erro carrega a chave nem o texto do serviço (CA101)', async () => {
    const r = await manha(falso(() => erroApi(401, 'authentication_error', `invalid x-api-key ${CHAVE}`)))
    expect(JSON.stringify(r)).toBe('{"ok":false,"erro":"chave_recusada"}')
  })
})

describe('teste da chave (RN65)', () => {
  it('o pedido de teste não leva nenhum dado do usuário', async () => {
    const f = falso(() => sucesso('ok', 'max_tokens'))
    expect(await testarChave(CHAVE, { fetch: f })).toEqual({ estado: 'ativa' })
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({
      model: 'claude-haiku-5-5', max_tokens: 16, messages: [{ role: 'user', content: 'teste' }], output_config: { effort: 'low' },
    })
  })
  it('recusada pelo serviço, e não testada sem rede ou no tempo limite (CA94 a CA96)', async () => {
    expect(await testarChave(CHAVE, { fetch: falso(() => erroApi(401, 'authentication_error')) })).toEqual({ estado: 'recusada', erro: 'chave_recusada' })
    expect(await testarChave(CHAVE, { fetch: vi.fn<typeof fetch>(async () => { throw new TypeError('rede') }) })).toEqual({ estado: 'nao_testada', erro: 'sem_rede' })
    expect(await testarChave(CHAVE, { fetch: falso(() => erroApi(529, 'overloaded_error')) })).toEqual({ estado: 'nao_testada', erro: 'indisponivel' })
  })
})
