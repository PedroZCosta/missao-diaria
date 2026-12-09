import { describe, expect, it, vi } from 'vitest'
import { classificarErro, entender, lerResposta, lerTexto, perguntar, perguntarNaAgenda, testarChave, transcrever } from './ia'
import { montarPedidoAgenda } from '../dominio/conversar-agenda'
import { montarPedidoTranscricao } from '../dominio/transcrever'

// Nenhuma chamada real: o fetch é sempre falso. A chave é fictícia.
const CHAVE = 'chave-ficticia-de-teste-0001'
const HOJE = '2026-12-07'
const SAIDA = { peso_kg: 79, sono_horas: null, energia: null, metas: [], ressalvas: [], nao_entendido: null }

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })
/** Resposta do generateContent: um candidato com as partes de texto e o motivo de parada. */
const sucesso = (saida: unknown = SAIDA, fim = 'STOP') => resposta(200, {
  candidates: [{ content: { role: 'model', parts: [{ text: typeof saida === 'string' ? saida : JSON.stringify(saida) }] }, finishReason: fim, index: 0 }],
  usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }, modelVersion: 'gemini-3.5-flash-lite',
})
/** Erro no formato do Google: código HTTP, mensagem, status em maiúsculas e, às vezes, o motivo em `details`. */
const erroApi = (code: number, status: string, message = 'erro', reason?: string) => resposta(code, {
  error: { code, message, status, ...(reason ? { details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] } : {}) },
})
const CHAVE_INVALIDA = ['INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID'] as const
const falso = (r: () => Response | Promise<Response>) => vi.fn<typeof fetch>(async () => r())
const manha = (f: typeof fetch, extra = {}) => entender('manha', 'pesei 79', { hoje: HOJE }, CHAVE, { fetch: f, ...extra })

describe('chamada à IA', () => {
  it('um POST só no generateContent, com a chave apenas no cabeçalho x-goog-api-key, nunca na URL nem no corpo (CA102, RN69)', async () => {
    const f = falso(() => sucesso())
    expect(await manha(f)).toEqual({ ok: true, dados: SAIDA })
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': CHAVE })
    const corpo = String(init?.body)
    expect(corpo).not.toContain(CHAVE)
    expect(corpo).toContain('pesei 79')
  })
  it('junta as partes de texto e ignora a parte de raciocínio', () => {
    const partes = [{ text: 'pensando', thought: true }, { text: '{"a":' }, { text: '1}' }]
    expect(lerResposta({ candidates: [{ content: { parts: partes }, finishReason: 'STOP' }] })).toEqual({ ok: true, dados: { a: 1 } })
  })
  it('bloqueio de segurança, resposta cortada, texto que não é JSON e resposta vazia viram erro, sem aplicar nada (CA129)', async () => {
    const ruim = { ok: false, erro: 'indisponivel' }
    for (const fim of ['SAFETY', 'PROHIBITED_CONTENT', 'RECITATION', 'MAX_TOKENS', 'OTHER']) expect(await manha(falso(() => sucesso(SAIDA, fim)))).toEqual(ruim)
    expect(await manha(falso(() => sucesso('isto não é JSON')))).toEqual(ruim)
    expect(await manha(falso(() => sucesso('[1, 2]')))).toEqual(ruim)
    expect(await manha(falso(() => sucesso('')))).toEqual(ruim)
    // pedido bloqueado: nenhum candidato, só o motivo em promptFeedback
    expect(await manha(falso(() => resposta(200, { promptFeedback: { blockReason: 'SAFETY' } })))).toEqual(ruim)
    expect(await manha(falso(() => resposta(200, { candidates: [] })))).toEqual(ruim)
    expect(await manha(falso(() => resposta(200, { candidates: [{ finishReason: 'STOP' }] })))).toEqual(ruim)
    expect(await manha(falso(() => resposta(200, { candidates: [{ content: { parts: [{ text: 'só raciocínio', thought: true }] }, finishReason: 'STOP' }] })))).toEqual(ruim)
    expect(await manha(falso(() => new Response('<html>', { status: 200 })))).toEqual(ruim)
  })
  it('erros da API por tipo (seção 7.6)', () => {
    const corpo = (status: string, message = 'erro', reason?: string) => ({ error: { code: 0, message, status, details: reason ? [{ reason }] : [] } })
    expect(classificarErro(400, corpo(...CHAVE_INVALIDA))).toBe('chave_recusada')
    expect(classificarErro(400, corpo('INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.'))).toBe('chave_recusada')
    expect(classificarErro(400, corpo('INVALID_ARGUMENT', 'API key expired. Please renew the API key.', 'API_KEY_EXPIRED'))).toBe('chave_recusada')
    expect(classificarErro(401, corpo('UNAUTHENTICATED'))).toBe('chave_recusada')
    expect(classificarErro(403, corpo('PERMISSION_DENIED'))).toBe('chave_recusada')
    expect(classificarErro(400, corpo('INVALID_ARGUMENT', 'outro'))).toBe('indisponivel')
    expect(classificarErro(400, corpo('FAILED_PRECONDITION', 'Gemini API free tier is not available in your country.'))).toBe('limite')
    expect(classificarErro(402, null)).toBe('limite')
    expect(classificarErro(429, corpo('RESOURCE_EXHAUSTED'))).toBe('limite')
    for (const s of [404, 499, 500, 503, 504]) expect(classificarErro(s, 'lixo')).toBe('indisponivel')
  })
  it('depois de um erro não há nova tentativa sozinha: cada chamada nasce de um toque (CA111, RN76)', async () => {
    const f = falso(() => erroApi(503, 'UNAVAILABLE'))
    expect(await manha(f)).toEqual({ ok: false, erro: 'indisponivel' })
    expect(f).toHaveBeenCalledTimes(1)
    const limite = falso(() => erroApi(429, 'RESOURCE_EXHAUSTED'))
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
    const r = await manha(falso(() => erroApi(400, 'INVALID_ARGUMENT', `API key not valid: ${CHAVE}`, 'API_KEY_INVALID')))
    expect(JSON.stringify(r)).toBe('{"ok":false,"erro":"chave_recusada"}')
  })
})

describe('teste da chave (RN65)', () => {
  it('o pedido de teste não leva nenhum dado do usuário', async () => {
    const f = falso(() => sucesso('ok', 'MAX_TOKENS'))
    expect(await testarChave(CHAVE, { fetch: f })).toEqual({ estado: 'ativa' })
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'teste' }] }], generationConfig: { maxOutputTokens: 16, thinkingConfig: { thinkingLevel: 'minimal' } },
    })
  })
  it('recusada pelo serviço, e não testada sem rede ou no tempo limite (CA94 a CA96)', async () => {
    expect(await testarChave(CHAVE, { fetch: falso(() => erroApi(400, ...CHAVE_INVALIDA)) })).toEqual({ estado: 'recusada', erro: 'chave_recusada' })
    expect(await testarChave(CHAVE, { fetch: vi.fn<typeof fetch>(async () => { throw new TypeError('rede') }) })).toEqual({ estado: 'nao_testada', erro: 'sem_rede' })
    expect(await testarChave(CHAVE, { fetch: falso(() => erroApi(503, 'UNAVAILABLE')) })).toEqual({ estado: 'nao_testada', erro: 'indisponivel' })
  })
  it('chave do provedor anterior, ainda guardada no aparelho, é recusada sem nenhuma chamada', async () => {
    const f = falso(() => sucesso())
    const antiga = 'sk-ant-ficticia-0000000000000000'
    expect(await testarChave(antiga, { fetch: f })).toEqual({ estado: 'recusada', erro: 'chave_recusada' })
    expect(await entender('manha', 'pesei 79', { hoje: HOJE }, antiga, { fetch: f })).toEqual({ ok: false, erro: 'chave_recusada' })
    expect(f).not.toHaveBeenCalled()
  })
})

describe('Perguntar: chamada e leitura do texto (RN280, RN282, RN283)', () => {
  const CONTEXTO = '{"v":1,"assunto":"semana","dados":{}}'
  const pergunta = (f: typeof fetch, extra = {}) => perguntar(CONTEXTO, 'como foi meu sono?', [{ pergunta: 'oi', resposta: 'olá' }], CHAVE, { fetch: f, ...extra })
  it('um POST só, no mesmo caminho do Falar, com a chave apenas no cabeçalho e sem ferramentas', async () => {
    const f = falso(() => sucesso('A média foi de 7 h.'))
    expect(await pergunta(f)).toEqual({ ok: true, texto: 'A média foi de 7 h.', cortada: false })
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(init?.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': CHAVE })
    expect(init?.cache).toBe('no-store')
    const corpo = String(init?.body)
    expect(corpo).not.toContain(CHAVE)
    expect(corpo).not.toMatch(/tools|functionDeclarations/)
    const lido = JSON.parse(corpo)
    expect(lido.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model', 'user'])
    expect(lido.contents[0].parts[0].text).toContain(`<dados>\n${CONTEXTO}\n</dados>`)
    expect(lido.contents[2].parts[0].text).toBe('<pergunta>\ncomo foi meu sono?\n</pergunta>')
  })
  it('junta as partes de texto, ignora o raciocínio e devolve o texto como veio, sem interpretar marcação (CA292)', () => {
    const partes = [{ text: 'pensando', thought: true }, { text: '<b>oi</b> <script>alert(1)</script> ' }, { text: 'https://exemplo.com' }]
    expect(lerTexto({ candidates: [{ content: { parts: partes }, finishReason: 'STOP' }] })).toEqual({ ok: true, texto: '<b>oi</b> <script>alert(1)</script> [link]', cortada: false })
  })
  it('resposta interrompida por tamanho é mostrada e marcada como cortada; sem texto, é erro (CA289)', async () => {
    expect(await pergunta(falso(() => sucesso('Nos últimos 14 dias', 'MAX_TOKENS')))).toEqual({ ok: true, texto: 'Nos últimos 14 dias', cortada: true })
    expect(await pergunta(falso(() => sucesso('', 'MAX_TOKENS')))).toEqual({ ok: false, erro: 'indisponivel' })
    const longa = await pergunta(falso(() => sucesso('a'.repeat(2000))))
    expect(longa.ok && longa.cortada && longa.texto.length).toBe(1203)
  })
  it('bloqueio, resposta vazia ou ilegível viram "indisponível" (CA289)', async () => {
    const ruim = { ok: false, erro: 'indisponivel' }
    for (const fim of ['SAFETY', 'PROHIBITED_CONTENT', 'RECITATION', 'SPII', 'OTHER']) expect(await pergunta(falso(() => sucesso('texto', fim)))).toEqual(ruim)
    expect(await pergunta(falso(() => sucesso('   ')))).toEqual(ruim)
    expect(await pergunta(falso(() => resposta(200, { promptFeedback: { blockReason: 'SAFETY' } })))).toEqual(ruim)
    expect(await pergunta(falso(() => resposta(200, { candidates: [{ content: { parts: [{ text: 'só raciocínio', thought: true }] }, finishReason: 'STOP' }] })))).toEqual(ruim)
    expect(await pergunta(falso(() => new Response('<html>', { status: 200 })))).toEqual(ruim)
  })
  it('erros da chamada usam os mesmos tipos do Falar, sem nova tentativa sozinha', async () => {
    const limite = falso(() => erroApi(429, 'RESOURCE_EXHAUSTED'))
    expect(await pergunta(limite)).toEqual({ ok: false, erro: 'limite' })
    expect(limite).toHaveBeenCalledTimes(1)
    expect(await pergunta(falso(() => erroApi(400, ...CHAVE_INVALIDA)))).toEqual({ ok: false, erro: 'chave_recusada' })
    expect(await pergunta(vi.fn<typeof fetch>(async () => { throw new TypeError('Failed to fetch') }))).toEqual({ ok: false, erro: 'sem_rede' })
  })
  it('corta no tempo limite e cancela pelo sinal, sem chamar com o sinal já abortado (CA291)', async () => {
    const pendurado = () => vi.fn<typeof fetch>((_url, init) => new Promise((_ok, falha) => {
      init?.signal?.addEventListener('abort', () => falha(new DOMException('abortado', 'AbortError')))
    }))
    expect(await pergunta(pendurado(), { tempoMs: 20 })).toEqual({ ok: false, erro: 'tempo' })
    const controle = new AbortController()
    const pedido = pergunta(pendurado(), { sinal: controle.signal })
    controle.abort()
    expect(await pedido).toEqual({ ok: false, erro: 'cancelado' })
    const f = falso(() => sucesso('oi'))
    expect(await pergunta(f, { sinal: controle.signal })).toEqual({ ok: false, erro: 'cancelado' })
    expect(f).not.toHaveBeenCalled()
  })
})

describe('Agenda e áudio: as chamadas novas pelo mesmo caminho', () => {
  it('perguntarNaAgenda manda o pedido da Agenda, com as áreas do aparelho no esquema, e devolve o JSON ainda não confiável', async () => {
    const saida = { resposta: 'Preparei.', propostas: [{ acao: 'apagar_evento', ref: 'e2' }] }
    const f = falso(() => sucesso(saida))
    expect(await perguntarNaAgenda('{"v":1}', 'apaga o dentista', [], ['treino', 'minha-ab12cd34'], CHAVE, { fetch: f })).toEqual({ ok: true, dados: saida })
    const [, init] = f.mock.calls[0]
    expect(String(init?.body)).toBe(JSON.stringify(montarPedidoAgenda('{"v":1}', 'apaga o dentista', [], ['treino', 'minha-ab12cd34'])))
    expect(init?.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': CHAVE })
    expect(await perguntarNaAgenda('{}', 'x', [], [], CHAVE, { fetch: falso(() => sucesso('não é json')) })).toEqual({ ok: false, erro: 'indisponivel' })
  })
  it('transcrever manda só o áudio e a instrução fixa, e devolve o texto para o campo', async () => {
    const f = falso(() => sucesso({ texto: 'Muda o dentista para amanhã.', situacao: 'ok' }))
    expect(await transcrever('QUJD', 'audio/webm', CHAVE, { fetch: f })).toEqual({ ok: true, texto: 'Muda o dentista para amanhã.', cortada: false })
    const [url, init] = f.mock.calls[0]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(String(init?.body)).toBe(JSON.stringify(montarPedidoTranscricao('QUJD', 'audio/webm')))
    expect(String(init?.body)).not.toContain(CHAVE)
  })
  it('transcrição: sem fala, sem rede, chave recusada e tempo viram erro, sem nova tentativa sozinha', async () => {
    expect(await transcrever('QUJD', 'audio/webm', CHAVE, { fetch: falso(() => sucesso({ texto: '', situacao: 'sem_fala' })) })).toEqual({ ok: false, erro: 'sem_fala' })
    const semRede = vi.fn<typeof fetch>(async () => { throw new TypeError('Failed to fetch') })
    expect(await transcrever('QUJD', 'audio/webm', CHAVE, { fetch: semRede })).toEqual({ ok: false, erro: 'sem_rede' })
    expect(semRede).toHaveBeenCalledTimes(1)
    expect(await transcrever('QUJD', 'audio/webm', CHAVE, { fetch: falso(() => erroApi(400, ...CHAVE_INVALIDA)) })).toEqual({ ok: false, erro: 'chave_recusada' })
    const pendurado = vi.fn<typeof fetch>((_url, init) => new Promise((_ok, falha) => {
      init?.signal?.addEventListener('abort', () => falha(new DOMException('abortado', 'AbortError')))
    }))
    expect(await transcrever('QUJD', 'audio/webm', CHAVE, { fetch: pendurado, tempoMs: 20 })).toEqual({ ok: false, erro: 'tempo' })
  })
})
