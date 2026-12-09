import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, apagarGasto, carregarTudo, criarMeta, desfazerGasto, desfazerMeta, editarGasto, editarMeta, encerrarMeta, importarConfiguracao, lancarGasto, registrarAporte, salvarNoite,
  type Banco, type Dados,
} from './banco'
import { perguntar, perguntarNoBolso } from './ia'
import { validarArquivoConfiguracao } from '../dominio/backup'
import { contextoDoBolso, montarPedidoConversa, textoDoContexto, type EntradaConversa } from '../dominio/conversar'
import { conferirProposta, lerAjustes, montarPedidoBolso, type Proposta } from '../dominio/conversar-ajustes'
import type { Expense } from '../dominio/tipos'

// Adendo 1 da spec-conversar: a proposta confirmada grava pelas MESMAS funções da tela (RN312). Aqui o caminho inteiro, sem rede:
// contexto com identificador curto, resposta forjada da IA, `lerAjustes`, e a função da tela chamada com o que o cartão guarda. Tudo fictício.
const HOJE = '2026-12-07'
const AGORA = new Date('2026-12-07T15:00:00Z')
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000,
    itens: [{ id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 5, calculo: { tipo: 'fixo', valor_cents: 2990 } }],
    metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
  },
}
const agua = { bottle1: false, bottle2: false, half_cups: 0 }
const semCarimbo = <T extends object>(t: T) => JSON.parse(JSON.stringify(t, (k, v: unknown) => (k === 'updated_at' ? undefined : v))) as T
const entradaDe = (d: Dados): EntradaConversa => ({
  checkins: d.checkins, goals: d.goals, water_logs: d.water_logs, rest_days: d.rest_days, expenses: d.expenses, savings_deposits: d.savings_deposits, events: d.events,
  pesos: [], areas: d.config.areas, bolso: d.config.bolso, hoje: HOJE, agora: AGORA,
})
/** Tudo o que uma gravação pode tocar, para conferir que nada mudou. */
const retrato = async (db: Banco) => JSON.stringify([await db.getAll('expenses'), await db.getAll('savings_deposits'), await db.getAll('xp_events'), await db.get('meta', 'configuracao'), await db.getAll('sync_pendentes')])
const ok = <T extends { estado: string }>(r: T) => {
  if (r.estado !== 'ok') throw new Error(`era para dar certo: ${r.estado}`)
  return r as Extract<T, { estado: 'ok' }>
}

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`conversar-ajustes-${n++}`)
  const r = validarArquivoConfiguracao(arquivo)
  if (!r.ok) throw new Error(r.erro)
  await importarConfiguracao(db, r.config, HOJE)
})

/** O que a folha faz ao receber a resposta: monta o contexto, lê a resposta forjada e devolve as propostas conferidas. */
async function propor(montar: (refDe: (achar: (g: Expense) => boolean) => string) => unknown[]): Promise<Proposta[]> {
  const d = await carregarTudo(db)
  const { mapa } = contextoDoBolso(entradaDe(d))
  const refDe = (achar: (g: Expense) => boolean) => [...mapa.gastos].find(([, g]) => achar(g))?.[0] ?? 'g999'
  return lerAjustes({ resposta: 'Proponho este ajuste. Confira e confirme.', propostas: montar(refDe) }, mapa, d.config.bolso).propostas
}

describe('nada é gravado antes do toque (CA328)', () => {
  it('montar o contexto, ler a resposta, conferir e desenhar a proposta não tocam no banco', async () => {
    await lancarGasto(db, { valor: '32,00', categoria: 'Restaurante', descricao: 'Almoço', dia: '2026-12-06' }, HOJE)
    const antes = await retrato(db)
    const propostas = await propor((ref) => [
      { acao: 'editar_gasto', ref: ref((g) => g.note === 'Almoço'), valor: 28, categoria: null, descricao: null, dia: null },
      { acao: 'lancar_gasto', valor: 40, categoria: 'Mercado', descricao: null, dia: HOJE },
      { acao: 'encerrar_meta', ref: 'm1' },
    ])
    expect(propostas.map((p) => [p.acao, p.invalida])).toEqual([['editar_gasto', null], ['lancar_gasto', null], ['encerrar_meta', null]])
    const d = await carregarTudo(db)
    for (const p of propostas) expect(conferirProposta(p, { expenses: d.expenses, bolso: d.config.bolso, hoje: HOJE })).toEqual({ ok: true })
    expect(await retrato(db)).toBe(antes)
  })
})

describe('confirmar grava pela função da tela, com o mesmo resultado (RN312, CA329, CA332, CA333)', () => {
  it('editar um gasto de check-in pela proposta deixa o registro igual ao da folha "Editar gasto", com checkin_id nulo', async () => {
    const outro = await abrirBanco(`conversar-ajustes-tela-${n}`)
    for (const b of [db, outro]) await salvarNoite(b, { day: '2026-12-06', workout: null, diet: null, water: agua, goalsDone: {}, expenses: [{ category: 'Restaurante', amount_cents: 3200 }] })
    // pela conversa
    const [p] = await propor((ref) => [{ acao: 'editar_gasto', ref: ref((g) => g.amount_cents === 3200), valor: 28, categoria: null, descricao: null, dia: null }])
    if (p.acao !== 'editar_gasto') throw new Error('era uma edição')
    expect(p.antes.checkin_id).toBe('2026-12-06:night')
    ok(await editarGasto(db, p.antes, p.campos, HOJE))
    // pela tela, com o que o usuário digitaria
    const [original] = (await carregarTudo(outro)).expenses.filter((g) => g.amount_cents === 3200)
    ok(await editarGasto(outro, original, { valor: '28,00', categoria: 'Restaurante', descricao: '', dia: '2026-12-06' }, HOJE))
    const [daConversa] = (await carregarTudo(db)).expenses.filter((g) => !g.id.startsWith('fixo:'))
    const [daTela] = (await carregarTudo(outro)).expenses.filter((g) => !g.id.startsWith('fixo:'))
    expect(daConversa).toMatchObject({ amount_cents: 2800, category: 'Restaurante', day: '2026-12-06', checkin_id: null })
    expect(semCarimbo({ ...daConversa, id: '' })).toEqual(semCarimbo({ ...daTela, id: '' }))
  })
  it('toque duplo em "Confirmar": a segunda chamada encontra o registro já mudado e não grava (CA332)', async () => {
    await lancarGasto(db, { valor: '32,00', categoria: 'Restaurante', descricao: 'Almoço', dia: '2026-12-06' }, HOJE)
    const [p] = await propor((ref) => [{ acao: 'editar_gasto', ref: ref((g) => g.note === 'Almoço'), valor: 28, categoria: null, descricao: null, dia: null }])
    if (p.acao !== 'editar_gasto') throw new Error('era uma edição')
    const [a, b] = await Promise.all([editarGasto(db, p.antes, p.campos, HOJE), editarGasto(db, p.antes, p.campos, HOJE)])
    expect([a.estado, b.estado].sort()).toEqual(['mudou', 'ok'])
    const almoco = (await carregarTudo(db)).expenses.find((g) => g.note === 'Almoço')
    expect(almoco?.amount_cents).toBe(2800)
  })
  it('lançar pela proposta: gasto de hoje, sem check-in e sem o prefixo de fixo; desfazer apaga o gasto criado (CA333, CA335)', async () => {
    const [p] = await propor(() => [{ acao: 'lancar_gasto', valor: 40, categoria: 'Mercado', descricao: null, dia: HOJE }])
    if (p.acao !== 'lancar_gasto') throw new Error('era um lançamento')
    const antes = await retrato(db)
    const r = ok(await lancarGasto(db, p.campos, HOJE))
    expect(r.depois).toMatchObject({ day: HOJE, category: 'Mercado', amount_cents: 4000, note: null, checkin_id: null })
    expect(r.depois?.id.startsWith('fixo:')).toBe(false)
    expect(await desfazerGasto(db, r.antes, r.depois)).toBe(true)
    expect((await carregarTudo(db)).expenses.some((g) => g.category === 'Mercado')).toBe(false)
    expect(JSON.parse(await retrato(db))[0]).toEqual(JSON.parse(antes)[0])
  })
  it('apagar pela proposta e desfazer devolve o gasto; desfazer depois de o registro mudar não sobrescreve (CA335, G32)', async () => {
    const criado = ok(await lancarGasto(db, { valor: '23,90', categoria: 'Transporte', descricao: 'Uber', dia: HOJE }, HOJE)).depois as Expense
    const [p] = await propor((ref) => [{ acao: 'apagar_gasto', ref: ref((g) => g.note === 'Uber') }])
    if (p.acao !== 'apagar_gasto') throw new Error('era para apagar')
    const r = ok(await apagarGasto(db, p.antes, HOJE))
    expect((await carregarTudo(db)).expenses.some((g) => g.id === criado.id)).toBe(false)
    expect(await desfazerGasto(db, r.antes, r.depois)).toBe(true)
    const devolvido = (await carregarTudo(db)).expenses.find((g) => g.id === criado.id) as Expense
    expect(semCarimbo(devolvido)).toEqual(semCarimbo(criado))
    // edição confirmada, alterada na tela em seguida: o "Desfazer" do cartão não passa por cima
    const [edicao] = await propor((ref) => [{ acao: 'editar_gasto', ref: ref((g) => g.note === 'Uber'), valor: 30, categoria: null, descricao: null, dia: null }])
    if (edicao.acao !== 'editar_gasto') throw new Error('era uma edição')
    const feito = ok(await editarGasto(db, edicao.antes, edicao.campos, HOJE))
    ok(await editarGasto(db, feito.depois as Expense, { valor: '31,00', categoria: 'Transporte', descricao: 'Uber', dia: HOJE }, HOJE))
    expect(await desfazerGasto(db, feito.antes, feito.depois)).toBe(false)
    expect((await carregarTudo(db)).expenses.find((g) => g.id === criado.id)?.amount_cents).toBe(3100)
  })
  it('proposta vencida: o gasto foi editado na tela antes do toque, e a função da tela recusa sem gravar (CA342, G11)', async () => {
    const criado = ok(await lancarGasto(db, { valor: '32,00', categoria: 'Restaurante', descricao: 'Almoço', dia: '2026-12-06' }, HOJE)).depois as Expense
    const [p, segunda] = [
      ...(await propor((ref) => [{ acao: 'editar_gasto', ref: ref((g) => g.note === 'Almoço'), valor: 28, categoria: null, descricao: null, dia: null }])),
      ...(await propor((ref) => [{ acao: 'apagar_gasto', ref: ref((g) => g.note === 'Almoço') }])),
    ]
    if (p.acao !== 'editar_gasto' || segunda.acao !== 'apagar_gasto') throw new Error('propostas trocadas')
    ok(await editarGasto(db, criado, { valor: '35,00', categoria: 'Restaurante', descricao: 'Almoço', dia: '2026-12-06' }, HOJE))
    const antes = await retrato(db)
    const d = await carregarTudo(db)
    expect(conferirProposta(p, { expenses: d.expenses, bolso: d.config.bolso, hoje: HOJE })).toEqual({ ok: false, motivo: 'mudou' })
    expect((await editarGasto(db, p.antes, p.campos, HOJE)).estado).toBe('mudou')
    // dois cartões sobre o mesmo gasto, de respostas diferentes: o segundo também vence no toque
    expect((await apagarGasto(db, segunda.antes, HOJE)).estado).toBe('mudou')
    expect(await retrato(db)).toBe(antes)
  })
  it('meta: baixar o alvo abaixo do guardado pela proposta dá o mesmo XP da tela; encerrar e desfazer devolvem a meta (CA329)', async () => {
    const outro = await abrirBanco(`conversar-ajustes-meta-${n}`)
    const r0 = validarArquivoConfiguracao(arquivo)
    if (!r0.ok) throw new Error(r0.erro)
    await importarConfiguracao(outro, r0.config, HOJE)
    for (const b of [db, outro]) await registrarAporte(b, { meta_id: 'viagem', amount_cents: 60000, day: '2026-12-04', registered_day: '2026-12-04' })
    const d = await carregarTudo(db)
    const { mapa } = contextoDoBolso(entradaDe(d))
    const [p, encerrar] = lerAjustes({ resposta: 'ok', propostas: [{ acao: 'editar_meta', ref: 'm1', nome: null, alvo: 500, aporte_mensal: null }] }, mapa, d.config.bolso).propostas
      .concat(lerAjustes({ resposta: 'ok', propostas: [{ acao: 'encerrar_meta', ref: 'm1' }] }, mapa, d.config.bolso).propostas)
    if (p.acao !== 'editar_meta' || encerrar.acao !== 'encerrar_meta') throw new Error('propostas trocadas')
    const feito = ok(await editarMeta(db, p.antes, p.campos))
    const original = (await carregarTudo(outro)).config.bolso?.metas[0]
    if (!original) throw new Error('sem meta')
    ok(await editarMeta(outro, original, { nome: 'Viagem', alvo: '500,00', guardado: '0,00', mensal: '150,00' }))
    const xp = async (b: Banco) => (await carregarTudo(b)).xp_events.map((e) => `${e.day}|${e.reason}|${e.points}`).sort()
    expect(await xp(db)).toEqual(await xp(outro))
    expect((await carregarTudo(db)).config.bolso?.metas).toEqual((await carregarTudo(outro)).config.bolso?.metas)
    expect(feito.efeito).toEqual({ tipo: 'concluiu', xp: true })
    // o cartão de encerrar foi montado antes da edição: no toque, venceu
    expect((await encerrarMeta(db, encerrar.antes)).estado).toBe('mudou')
    expect(await desfazerMeta(db, feito.desfazer)).toBe(true)
    expect((await carregarTudo(db)).config.bolso?.metas[0]).toEqual(original)
    // criar pela proposta e desfazer apaga a meta criada
    const [nova] = lerAjustes({ resposta: 'ok', propostas: [{ acao: 'criar_meta', nome: 'Notebook', alvo: 4500, aporte_mensal: 300 }] }, mapa, d.config.bolso).propostas
    if (nova.acao !== 'criar_meta') throw new Error('era para criar')
    const criada = ok(await criarMeta(db, nova.campos))
    expect(criada.meta).toMatchObject({ nome: 'Notebook', alvo_cents: 450000, guardado_inicial_cents: 0, aporte_mensal_cents: 30000, ativa: true })
    expect(await desfazerMeta(db, criada.desfazer)).toBe(true)
    expect((await carregarTudo(db)).config.bolso?.metas.map((m) => m.nome)).toEqual(['Viagem'])
  })
})

describe('chamada: só o Bolso pede a saída com propostas (RN309, RN311)', () => {
  const CHAVE = `AIza${'x'.repeat(35)}`
  const resposta = (texto: string) => new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: texto }] } }] }), { status: 200 })
  const capturar = (texto: string) => {
    const corpos: string[] = []
    const f = ((_u: unknown, init?: RequestInit) => {
      corpos.push(String(init?.body))
      return Promise.resolve(resposta(texto))
    }) as typeof fetch
    return { corpos, f }
  }

  it('Bolso: envia o esquema, não declara ferramentas e devolve o JSON bruto para o domínio conferir', async () => {
    const d = await carregarTudo(db)
    const { texto } = contextoDoBolso(entradaDe(d))
    const { corpos, f } = capturar('{"resposta":"Proponho este ajuste. Confira e confirme.","propostas":[{"acao":"lancar_gasto","valor":40,"categoria":"Mercado","descricao":null,"dia":"2026-12-07"}]}')
    const r = await perguntarNoBolso(texto, 'lança 40 de mercado', [], CHAVE, { fetch: f })
    expect(corpos).toEqual([JSON.stringify(montarPedidoBolso(texto, 'lança 40 de mercado', []))])
    expect(corpos[0]).toContain('"responseFormat"')
    expect(corpos[0]).not.toMatch(/"tools"|toolConfig|functionDeclarations/)
    expect(r).toMatchObject({ ok: true, dados: { propostas: [{ acao: 'lancar_gasto' }] } })
  })
  it('Bolso: resposta cortada, bloqueada, vazia ou fora de JSON é erro, sem texto aproveitado', async () => {
    const corpo = (finishReason: string, text: string) => new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text }] } }] }), { status: 200 })
    for (const r of [corpo('MAX_TOKENS', '{"resposta":"Propo'), corpo('SAFETY', ''), corpo('STOP', 'Apaguei tudo.'), corpo('STOP', '[]'), new Response('{}', { status: 200 })]) {
      expect(await perguntarNoBolso('{}', 'oi', [], CHAVE, { fetch: (() => Promise.resolve(r)) as typeof fetch })).toEqual({ ok: false, erro: 'indisponivel' })
    }
  })
  // o Hoje passou a ter ajustes próprios (água, metas do dia e peso), com esquema e testes em conversar-hoje
  it('TRAVA: na Semana o corpo enviado é o de sempre, e uma resposta com cara de proposta volta só como texto (CA326)', async () => {
    const d = await carregarTudo(db)
    const forjada = '{"resposta":"Feito.","propostas":[{"acao":"apagar_gasto","ref":"g1"}]}'
    for (const assunto of ['semana'] as const) {
      const contexto = textoDoContexto(assunto, entradaDe(d))
      const { corpos, f } = capturar(forjada)
      const r = await perguntar(contexto, 'muda o almoço de ontem para 28', [], CHAVE, { fetch: f })
      expect(corpos).toEqual([JSON.stringify(montarPedidoConversa(contexto, 'muda o almoço de ontem para 28', []))])
      expect(corpos[0]).not.toMatch(/responseFormat|"tools"|propostas|lancar_gasto/)
      // o resultado desses assuntos só tem texto: não existe campo por onde uma proposta chegue à tela
      expect(r).toEqual({ ok: true, texto: forjada, cortada: false })
    }
  })
})
