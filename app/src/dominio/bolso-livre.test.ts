import { describe, expect, it } from 'vitest'
import { estadoMeta, livreParaGastar, resumoDoMes, sobraPrevista, veioDoMes, type Bolso, type ItemBolso } from './bolso'
import { contextoDe, type EntradaConversa } from './conversar'
import { personalizacaoPadrao } from './personalizacao'
import { deRemoto, paraRemoto } from './sync'
import type { Expense, FixedRemoval, SavingsDeposit } from './tipos'

// Bolso simples: "livre para gastar". Dados fictícios, no formato de um mês apertado de dezembro.
const HOJE = '2026-12-22'
const MES = '2026-12'
const ISO = '2026-12-01T12:00:00.000Z'
const it_ = (id: string, nome: string, categoria: ItemBolso['categoria'], valor: number, extra: Partial<ItemBolso> = {}): ItemBolso =>
  ({ id, nome, categoria, pago_por: 'eu', ativo: true, lancamento: 'manual', dia: 1, calculo: { tipo: 'fixo', valor_cents: valor, quantidade_mes: 1 }, ...extra })
const BOLSO: Bolso = {
  renda_mensal_cents: 270000,
  itens: [
    it_('pizza', 'Pizza', 'alimentacao', 16000),
    it_('video', 'Vídeo', 'assinaturas', 1499, { lancamento: 'automatico', dia: 5 }),
    it_('nuvem', 'Nuvem', 'assinaturas', 1490, { lancamento: 'automatico', dia: 8 }),
    it_('terapia', 'Terapia', 'assinaturas', 17000, { lancamento: 'automatico', dia: 25 }),
    it_('lazer', 'Lazer', 'lazer', 59000),
    it_('outros', 'Outros', 'outros', 10000),
    it_('remedio', 'Remédio', 'saude', 5000, { pago_por: 'outro' }),
  ],
  metas: [
    { id: 'reserva', nome: 'Reserva', alvo_cents: 1000000, guardado_inicial_cents: 0, aporte_mensal_cents: 30000, ativa: true },
    { id: 'casa', nome: 'Casa', alvo_cents: 5000000, guardado_inicial_cents: 0, aporte_mensal_cents: 150000, ativa: true },
    { id: 'viagem', nome: 'Viagem', alvo_cents: 200000, guardado_inicial_cents: 0, aporte_mensal_cents: 40000, ativa: true },
  ],
}
const g = (id: string, day: string, category: string, amount_cents: number): Expense =>
  ({ id, day, category, amount_cents, note: null, checkin_id: null, updated_at: ISO })
const GASTOS: Expense[] = [
  g('m1', '2026-12-17', 'Mercado', 1300), g('m2', '2026-12-10', 'Mercado', 11700), g('s1', '2026-12-13', 'Saúde', 10000), g('s2', '2026-12-13', 'Saúde', 10000),
  g('fixo:2026-12:video', '2026-12-05', 'Assinaturas', 1499), g('fixo:2026-12:nuvem', '2026-12-08', 'Assinaturas', 1490),
] // 359,89
const REMOCOES: FixedRemoval[] = [{ mes: MES, item_id: 'terapia', removed_at: ISO, updated_at: ISO }]
const aporte = (id: string, meta_id: string, amount_cents: number, extra: Partial<SavingsDeposit> = {}): SavingsDeposit =>
  ({ id, meta_id, amount_cents, day: '2026-12-07', registered_day: '2026-12-07', created_at: ISO, updated_at: ISO, ...extra })

const livre = (o: { b?: Bolso; e?: Expense[]; a?: SavingsDeposit[]; rem?: FixedRemoval[]; hoje?: string } = {}) => {
  const b = o.b ?? BOLSO
  const e = o.e ?? GASTOS
  const a = o.a ?? []
  const hoje = o.hoje ?? HOJE
  return livreParaGastar(resumoDoMes(b, e, a, MES, hoje, o.rem ?? REMOCOES), b, e, a, MES, hoje)
}

describe('livre para gastar', () => {
  it('sem metas: tudo o que está no bolso fica livre, com o valor por dia contando hoje', () => {
    const l = livre({ b: { ...BOLSO, metas: [] } })
    expect(l).toMatchObject({ entrou: 270000, gastos: 35989, noBolso: 234011, contasQueVencem: 0, paraGuardar: 0, livre: 234011, dias: 10, porDia: 23401, fimDoMes: '2026-12-31' })
    expect(l.faltamParaMetas).toBe(0)
  })
  it('com metas: tira o que falta guardar em cada meta no mês', () => {
    const l = livre()
    expect(l.metas.map((m) => [m.meta.id, m.valor])).toEqual([['reserva', 30000], ['casa', 150000], ['viagem', 40000]])
    expect(l.livre).toBe(234011 - 220000)
    expect(l.porDia).toBe(1401)
  })
  it('o que já foi guardado do dinheiro do mês numa meta sai do bolso e da conta da meta: o livre não muda', () => {
    const l = livre({ a: [aporte('a1', 'reserva', 10000)] })
    expect(l.noBolso).toBe(224011)
    expect(l.paraGuardar).toBe(210000)
    expect(l.livre).toBe(livre().livre)
  })
  it('limite de categoria é teto: lazer, outros e pizza não entram, gastos ou não', () => {
    const semLimites = { ...BOLSO, itens: BOLSO.itens.filter((i) => !['pizza', 'lazer', 'outros'].includes(i.id)) }
    expect(livre().livre).toBe(livre({ b: semLimites }).livre)
    // o que já foi gasto conta pelo gasto real, e não pelo limite
    const comLazer = livre({ e: [...GASTOS, g('l1', '2026-12-20', 'Lazer', 70000)] })
    expect(comLazer.noBolso).toBe(234011 - 70000)
  })
  it('conta fixa automática que ainda vai vencer entra; removida do mês ou já lançada não entra', () => {
    const semMetas = { ...BOLSO, metas: [] }
    const l = livre({ b: semMetas, rem: [] })
    expect(l.contas.map((f) => f.item.id)).toEqual(['terapia'])
    expect(l.contasQueVencem).toBe(17000)
    expect(l.livre).toBe(livre({ b: semMetas }).livre - 17000)
    expect(livre().contas).toEqual([])
  })
  it('item pago por outra pessoa não entra', () => {
    const l = livre({ b: { ...BOLSO, itens: BOLSO.itens.map((i) => (i.id === 'remedio' ? { ...i, lancamento: 'automatico' as const, dia: 28 } : i)) } })
    expect(l.contasQueVencem).toBe(0)
  })
  it('apertado quando o livre fica abaixo de 10% da renda', () => {
    expect(livre().apertado).toBe(true)
    expect(livre({ b: { ...BOLSO, metas: [] } }).apertado).toBe(false)
  })
})

describe('plano que não fecha', () => {
  it('livre zero e "faltam X" para as metas, sem número negativo', () => {
    const b = { ...BOLSO, metas: BOLSO.metas.map((m) => (m.id === 'casa' ? { ...m, aporte_mensal_cents: 250000 } : m)) }
    const l = livre({ b })
    expect(l.livre).toBe(0)
    expect(l.faltamParaMetas).toBe(320000 - 234011)
    expect(l.passouDaRenda).toBe(0)
  })
  it('gasto acima da renda aparece à parte; "faltam" fica só com as metas', () => {
    const l = livre({ e: [...GASTOS, g('x', '2026-12-20', 'Outros', 300000)] })
    expect(l.passouDaRenda).toBe(35989 + 300000 - 270000)
    expect(l.livre).toBe(0)
    expect(l.faltamParaMetas).toBe(220000)
  })
})

describe('origem do valor guardado', () => {
  const tudo = aporte('a-viagem', 'viagem', 280000)
  it('depósito antigo, sem o campo, vale como dinheiro deste mês', () => {
    expect(veioDoMes(tudo)).toBe(true)
    expect(veioDoMes({ ...tudo, from_savings: false })).toBe(true)
    expect(veioDoMes({ ...tudo, from_savings: true })).toBe(false)
    expect(livre({ a: [tudo] })).toEqual(livre({ a: [{ ...tudo, from_savings: false }] }))
  })
  it('guardado deste mês acima da renda: livre zero, faltam as metas e a dica aparece', () => {
    const l = livre({ a: [tudo] })
    expect(l.noBolso).toBe(270000 - 35989 - 280000)
    expect(l.paraGuardar).toBe(180000) // a viagem ficou concluída
    expect(l.livre).toBe(0)
    expect(l.faltamParaMetas).toBe(180000) // nunca passa do que as metas ainda pedem
    expect(l.guardouMaisQueARenda).toBe(true)
  })
  it('faltam para as metas nunca passa do que elas pedem, mesmo com muito guardado e gastos acima do que entrou', () => {
    // a viagem conclui com 2.800,00 guardados; reserva e casa ainda pedem 1.800,00
    const l = livre({ a: [aporte('a-grande', 'viagem', 280000)], e: [...GASTOS, g('x', '2026-12-20', 'Outros', 300000)] })
    expect(l.paraGuardar).toBe(180000)
    expect(l.guardadoNoMes).toBe(280000)
    expect(l.faltamParaMetas).toBe(180000)
  })
  it('metas que cabem no que sobra: nada falta', () => {
    expect(livre().faltamParaMetas).toBe(0)
  })
  it('metas que cabem em parte: falta só a diferença', () => {
    const b = { ...BOLSO, metas: BOLSO.metas.map((m) => (m.id === 'casa' ? { ...m, aporte_mensal_cents: 250000 } : m)) }
    expect(livre({ b }).faltamParaMetas).toBe(320000 - 234011)
  })
  it('"já estava guardado" não reduz o livre, some da sobra e conta no progresso da meta', () => {
    const ja = { ...tudo, from_savings: true }
    const l = livre({ a: [ja] })
    expect(l.noBolso).toBe(234011)
    expect(l.guardadoNoMes).toBe(0)
    expect(l.livre).toBe(234011 - 180000)
    expect(l.porDia).toBe(5401)
    expect(l.guardouMaisQueARenda).toBe(false)
    expect(estadoMeta(BOLSO.metas[2], [ja], MES)).toMatchObject({ guardado: 280000, concluida: true })
    const r = resumoDoMes(BOLSO, GASTOS, [ja], MES, HOJE, REMOCOES)
    expect(r.aportesNoMes).toBe(0)
    // antes, os 2.800 contavam como saída do mês contra 1.800 planejados: a sobra do plano ficava 1.000 menor
    expect(sobraPrevista(r) - sobraPrevista(resumoDoMes(BOLSO, GASTOS, [tudo], MES, HOJE, REMOCOES))).toBe(100000)
    expect(r.sobraReal).toBe(234011)
  })
  it('sem dica quando o guardado do mês cabe na renda', () => {
    expect(livre({ a: [aporte('a1', 'reserva', 30000)] }).guardouMaisQueARenda).toBe(false)
  })
})

describe('campo from_savings na sincronização', () => {
  const reg = aporte('a1', 'reserva', 30000)
  it('ida e volta: o campo viaja e volta igual', () => {
    const ida = paraRemoto('savings_deposits', { ...reg, from_savings: true })
    expect(ida.from_savings).toBe(true)
    expect(deRemoto('savings_deposits', 'a1', ida, ISO)).toMatchObject({ from_savings: true, amount_cents: 30000 })
  })
  it('registro antigo, sem o campo, continua valendo e não ganha o campo', () => {
    const ida = paraRemoto('savings_deposits', reg)
    expect(ida).not.toHaveProperty('from_savings')
    const volta = deRemoto('savings_deposits', 'a1', ida, ISO)
    expect(volta).not.toBeNull()
    expect(volta).not.toHaveProperty('from_savings')
  })
  it('campo com tipo errado invalida o registro', () => {
    expect(deRemoto('savings_deposits', 'a1', { ...reg, from_savings: 'sim' }, ISO)).toBeNull()
  })
})

describe('resumo do Bolso para a IA', () => {
  const entrada = (fixed_removals?: FixedRemoval[]): EntradaConversa => ({
    checkins: [], goals: [], water_logs: [], rest_days: [], expenses: GASTOS, savings_deposits: [], events: [], pesos: [],
    areas: personalizacaoPadrao().areas, bolso: BOLSO, hoje: HOJE, agora: new Date('2026-12-22T15:00:00Z'), fixed_removals,
  })
  const dados = (e: EntradaConversa) => contextoDe('bolso', e).dados as Record<string, number>
  it('fixo removido do mês sai do planejado e o livre é o mesmo da tela', () => {
    const com = dados(entrada(REMOCOES))
    const sem = dados(entrada())
    expect(sem.planejado - com.planejado).toBeCloseTo(170, 2)
    expect(com.livre_para_gastar).toBe(livre().livre / 100)
    expect(sem.livre_para_gastar).toBe(livre({ rem: [] }).livre / 100)
    expect(com).toMatchObject({ no_bolso_agora: 2340.11, para_guardar_nas_metas: 2200, contas_que_ainda_vencem: 0, faltam_para_as_metas: 0, gastos_passaram_da_renda: 0 })
  })
})
