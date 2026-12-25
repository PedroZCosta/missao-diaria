import { describe, expect, it, vi } from 'vitest'
import { estimarAlimento } from './ia'

// Nenhuma chamada real: o fetch é sempre falso. A chave é fictícia.
const CHAVE = 'chave-ficticia-de-teste-0001'
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })
const sucesso = (saida: unknown) => resposta(200, { candidates: [{ content: { role: 'model', parts: [{ text: typeof saida === 'string' ? saida : JSON.stringify(saida) }] }, finishReason: 'STOP', index: 0 }] })
const falso = (r: () => Response | Promise<Response>) => vi.fn<typeof fetch>(async () => r())
const BOA = { eh_alimento: true, nome: 'Coxinha de frango', por_100g: { kcal: 290, proteina: 10, carboidrato: 30, gordura: 14, fibra: 1.2, sodio: 500 }, porcao: { nome: '1 unidade média', gramas: 80 }, confianca: 'alta' }

describe('Estimar com IA', () => {
  it('um POST com só o texto do alimento no corpo e a chave só no cabeçalho', async () => {
    const f = falso(() => sucesso(BOA))
    const r = await estimarAlimento('coxinha de frango', CHAVE, { fetch: f })
    expect(r.ok && r.estimativa.nome).toBe('Coxinha de frango')
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toMatch(/:generateContent$/)
    expect(init?.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': CHAVE })
    const corpo = JSON.parse(String(init?.body))
    expect(String(init?.body)).not.toContain(CHAVE)
    expect(corpo.contents).toEqual([{ role: 'user', parts: [{ text: '<alimento>\ncoxinha de frango\n</alimento>' }] }])
  })
  it('resposta incoerente e não alimento viram recusa, sem valores', async () => {
    expect(await estimarAlimento('x', CHAVE, { fetch: falso(() => sucesso({ ...BOA, por_100g: { ...BOA.por_100g, kcal: 600 } })) })).toEqual({ ok: false, recusa: 'incoerente' })
    expect(await estimarAlimento('cadeira', CHAVE, { fetch: falso(() => sucesso({ eh_alimento: false, nome: null, por_100g: null, porcao: null, confianca: null })) })).toEqual({ ok: false, recusa: 'nao_alimento' })
  })
  it('JSON quebrado vira recusa de formato', async () => {
    expect(await estimarAlimento('x', CHAVE, { fetch: falso(() => sucesso('{"eh_alimento": tr')) })).toEqual({ ok: false, recusa: 'formato' })
  })
  it('sem rede, limite e tempo esgotado chegam como erro da chamada', async () => {
    expect(await estimarAlimento('x', CHAVE, { fetch: falso(() => { throw new TypeError('Failed to fetch') }) })).toEqual({ ok: false, erro: 'sem_rede' })
    expect(await estimarAlimento('x', CHAVE, { fetch: falso(() => resposta(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED' } })) })).toEqual({ ok: false, erro: 'limite' })
    const lento = vi.fn<typeof fetch>((_u, init) => new Promise((_, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('abort', 'AbortError')))))
    expect(await estimarAlimento('x', CHAVE, { fetch: lento, tempoMs: 10 })).toEqual({ ok: false, erro: 'tempo' })
  })
})
