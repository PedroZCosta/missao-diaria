import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirBanco, apagarGasto, apagarMeta, carregarTudo, criarMeta, desfazerGasto, desfazerMeta, editarGasto, editarMeta, encerrarMeta, importarConfiguracao,
  importarTabelas, lancarGasto, reabrirMeta, registrarAporte, registrarGastos, salvarConfig, salvarManha, salvarNoite, tabelasDe, VERSAO_BANCO, type Banco,
} from './banco'
import { montarBackup, validarArquivoConfiguracao, validarBackup } from '../dominio/backup'
import { resumoDoMes, type CamposGasto, type CamposMeta, type MetaPoupanca } from '../dominio/bolso'
import { CONFIG } from '../dominio/config'
import type { Personalizacao } from '../dominio/personalizacao'
import { FORMATO } from '../dominio/sync'
import type { Expense } from '../dominio/tipos'

// Adendo 1 da spec bolso-e-metas (RN289 a RN308). Tudo fictício.
const HOJE = '2026-12-07'
const arquivo = {
  app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana',
  bolso: {
    renda_mensal_cents: 300000,
    itens: [{ id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 5, calculo: { tipo: 'fixo', valor_cents: 2990 } }],
    metas: [
      { id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true },
      { id: 'notebook', nome: 'Notebook', alvo_cents: 500000, guardado_inicial_cents: 0, aporte_mensal_cents: 20000, ativa: true },
    ],
  },
}
const cfg = (a: unknown = arquivo): Personalizacao => {
  const r = validarArquivoConfiguracao(a)
  if (!r.ok) throw new Error(r.erro)
  return r.config
}
const agua = { bottle1: false, bottle2: false, half_cups: 0 }
const noite = (day: string, expenses: { category: string; amount_cents: number }[]) => ({ day, workout: null, diet: null, water: agua, goalsDone: {}, expenses })
const campos = (c: Partial<CamposGasto> = {}): CamposGasto => ({ valor: '32,00', categoria: 'Restaurante', descricao: 'Almoço', dia: '2026-12-06', ...c })
const camposMeta = (c: Partial<CamposMeta> = {}): CamposMeta => ({ nome: 'Viagem', alvo: '1.000,00', guardado: '0,00', mensal: '150,00', ...c })
const vincular = (db: Banco) => db.put('meta', { key: 'sync_user_id', value: 'usuario-ficticio-0001' })
const pendentes = async (db: Banco) => (await db.getAll('sync_pendentes')).map((p) => `${p.tabela}|${p.id}|${p.excluido ? 'lapide' : 'ok'}`)
const gastos = async (db: Banco) => (await carregarTudo(db)).expenses
const metas = async (db: Banco) => (await carregarTudo(db)).config.bolso?.metas ?? []
const meta = async (db: Banco, id: string) => (await metas(db)).find((m) => m.id === id) as MetaPoupanca
const xp = async (db: Banco) => (await carregarTudo(db)).xp_events.map((e) => `${e.day}|${e.reason}|${e.reason === 'savings_goal_done' ? e.source_id.split(':').pop() : ''}|${e.points}`).sort()
const ok = <T extends { estado: string }>(r: T) => {
  if (r.estado !== 'ok') throw new Error(`era para dar certo: ${r.estado}`)
  return r as Extract<T, { estado: 'ok' }>
}
/** Lança um gasto pelo Bolso e devolve o registro gravado. */
async function lancar(db: Banco, c: Partial<CamposGasto> = {}): Promise<Expense> {
  return ok(await lancarGasto(db, campos(c), HOJE)).depois as Expense
}

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`bolso-editar-${n++}`)
})

describe('lançar gasto com a validação da tela', () => {
  it('grava sem check-in, com pendência; inválido não grava nada', async () => {
    const g = await lancar(db)
    expect(g).toMatchObject({ day: '2026-12-06', category: 'Restaurante', amount_cents: 3200, note: 'Almoço', checkin_id: null })
    expect(await pendentes(db)).toEqual([`expenses|${g.id}|ok`])
    const r = await lancarGasto(db, campos({ valor: '0', dia: '2026-12-08' }), HOJE)
    expect(r).toEqual({ estado: 'invalido', erros: { valor: 'O valor precisa ser maior que zero.', dia: 'Escolha um dia entre 01/11 e hoje.' } })
    expect(await gastos(db)).toHaveLength(1)
  })
})

describe('editar gasto (RN291, RN292, RN296)', () => {
  it('regrava o mesmo id com os quatro campos, carimbo novo e pendência (CA303)', async () => {
    const g = await lancar(db)
    await db.clear('sync_pendentes')
    const r = ok(await editarGasto(db, g, campos({ valor: '28', categoria: 'Mercado', descricao: 'almoço', dia: '2026-12-05' }), HOJE))
    const [salvo] = await gastos(db)
    expect(salvo).toMatchObject({ id: g.id, day: '2026-12-05', category: 'Mercado', amount_cents: 2800, note: 'almoço', checkin_id: null })
    expect(salvo.updated_at > g.updated_at).toBe(true)
    expect(r.antes).toEqual(g)
    expect(r.depois).toEqual(salvo)
    expect(await pendentes(db)).toEqual([`expenses|${g.id}|ok`])
  })
  it('inválido não grava e devolve o erro do campo; sem mudança também não grava (CA301)', async () => {
    const g = await lancar(db)
    for (const c of [{ valor: '0' }, { valor: 'abc' }, { valor: '100000' }, { dia: '2026-12-08' }, { descricao: 'x'.repeat(81) }]) {
      expect((await editarGasto(db, g, campos(c), HOJE)).estado).toBe('invalido')
    }
    expect(ok(await editarGasto(db, g, campos({ valor: 'R$ 32' }), HOJE)).depois).toEqual(g)
    expect(await gastos(db)).toEqual([g])
  })
  it('categoria antiga continua se só o valor muda; descrição só com espaços grava nulo (CA302)', async () => {
    await db.put('expenses', { id: 'antigo', day: '2026-12-02', category: 'Pet', amount_cents: 5000, note: 'Ração', checkin_id: null, updated_at: '2026-12-02T12:00:00.000Z' })
    const [g] = await gastos(db)
    ok(await editarGasto(db, g, { valor: '45,00', categoria: 'Pet', descricao: '   ', dia: '2026-12-02' }, HOJE))
    expect((await gastos(db))[0]).toMatchObject({ category: 'Pet', amount_cents: 4500, note: null })
  })
  it('gasto de check-in editado perde o vínculo, e salvar o check-in de novo não o apaga nem duplica (CA304, E8)', async () => {
    await salvarNoite(db, noite('2026-12-06', [{ category: 'Restaurante', amount_cents: 3200 }, { category: 'Lazer', amount_cents: 1000 }]))
    const g = (await gastos(db)).find((e) => e.category === 'Restaurante') as Expense
    expect(g.checkin_id).toBe('2026-12-06:night')
    const antes = await carregarTudo(db)
    ok(await editarGasto(db, g, { valor: '28,00', categoria: 'Restaurante', descricao: '', dia: '2026-12-06' }, HOJE))
    expect((await gastos(db)).find((e) => e.id === g.id)).toMatchObject({ amount_cents: 2800, checkin_id: null })
    // nenhum check-in criado nem alterado pela edição
    expect((await carregarTudo(db)).checkins).toEqual(antes.checkins)
    await salvarNoite(db, noite('2026-12-06', [{ category: 'Lazer', amount_cents: 1000 }]))
    const depois = await gastos(db)
    expect(depois.map((e) => e.amount_cents).sort((a, b) => a - b)).toEqual([1000, 2800])
    expect(depois.find((e) => e.id === g.id)).toMatchObject({ amount_cents: 2800, checkin_id: null })
  })
  it('folha aberta e o gasto alterado por outra gravação: nada é gravado e volta o registro atual; apagado: "sumiu" (CA311)', async () => {
    const g = await lancar(db)
    ok(await editarGasto(db, g, campos({ valor: '40' }), HOJE)) // outra gravação (outro aparelho, outra aba)
    const [atual] = await gastos(db)
    expect(await editarGasto(db, g, campos({ valor: '99' }), HOJE)).toEqual({ estado: 'mudou', atual })
    expect(await apagarGasto(db, g, HOJE)).toEqual({ estado: 'mudou', atual })
    expect(await gastos(db)).toEqual([atual])
    ok(await apagarGasto(db, atual, HOJE))
    expect(await editarGasto(db, atual, campos(), HOJE)).toEqual({ estado: 'sumiu' })
    expect(await apagarGasto(db, atual, HOJE)).toEqual({ estado: 'sumiu' })
  })
  it('toque duplo em "Salvar" grava uma vez só: a segunda chamada encontra o registro já mudado (E12)', async () => {
    const g = await lancar(db)
    const [a, b] = await Promise.all([editarGasto(db, g, campos({ valor: '50' }), HOJE), editarGasto(db, g, campos({ valor: '50' }), HOJE)])
    expect([a.estado, b.estado].sort()).toEqual(['mudou', 'ok'])
  })
  it('fixo e gasto que saiu da janela não são alterados por aqui (RN290, E6)', async () => {
    await db.put('expenses', { id: 'fixo:2026-12:streaming', day: '2026-12-05', category: 'Assinaturas', amount_cents: 2990, note: 'Streaming', checkin_id: null, updated_at: '2026-12-05T00:00:00.000Z' })
    await db.put('expenses', { id: 'velho', day: '2026-11-20', category: 'Lazer', amount_cents: 1000, note: null, checkin_id: null, updated_at: '2026-11-20T12:00:00.000Z' })
    const todos = await gastos(db)
    const fixo = todos.find((e) => e.id.startsWith('fixo:')) as Expense
    const velho = todos.find((e) => e.id === 'velho') as Expense
    expect((await editarGasto(db, fixo, campos(), HOJE)).estado).toBe('fora')
    expect((await apagarGasto(db, fixo, HOJE)).estado).toBe('fora')
    // virou o mês com a folha aberta: em janeiro, novembro já não é editável
    expect((await editarGasto(db, velho, campos({ dia: '2027-01-02' }), '2027-01-02')).estado).toBe('fora')
    expect((await apagarGasto(db, velho, '2027-01-02')).estado).toBe('fora')
    expect(await gastos(db)).toEqual(todos)
  })
})

describe('apagar e desfazer gasto (RN293, RN294)', () => {
  it('apaga sem vínculo sem deixar lápide; com vínculo a exclusão viaja como lápide (CA305)', async () => {
    const a = await lancar(db)
    ok(await apagarGasto(db, a, HOJE))
    expect(await gastos(db)).toEqual([])
    expect(await pendentes(db)).toEqual([])
    await vincular(db)
    const b = await lancar(db)
    ok(await apagarGasto(db, b, HOJE))
    expect(await pendentes(db)).toEqual([`expenses|${b.id}|lapide`])
  })
  it('apaga gasto de check-in, e abrir e salvar o check-in depois não o recria (E9)', async () => {
    await salvarNoite(db, noite('2026-12-06', [{ category: 'Restaurante', amount_cents: 3200 }]))
    const [g] = await gastos(db)
    ok(await apagarGasto(db, g, HOJE))
    expect(await gastos(db)).toEqual([])
    await salvarNoite(db, noite('2026-12-06', []))
    expect(await gastos(db)).toEqual([])
  })
  it('desfazer o apagar devolve o mesmo id e os mesmos campos, com carimbo novo (CA306)', async () => {
    const g = await lancar(db)
    const r = ok(await apagarGasto(db, g, HOJE))
    expect(await desfazerGasto(db, r.antes, r.depois)).toBe(true)
    const [volta] = await gastos(db)
    expect({ ...volta, updated_at: '' }).toEqual({ ...g, updated_at: '' })
    expect(volta.updated_at > g.updated_at).toBe(true)
  })
  it('desfazer a edição de um gasto de check-in devolve inclusive o checkin_id (CA306)', async () => {
    await salvarNoite(db, noite('2026-12-06', [{ category: 'Restaurante', amount_cents: 3200 }]))
    const [g] = await gastos(db)
    const r = ok(await editarGasto(db, g, campos({ valor: '10', categoria: 'Mercado', dia: '2026-11-30' }), HOJE))
    expect(await desfazerGasto(db, r.antes, r.depois)).toBe(true)
    const [volta] = await gastos(db)
    expect({ ...volta, updated_at: '' }).toEqual({ ...g, updated_at: '' })
    expect(volta.checkin_id).toBe('2026-12-06:night')
  })
  it('desfazer não sobrescreve uma versão mais nova que chegou depois da ação (CA307, E16)', async () => {
    const g = await lancar(db)
    const r = ok(await editarGasto(db, g, campos({ valor: '40' }), HOJE))
    // chega de outro aparelho uma versão mais nova do mesmo registro
    const chegou = { ...(r.depois as Expense), amount_cents: 7700, updated_at: '2027-01-01T00:00:00.000Z' }
    await db.put('expenses', chegou)
    expect(await desfazerGasto(db, r.antes, r.depois)).toBe(false)
    expect(await gastos(db)).toEqual([chegou])
    // apagado aqui e recriado por outro aparelho: o desfazer também não sobrescreve
    const apagado = ok(await apagarGasto(db, chegou, HOJE))
    await db.put('expenses', chegou)
    expect(await desfazerGasto(db, apagado.antes, apagado.depois)).toBe(false)
    expect(await gastos(db)).toEqual([chegou])
  })
  it('desfazer um lançamento apaga o gasto lançado', async () => {
    const r = ok(await lancarGasto(db, campos(), HOJE))
    expect(await desfazerGasto(db, r.antes, r.depois)).toBe(true)
    expect(await gastos(db)).toEqual([])
  })
})

describe('efeito em totais e XP das ações em gasto (RN295)', () => {
  it('editar muda gasto real e sobra real na hora; o planejado não muda (CA308)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-01') // antes do dia do fixo: nenhum automático lançado
    await registrarGastos(db, '2026-12-03', [{ category: 'Mercado', amount_cents: 75000, note: null }])
    const g = await lancar(db, { valor: '50,00' })
    const resumo = async () => {
      const d = await carregarTudo(db)
      return resumoDoMes(d.config.bolso!, d.expenses, d.savings_deposits, '2026-12')
    }
    const antes = await resumo()
    expect([antes.real, antes.sobraReal]).toEqual([80000, 220000])
    ok(await editarGasto(db, g, campos({ valor: '30,00' }), HOJE))
    const depois = await resumo()
    expect([depois.real, depois.sobraReal]).toEqual([78000, 222000])
    expect([depois.planejado, depois.sobraPlanejada, depois.renda]).toEqual([antes.planejado, antes.sobraPlanejada, antes.renda])
  })
  it('mudar o dia para outro mês tira de um e põe no outro; apagar tira do mês dele (CA309, E7)', async () => {
    const g = await lancar(db, { valor: '40,00', dia: '2026-11-30' })
    const outro = await lancar(db, { valor: '10,00', dia: '2026-11-15' })
    const total = async (mes: string) => (await gastos(db)).filter((e) => e.day.startsWith(mes)).reduce((s, e) => s + e.amount_cents, 0)
    expect([await total('2026-11'), await total('2026-12')]).toEqual([5000, 0])
    ok(await editarGasto(db, g, campos({ valor: '40,00', dia: '2026-12-02' }), HOJE))
    expect([await total('2026-11'), await total('2026-12')]).toEqual([1000, 4000])
    ok(await apagarGasto(db, outro, HOJE))
    expect(await total('2026-11')).toBe(0)
  })
  it('editar, apagar e desfazer gastos de um dia com XP deixam xp_events idêntico (CA310)', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-01')
    await salvarManha(db, { day: '2026-12-06', pesoKg: 70, sleepHours: 7, energy: 3, goals: [{ title: 'Ler', area_slug: 'estudo' }] })
    await salvarNoite(db, noite('2026-12-06', [{ category: 'Restaurante', amount_cents: 3200 }]))
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: '2026-12-06', registered_day: '2026-12-06' })
    const antes = (await carregarTudo(db)).xp_events
    expect(antes.length).toBeGreaterThan(0)
    const [g] = await gastos(db)
    const e = ok(await editarGasto(db, g, campos({ valor: '99' }), HOJE))
    expect(await desfazerGasto(db, e.antes, e.depois)).toBe(true)
    const a = ok(await apagarGasto(db, (await gastos(db))[0], HOJE))
    expect(await desfazerGasto(db, a.antes, a.depois)).toBe(true)
    ok(await apagarGasto(db, (await gastos(db))[0], HOJE))
    expect((await carregarTudo(db)).xp_events).toEqual(antes)
  })
})

describe('criar meta (RN298 a RN300)', () => {
  beforeEach(() => importarConfiguracao(db, cfg(), '2026-12-01'))
  it('entra ativa no fim da lista, com id no formato do arquivo; renda e itens iguais; pendência da configuração (CA313, CA315)', async () => {
    const antes = (await carregarTudo(db)).config
    await db.clear('sync_pendentes')
    const r = ok(await criarMeta(db, camposMeta({ nome: 'Reserva', alvo: '5.000,00', guardado: '', mensal: '' })))
    const depois = (await carregarTudo(db)).config
    expect(depois.bolso?.metas.map((m) => m.nome)).toEqual(['Viagem', 'Notebook', 'Reserva'])
    expect(r.meta).toEqual({ id: r.meta.id, nome: 'Reserva', alvo_cents: 500000, guardado_inicial_cents: 0, aporte_mensal_cents: 0, ativa: true })
    expect(r.meta.id).toMatch(/^[a-z0-9-]{1,40}$/)
    expect(['viagem', 'notebook']).not.toContain(r.meta.id)
    expect({ ...depois, bolso: { ...depois.bolso, metas: [] } }).toEqual({ ...antes, bolso: { ...antes.bolso, metas: [] } })
    expect(await pendentes(db)).toEqual(['config|configuracao|ok'])
    // a configuração gravada continua válida para o arquivo, o backup e a sincronização
    expect(validarArquivoConfiguracao({ app: 'missao-diaria', tipo: 'configuracao', versao: 2, ...depois }).ok).toBe(true)
  })
  it('duas metas criadas com o mesmo começo de nome nunca dividem id, nem com aporte órfão de meta apagada', async () => {
    const a = ok(await criarMeta(db, camposMeta({ nome: 'Carro' })))
    ok(await apagarMeta(db, a.meta))
    const b = ok(await criarMeta(db, camposMeta({ nome: 'Carro' })))
    expect(b.meta.id).not.toBe(a.meta.id)
  })
  it('já guardado igual ao alvo nasce concluída e sem nenhum xp_events (CA315)', async () => {
    ok(await criarMeta(db, camposMeta({ nome: 'Pronta', alvo: '500', guardado: '500' })))
    expect(await xp(db)).toEqual([])
  })
  it('recusa nome vazio, longo, repetido sem acento e alvo zero, sem gravar; aceita alvo de R$ 300.000,00 (CA314)', async () => {
    for (const c of [{ nome: '' }, { nome: 'x'.repeat(61) }, { nome: 'viagem' }, { nome: 'Outra', alvo: '0' }]) {
      expect((await criarMeta(db, camposMeta(c))).estado).toBe('invalido')
    }
    expect(await metas(db)).toHaveLength(2)
    expect(ok(await criarMeta(db, camposMeta({ nome: 'Entrada', alvo: '300.000,00' }))).meta.alvo_cents).toBe(30000000)
  })
  it('na 21ª meta devolve "limite", contando as encerradas (E30)', async () => {
    for (let i = 3; i <= 20; i++) ok(await criarMeta(db, camposMeta({ nome: `Meta ${i}` })))
    ok(await encerrarMeta(db, await meta(db, 'viagem')))
    expect(await criarMeta(db, camposMeta({ nome: 'Meta 21' }))).toEqual({ estado: 'limite' })
    expect(await metas(db)).toHaveLength(20)
  })
  it('sem orçamento no aparelho não cria meta (RN298)', async () => {
    const vazio = await abrirBanco(`bolso-editar-sem-${n++}`)
    expect(await criarMeta(vazio, camposMeta())).toEqual({ estado: 'sem_orcamento' })
    expect((await carregarTudo(vazio)).config.bolso).toBeNull()
  })
})

describe('editar meta e XP (RN301, RN302)', () => {
  beforeEach(async () => {
    await importarConfiguracao(db, cfg(), '2026-12-01')
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 30000, day: '2026-12-02', registered_day: '2026-12-02' }) // dia A
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 30000, day: '2026-12-04', registered_day: '2026-12-04' }) // dia B
  })
  it('mudar nome e guardar por mês mantém o id e os aportes (CA316)', async () => {
    const r = ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ nome: 'Viagem de férias', mensal: '200,00' })))
    expect(r.meta).toMatchObject({ id: 'viagem', nome: 'Viagem de férias', aporte_mensal_cents: 20000 })
    expect(r.efeito).toBeNull()
    const d = await carregarTudo(db)
    expect(d.savings_deposits.filter((a) => a.meta_id === 'viagem')).toHaveLength(2)
    expect(d.config.bolso?.metas.map((m) => m.id)).toEqual(['viagem', 'notebook'])
  })
  it('baixar o alvo conclui e dá 50 XP no dia do aporte que cruza; subir de volta reabre e tira; os 15 XP ficam (CA317)', async () => {
    const base = ['2026-12-02|savings_deposit||15', '2026-12-04|savings_deposit||15']
    expect(await xp(db)).toEqual(base)
    const baixa = ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ alvo: '500,00' })))
    expect(baixa.efeito).toEqual({ tipo: 'concluiu', xp: true })
    expect(await xp(db)).toEqual([...base, '2026-12-04|savings_goal_done|viagem|50'].sort())
    const sobe = ok(await editarMeta(db, baixa.meta, camposMeta({ alvo: '1.000,00' })))
    expect(sobe.efeito).toEqual({ tipo: 'reabriu', xp: true })
    expect(await xp(db)).toEqual(base)
  })
  it('alvo ainda mais baixo leva os 50 XP para o dia do aporte que cruza o novo alvo', async () => {
    ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ alvo: '300,00' })))
    expect(await xp(db)).toContain('2026-12-02|savings_goal_done|viagem|50')
    expect(await xp(db)).not.toContain('2026-12-04|savings_goal_done|viagem|50')
  })
  it('o já guardado sozinho alcançando o alvo conclui sem evento de conclusão, e tira o que existia (CA318)', async () => {
    const concluida = ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ alvo: '500,00' })))
    const r = ok(await editarMeta(db, concluida.meta, camposMeta({ alvo: '1.000,00', guardado: '1.000,00' })))
    expect(r.efeito).toBeNull() // continua concluída
    expect((await xp(db)).filter((e) => e.includes('savings_goal_done'))).toEqual([])
    expect(await xp(db)).toHaveLength(2)
  })
  it('respeita o teto diário de 400 XP ao entrar o bônus de conclusão (E25)', async () => {
    ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ alvo: '500,00' })))
    const doDia = (await carregarTudo(db)).xp_events.filter((e) => e.day === '2026-12-04').reduce((s, e) => s + e.points, 0)
    expect(doDia).toBeLessThanOrEqual(CONFIG.dailyCap)
  })
  it('desfazer a edição devolve os quatro campos e o XP (CA321)', async () => {
    const original = await meta(db, 'viagem')
    const antes = await xp(db)
    const r = ok(await editarMeta(db, original, { nome: 'Praia', alvo: '500,00', guardado: '10,00', mensal: '1,00' }))
    expect(await xp(db)).not.toEqual(antes)
    expect(await desfazerMeta(db, r.desfazer)).toBe(true)
    expect(await meta(db, 'viagem')).toEqual(original)
    expect(await xp(db)).toEqual(antes)
  })
  it('salva sobre a configuração atual: a renda que chegou no meio tempo é preservada (CA323, RN307)', async () => {
    const aberta = await meta(db, 'viagem') // a folha abriu aqui
    const c = (await carregarTudo(db)).config
    await salvarConfig(db, { ...c, bolso: { ...c.bolso!, renda_mensal_cents: 450000 } }) // chegou outra configuração
    ok(await editarMeta(db, aberta, camposMeta({ nome: 'Viagem longa' })))
    const d = (await carregarTudo(db)).config.bolso!
    expect(d.renda_mensal_cents).toBe(450000)
    expect(d.metas[0].nome).toBe('Viagem longa')
  })
  it('a mesma meta alterada no meio tempo: nada é gravado e volta a atual; apagada: "sumiu" (CA323)', async () => {
    const aberta = await meta(db, 'viagem')
    ok(await editarMeta(db, aberta, camposMeta({ alvo: '2.000,00' })))
    const atual = await meta(db, 'viagem')
    expect(await editarMeta(db, aberta, camposMeta({ nome: 'Outra' }))).toEqual({ estado: 'mudou', atual })
    expect(await encerrarMeta(db, aberta)).toEqual({ estado: 'mudou', atual })
    expect(await apagarMeta(db, aberta)).toEqual({ estado: 'mudou', atual })
    expect(await meta(db, 'viagem')).toEqual(atual)
    ok(await apagarMeta(db, atual))
    expect(await editarMeta(db, atual, camposMeta())).toEqual({ estado: 'sumiu' })
  })
  it('nome repetido de outra meta é recusado; o próprio nome, com outra caixa, passa', async () => {
    expect(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ nome: 'notebook' }))).toEqual({ estado: 'invalido', erros: { nome: 'Já existe uma meta com este nome.' } })
    expect(ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ nome: 'VIAGEM' }))).meta.nome).toBe('VIAGEM')
  })
})

describe('encerrar e reabrir meta (RN303, CA319)', () => {
  it('só troca "ativa": sobra planejada sobe no guardar por mês, aportes e XP não mudam; reabrir devolve', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-01')
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 30000, day: '2026-12-02', registered_day: '2026-12-02' })
    const foto = async () => {
      const d = await carregarTudo(db)
      return { sobra: resumoDoMes(d.config.bolso!, d.expenses, d.savings_deposits, '2026-12').sobraPlanejada, aportes: d.savings_deposits, xp: d.xp_events }
    }
    const antes = await foto()
    await db.clear('sync_pendentes')
    const r = ok(await encerrarMeta(db, await meta(db, 'viagem')))
    const encerrada = await foto()
    expect((await meta(db, 'viagem')).ativa).toBe(false)
    expect(encerrada.sobra).toBe(antes.sobra + 15000)
    expect([encerrada.aportes, encerrada.xp]).toEqual([antes.aportes, antes.xp])
    expect(await pendentes(db)).toEqual(['config|configuracao|ok'])
    ok(await reabrirMeta(db, r.meta))
    expect((await meta(db, 'viagem')).ativa).toBe(true)
    expect(await foto()).toEqual(antes)
    // desfazer o encerrar também devolve
    const de = ok(await encerrarMeta(db, await meta(db, 'viagem')))
    expect(await desfazerMeta(db, de.desfazer)).toBe(true)
    expect((await meta(db, 'viagem')).ativa).toBe(true)
  })
})

describe('apagar meta e desfazer (RN304, RN305)', () => {
  beforeEach(async () => {
    await importarConfiguracao(db, cfg(), '2026-12-01')
    // 3 aportes somando R$ 450,00; o de 03/12 é o único do seu dia, o de 02/12 divide o dia com um aporte de outra meta
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 15000, day: '2026-12-02', registered_day: '2026-12-02' })
    await registrarAporte(db, { meta_id: 'notebook', amount_cents: 5000, day: '2026-12-02', registered_day: '2026-12-02' })
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 10000, day: '2026-12-03', registered_day: '2026-12-03' })
    await registrarAporte(db, { meta_id: 'viagem', amount_cents: 20000, day: '2026-12-04', registered_day: '2026-12-04' })
  })
  it('meta sem aportes sai na hora, sem mexer em XP (CA320)', async () => {
    const nova = ok(await criarMeta(db, camposMeta({ nome: 'Vazia' })))
    const antes = await xp(db)
    const r = ok(await apagarMeta(db, nova.meta))
    expect(r.desfazer.aportes).toEqual([])
    expect((await metas(db)).map((m) => m.id)).toEqual(['viagem', 'notebook'])
    expect(await xp(db)).toEqual(antes)
  })
  it('com aportes: a meta sai, os aportes somem, os dias sem aporte perdem os 15 XP e a sobra real sobe (CA320)', async () => {
    const sobra = async () => {
      const d = await carregarTudo(db)
      return resumoDoMes(d.config.bolso!, d.expenses, d.savings_deposits, '2026-12').sobraReal
    }
    const antes = await sobra()
    expect(await xp(db)).toEqual(['2026-12-02|savings_deposit||15', '2026-12-03|savings_deposit||15', '2026-12-04|savings_deposit||15'])
    const r = ok(await apagarMeta(db, await meta(db, 'viagem')))
    expect(r.desfazer.aportes).toHaveLength(3)
    const d = await carregarTudo(db)
    expect(d.config.bolso?.metas.map((m) => m.id)).toEqual(['notebook'])
    expect(d.savings_deposits.map((a) => a.meta_id)).toEqual(['notebook'])
    expect(await xp(db)).toEqual(['2026-12-02|savings_deposit||15'])
    expect(await sobra()).toBe(antes + 45000)
  })
  it('apagar meta concluída tira também os 50 XP da conclusão', async () => {
    ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ alvo: '400,00' })))
    expect((await xp(db)).some((e) => e.includes('savings_goal_done'))).toBe(true)
    ok(await apagarMeta(db, await meta(db, 'viagem')))
    expect(await xp(db)).toEqual(['2026-12-02|savings_deposit||15'])
  })
  it('vinculado, as exclusões dos aportes viajam como lápides e a configuração fica pendente', async () => {
    await vincular(db)
    await db.clear('sync_pendentes')
    const r = ok(await apagarMeta(db, await meta(db, 'viagem')))
    expect((await pendentes(db)).sort()).toEqual(['config|configuracao|ok', ...r.desfazer.aportes.map((a) => `savings_deposits|${a.id}|lapide`)].sort())
  })
  it('desfazer devolve a meta na mesma posição, os aportes com os mesmos id e o XP de antes (CA321, E28)', async () => {
    ok(await editarMeta(db, await meta(db, 'viagem'), camposMeta({ alvo: '400,00' }))) // concluída, com bônus
    const antes = await carregarTudo(db)
    const xpAntes = await xp(db)
    const r = ok(await apagarMeta(db, await meta(db, 'viagem')))
    expect(await desfazerMeta(db, r.desfazer)).toBe(true)
    const depois = await carregarTudo(db)
    expect(depois.config.bolso?.metas).toEqual(antes.config.bolso?.metas)
    const semCarimbo = (l: typeof antes.savings_deposits) => l.map((a) => ({ ...a, updated_at: '' })).sort((a, b) => a.id.localeCompare(b.id))
    expect(semCarimbo(depois.savings_deposits)).toEqual(semCarimbo(antes.savings_deposits))
    expect(await xp(db)).toEqual(xpAntes)
  })
  it('desfazer o criar apaga a meta; desfazer não sobrescreve meta que mudou depois da ação', async () => {
    const nova = ok(await criarMeta(db, camposMeta({ nome: 'Nova' })))
    expect(await desfazerMeta(db, nova.desfazer)).toBe(true)
    expect((await metas(db)).map((m) => m.id)).toEqual(['viagem', 'notebook'])
    const editada = ok(await editarMeta(db, await meta(db, 'notebook'), camposMeta({ nome: 'Notebook novo' })))
    ok(await editarMeta(db, editada.meta, camposMeta({ nome: 'Notebook de outro aparelho' })))
    expect(await desfazerMeta(db, editada.desfazer)).toBe(false)
    expect((await meta(db, 'notebook')).nome).toBe('Notebook de outro aparelho')
  })
  it('desfazer o criar é recusado se a meta já recebeu aporte: a meta e o aporte ficam', async () => {
    const nova = ok(await criarMeta(db, camposMeta({ nome: 'Nova' })))
    await registrarAporte(db, { meta_id: nova.meta.id, amount_cents: 5000, day: '2026-12-05', registered_day: '2026-12-05' })
    const antes = await carregarTudo(db)
    expect(await desfazerMeta(db, nova.desfazer)).toBe(false)
    const depois = await carregarTudo(db)
    expect(depois.config.bolso?.metas).toEqual(antes.config.bolso?.metas)
    expect(depois.savings_deposits).toEqual(antes.savings_deposits)
    expect(depois.savings_deposits.filter((a) => a.meta_id === nova.meta.id)).toHaveLength(1)
  })
})

describe('importar arquivo mantém as metas do aparelho (RN306, CA322)', () => {
  const outro = { ...arquivo, bolso: { ...arquivo.bolso, renda_mensal_cents: 410000, itens: [], metas: [{ id: 'carro', nome: 'Carro', alvo_cents: 900000, guardado_inicial_cents: 0, aporte_mensal_cents: 0, ativa: true }] } }
  it('com orçamento no aparelho, renda e itens são os do arquivo e as metas ficam', async () => {
    await importarConfiguracao(db, cfg(), '2026-12-01')
    ok(await criarMeta(db, camposMeta({ nome: 'Criada na tela' })))
    await importarConfiguracao(db, cfg(outro), '2026-12-01')
    const b = (await carregarTudo(db)).config.bolso!
    expect([b.renda_mensal_cents, b.itens]).toEqual([410000, []])
    expect(b.metas.map((m) => m.nome)).toEqual(['Viagem', 'Notebook', 'Criada na tela'])
  })
  it('na primeira importação (aparelho sem orçamento) as metas do arquivo entram', async () => {
    await importarConfiguracao(db, cfg(outro), '2026-12-01')
    expect((await metas(db)).map((m) => m.nome)).toEqual(['Carro'])
  })
})

describe('sem mudança de formato (CA325)', () => {
  it('as versões continuam 5 e o backup leva as metas criadas na tela, restaurando igual', async () => {
    expect([VERSAO_BANCO, CONFIG.schemaVersion, FORMATO]).toEqual([5, 7, 7]) // Adendo 1 das metas e áreas subiu backup e formato (RN350); o Adendo 3 do Bolso, para 7
    await importarConfiguracao(db, cfg(), '2026-12-01')
    const nova = ok(await criarMeta(db, camposMeta({ nome: 'Reserva' })))
    await lancar(db)
    const d = await carregarTudo(db)
    const lido = validarBackup(JSON.parse(JSON.stringify(montarBackup(tabelasDe(d), new Date(), d.config))))
    if (!lido.ok) throw new Error(lido.erro)
    const destino = await abrirBanco(`bolso-editar-restaura-${n++}`)
    await importarTabelas(destino, lido.tabelas, lido.configuracao, HOJE)
    expect((await metas(destino)).map((m) => m.id)).toEqual(['viagem', 'notebook', nova.meta.id])
    // restaurar em 07/12 também lança o fixo do dia 5; o gasto lançado na tela vem igual
    expect((await gastos(destino)).filter((e) => !e.id.startsWith('fixo:')).map((e) => e.id)).toEqual((await gastos(db)).map((e) => e.id))
  })
})
