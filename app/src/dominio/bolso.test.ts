import { describe, expect, it } from 'vitest'
import {
  chaveDoGasto, custoMensal, estadoMeta, fixosDoMes, lerBolso, metasConcluidasNoDia, possiveisDobros, resumoDoMes, sobraPrevista, validarAporte,
  type Bolso, type Calculo, type ItemBolso, type MetaPoupanca,
} from './bolso'
import { validarArquivoConfiguracao } from './backup'
import { eventosXpDoDia, somaXp } from './xp'
import type { Expense, SavingsDeposit } from './tipos'
import exemplo from '../../../docs/exemplo-configuracao.json'

// Dados fictícios, os mesmos da seção 6 da spec.
const bolsoBruto = {
  renda_mensal_cents: 300000,
  itens: [
    { id: 'streaming', nome: 'Streaming', categoria: 'assinaturas', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 10, calculo: { tipo: 'fixo', valor_cents: 2990 } },
    { id: 'creme-maos', nome: 'Creme para as mãos', categoria: 'saude', pago_por: 'outro', ativo: true, calculo: { tipo: 'duracao', preco_cents: 3600, meses: 3 } },
    { id: 'cafe', nome: 'Café', categoria: 'alimentacao', pago_por: 'eu', ativo: true, calculo: { tipo: 'consumo_dia', qtd_dia: 15, preco_cents: 2400, tamanho_embalagem: 500, dias_mes: 30 } },
    { id: 'carro-curso', nome: 'Casa e curso', categoria: 'transporte', pago_por: 'outro', ativo: true, calculo: { tipo: 'trajeto', km_ida_volta: 10, vezes_semana: 3, semanas_mes: 4.33, custo_km_cents: 60 } },
  ],
  metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 25000, aporte_mensal_cents: 15000, ativa: true }],
}
const arquivo = { app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome: 'Ana', bolso: bolsoBruto }
const ler = (b: unknown) => lerBolso(b) as Bolso
const comItem = (it: Record<string, unknown>) => ({ ...bolsoBruto, itens: [{ ...bolsoBruto.itens[0], ...it }] })
const comCalculo = (calculo: Record<string, unknown>) => comItem({ calculo })
const gasto = (id: string, day: string, category: string, amount_cents: number): Expense => ({ id, day, category, amount_cents, note: null, checkin_id: null, updated_at: `${day}T12:00:00.000Z` })
const aporte = (id: string, day: string, amount_cents: number, registered_day = day, meta_id = 'viagem'): SavingsDeposit =>
  ({ id, meta_id, amount_cents, day, registered_day, created_at: `${registered_day}T12:00:00.000Z`, updated_at: `${registered_day}T12:00:00.000Z` })
const item = (id: string, categoria: string, pago_por: 'eu' | 'outro', ativo: boolean, valor: number): ItemBolso =>
  ({ id, nome: id, categoria: categoria as ItemBolso['categoria'], pago_por, ativo, lancamento: 'manual', dia: 1, calculo: { tipo: 'fixo', valor_cents: valor, quantidade_mes: 1 } })
const meta: MetaPoupanca = { id: 'viagem', nome: 'Viagem', alvo_cents: 100000, guardado_inicial_cents: 25000, aporte_mensal_cents: 15000, ativa: true }

describe('fórmulas do custo mensal (RN32, CA51)', () => {
  it('confere os 7 exemplos da spec', () => {
    const casos: [Calculo, number][] = [
      [{ tipo: 'fixo', valor_cents: 2990, quantidade_mes: 1 }, 2990],
      [{ tipo: 'fixo', valor_cents: 2500, quantidade_mes: 3 }, 7500],
      [{ tipo: 'duracao', preco_cents: 3600, meses: 3 }, 1200],
      [{ tipo: 'duracao', preco_cents: 5000, meses: 3 }, 1667],
      [{ tipo: 'consumo_dia', qtd_dia: 15, tamanho_embalagem: 500, preco_cents: 2400, dias_mes: 30 }, 2160],
      [{ tipo: 'consumo_dia', qtd_dia: 1, tamanho_embalagem: 1, preco_cents: 800, dias_mes: 8.66 }, 6928],
      [{ tipo: 'trajeto', km_ida_volta: 10, vezes_semana: 3, semanas_mes: 4.33, custo_km_cents: 60 }, 7794],
    ]
    expect(casos.map(([c]) => custoMensal(c))).toEqual(casos.map(([, v]) => v))
  })
  it('aplica os padrões quantidade_mes 1, semanas_mes 4,33, dia 1 e lançamento manual', () => {
    const b = ler({ ...bolsoBruto, itens: [
      { ...bolsoBruto.itens[0], dia: undefined, lancamento: undefined },
      { ...bolsoBruto.itens[3], calculo: { tipo: 'trajeto', km_ida_volta: 10, vezes_semana: 3, custo_km_cents: 60 } },
    ] })
    expect(b.itens[0]).toMatchObject({ dia: 1, lancamento: 'manual', calculo: { quantidade_mes: 1 } })
    expect(custoMensal(b.itens[1].calculo)).toBe(7794)
  })
})

describe('validação do bloco bolso (RN31, CA49, CA50)', () => {
  it('aceita o exemplo da spec com acento e emoji no nome', () => {
    const r = validarArquivoConfiguracao({ ...arquivo, bolso: comItem({ nome: 'Café ☕' }) })
    expect(r.ok && r.config.bolso?.itens[0].nome).toBe('Café ☕')
  })
  it.each([
    [comCalculo({ tipo: 'fixo', valor_cents: '29,90' }), 'Item streaming: valor_cents precisa ser inteiro maior que zero.'],
    [comCalculo({ tipo: 'fixo', valor_cents: -2990 }), 'Item streaming: valor_cents precisa ser inteiro maior que zero.'],
    [comCalculo({ tipo: 'duracao', preco_cents: 3600, meses: 0 }), 'Item streaming: meses precisa ser inteiro maior que zero e até 120.'],
    [comCalculo({ tipo: 'consumo_dia', qtd_dia: 1, tamanho_embalagem: 0, preco_cents: 100, dias_mes: 30 }), 'Item streaming: tamanho_embalagem precisa ser um número maior que zero.'],
    [comCalculo({ tipo: 'trajeto', km_ida_volta: 10, vezes_semana: 3, custo_km_cents: 60.555 }), 'Item streaming: custo_km_cents precisa ser um número maior que zero, com até 2 casas decimais.'],
    [{ ...bolsoBruto, itens: [bolsoBruto.itens[0], { ...bolsoBruto.itens[1], id: 'streaming' }] }, 'id streaming repetido em itens.'],
    [{ ...bolsoBruto, renda_mensal_cents: undefined }, 'renda_mensal_cents é obrigatória.'],
    [comCalculo({ tipo: 'fixo', valor_cents: 5000000, quantidade_mes: 3 }), 'Item streaming: o custo mensal calculado passa de R$ 99.999,99.'],
    [comItem({ categoria: 'pet' }), 'Item streaming: categoria precisa ser uma destas: alimentacao, assinaturas, transporte, moradia, saude, lazer, estudo, outros.'],
    [comItem({ categoria_gasto: 'Mercado' }), 'Item streaming: categoria_gasto precisa ser uma destas: Assinaturas.'],
    [comItem({ id: 'Com Espaço' }), 'Item 1: id precisa ter de 1 a 40 caracteres, só letras minúsculas sem acento, números e "-".'],
    [comItem({ pago_por: 'pai' }), 'Item streaming: pago_por precisa ser "eu" ou "outro".'],
    [{ ...bolsoBruto, metas: [meta, meta] }, 'id viagem repetido em metas.'],
    [{ ...bolsoBruto, metas: [{ ...meta, alvo_cents: 0 }] }, 'Meta viagem: alvo_cents precisa ser inteiro maior que zero.'],
  ])('recusa com mensagem que cita item e campo (%#)', (bolso, msg) => {
    expect(validarArquivoConfiguracao({ ...arquivo, bolso })).toEqual({ ok: false, erro: msg })
  })
  it('aceita configuração versão 1 sem bolso e recusa bolso em versão 1 ou versão 3', () => {
    const v1 = validarArquivoConfiguracao({ ...arquivo, versao: 1, bolso: undefined })
    expect(v1.ok && v1.config.bolso).toBeNull()
    expect(validarArquivoConfiguracao({ ...arquivo, versao: 1 }).ok).toBe(false)
    expect(validarArquivoConfiguracao({ ...arquivo, versao: 3 }).ok).toBe(false)
  })
  it('o exemplo público docs/exemplo-configuracao.json é válido e traz o bolso', () => {
    const r = validarArquivoConfiguracao(exemplo)
    if (!r.ok) throw new Error(r.erro)
    expect(r.config.bolso?.itens.length).toBeGreaterThan(0)
    expect(r.config.bolso?.metas.length).toBeGreaterThan(0)
  })
  it('categoria_gasto da mesma linha é aceita (alimentacao com Restaurante)', () => {
    const b = ler({ ...bolsoBruto, itens: [{ ...bolsoBruto.itens[2], categoria_gasto: 'Restaurante' }] })
    expect(b.itens[0].categoria_gasto).toBe('Restaurante')
  })
})

describe('visão do mês (RN33 a RN39)', () => {
  it('mapeia categorias de gasto; desconhecida soma em Outros (CA53, CA54)', () => {
    expect(chaveDoGasto('Mercado')).toBe('alimentacao')
    expect(chaveDoGasto('Restaurante')).toBe('alimentacao')
    expect(chaveDoGasto('Pet')).toBe('outros')
    const r = resumoDoMes(ler(bolsoBruto), [gasto('a', '2026-12-02', 'Mercado', 3000), gasto('b', '2026-12-03', 'Restaurante', 2000), gasto('c', '2026-12-04', 'Pet', 900)], [], '2026-12')
    expect(r.realPorChave.alimentacao).toBe(5000)
    expect(r.realPorChave.outros).toBe(900)
  })
  it('planejado soma só itens eu e ativos (CA55)', () => {
    const b: Bolso = { renda_mensal_cents: 0, metas: [], itens: [item('a', 'lazer', 'eu', true, 1000), item('b', 'lazer', 'eu', false, 500), item('c', 'lazer', 'outro', true, 700)] }
    expect(resumoDoMes(b, [], [], '2026-12').planejado).toBe(1000)
  })
  it('gasto de outro mês não entra (CA56: dia lógico 31/12 fica em dezembro)', () => {
    const r = resumoDoMes(ler(bolsoBruto), [gasto('a', '2026-12-31', 'Lazer', 5000)], [], '2027-01')
    expect(r.real).toBe(0)
  })
  it('sobra planejada e real (CA57)', () => {
    const b: Bolso = { renda_mensal_cents: 300000, itens: [item('a', 'moradia', 'eu', true, 120000)], metas: [{ ...meta, alvo_cents: 5000000, aporte_mensal_cents: 50000 }] }
    const r = resumoDoMes(b, [gasto('g', '2026-12-05', 'Moradia', 80000)], [aporte('x', '2026-12-05', 10000)], '2026-12')
    expect(r.sobraPlanejada).toBe(130000)
    expect(r.sobraReal).toBe(210000)
    expect(r.metasPedemAMais).toBe(0)
  })
  it('aviso quando as metas pedem mais do que sobra (CA59)', () => {
    const b: Bolso = { renda_mensal_cents: 300000, itens: [item('a', 'moradia', 'eu', true, 120000)], metas: [{ ...meta, alvo_cents: 5000000, aporte_mensal_cents: 200000 }] }
    expect(resumoDoMes(b, [], [], '2026-12').metasPedemAMais).toBe(20000)
  })
  it('referência: total estimado e morando sozinho, sem mexer na sobra (CA60)', () => {
    const b: Bolso = { renda_mensal_cents: 10000, metas: [], itens: [item('a', 'lazer', 'eu', true, 1000), item('b', 'saude', 'outro', true, 2000), item('c', 'moradia', 'outro', false, 5000), item('d', 'outros', 'eu', false, 700)] }
    const r = resumoDoMes(b, [], [], '2026-12')
    expect(r.totalEstimado).toBe(3000)
    expect(r.morandoSozinho).toBe(8000)
    expect(r.sobraReal).toBe(10000)
    expect(r.sobraPlanejada).toBe(9000)
  })
  it('possível lançamento em dobro: automático e manual iguais no mês (CA69)', () => {
    const lista = [gasto('fixo:2026-12:streaming', '2026-12-10', 'Assinaturas', 2990), gasto('m', '2026-12-11', 'Assinaturas', 2990), gasto('n', '2026-12-11', 'Lazer', 2990)]
    expect(possiveisDobros(lista, '2026-12').map((e) => e.id)).toEqual(['fixo:2026-12:streaming'])
    expect(possiveisDobros(lista.slice(0, 1), '2026-12')).toEqual([])
  })
})

describe('fixos do mês (RN41, RN42)', () => {
  it('só itens eu, ativos e automáticos; entra no dia do item (CA61, CA63)', () => {
    const b = ler({ ...bolsoBruto, itens: [...bolsoBruto.itens, { ...bolsoBruto.itens[0], id: 'manual', lancamento: undefined }] })
    expect(fixosDoMes(b, '2026-12-09').map((f) => [f.id, f.devido])).toEqual([['fixo:2026-12:streaming', false]])
    expect(fixosDoMes(b, '2026-12-10')[0]).toMatchObject({ devido: true, dia: '2026-12-10', valor: 2990, categoria: 'Assinaturas' })
  })
  it('dia 31 em fevereiro vira o último dia (CA62)', () => {
    const b = ler(comItem({ dia: 31 }))
    expect(fixosDoMes(b, '2027-02-28')[0]).toMatchObject({ dia: '2027-02-28', devido: true })
    expect(fixosDoMes(b, '2027-02-27')[0].devido).toBe(false)
  })
})

describe('metas (RN51 a RN53)', () => {
  it('progresso, falta e previsão do exemplo (CA73)', () => {
    const e = estadoMeta(meta, [aporte('a', '2026-12-07', 10000)], '2026-12')
    expect(e).toMatchObject({ guardado: 35000, falta: 65000, concluida: false, previsao: 'mai/2027' })
  })
  it('sem aporte planejado não há previsão (CA74)', () => {
    expect(estadoMeta({ ...meta, aporte_mensal_cents: 0 }, [], '2026-12').previsao).toBeNull()
  })
  it('aporte que passa do alvo conclui com a data dele e mostra o excedente (CA75)', () => {
    const m = { ...meta, guardado_inicial_cents: 95000 }
    const e = estadoMeta(m, [aporte('a', '2026-12-05', 8000)], '2026-12')
    expect(e).toMatchObject({ concluida: true, alem: 3000, pct: 100, previsao: null })
    expect(e.aporteQueConcluiu?.day).toBe('2026-12-05')
    const b: Bolso = { renda_mensal_cents: 300000, itens: [], metas: [m] }
    expect(resumoDoMes(b, [], [aporte('a', '2026-12-05', 8000)], '2026-12').aportesPlanejados).toBe(0)
  })
  it('configuração com inicial maior ou igual ao alvo nasce concluída e sem bônus (CA76)', () => {
    const m = { ...meta, guardado_inicial_cents: 100000 }
    expect(estadoMeta(m, [], '2026-12')).toMatchObject({ concluida: true, aporteQueConcluiu: null })
    expect(metasConcluidasNoDia([m], [aporte('a', '2026-12-07', 100)], '2026-12-07')).toEqual([])
  })
  it('valida valor e data do aporte (CA72)', () => {
    expect(validarAporte('100,00', '2026-12-07', '2026-12-07')).toEqual({ ok: true, cents: 10000, day: '2026-12-07' })
    expect(validarAporte('0', '2026-12-07', '2026-12-07').ok).toBe(false)
    expect(validarAporte('10', '2026-12-08', '2026-12-07')).toEqual({ ok: false, erro: 'Escolha uma data entre 06/11 e hoje.' })
    expect(validarAporte('10', '2026-10-28', '2026-12-07').ok).toBe(false)
    expect(validarAporte('10', '2026-11-06', '2026-12-07').ok).toBe(true)
  })
})

describe('XP de poupança (RN55)', () => {
  const dia = { day: '2026-12-07', morning: null, night: null, goals: [], hasWeight: false, water: null }
  it('dois aportes no dia dão um evento de 15 na área geral (CA78)', () => {
    const ev = eventosXpDoDia({ ...dia, aportes: 2 })
    expect(ev).toEqual([{ id: 'savings_deposit:2026-12-07', day: '2026-12-07', area_slug: null, points: 15, reason: 'savings_deposit', source_id: '2026-12-07' }])
  })
  it('aporte que conclui soma 15 + 50 (CA79)', () => {
    const ev = eventosXpDoDia({ ...dia, aportes: 1, metasConcluidas: ['viagem'] })
    expect(ev.map((e) => e.id)).toEqual(['savings_deposit:2026-12-07', 'savings_goal_done:viagem'])
    expect(somaXp(ev)).toBe(65)
  })
  it('respeita o teto diário de 400 (CA80)', () => {
    const metas = Array.from({ length: 13 }, (_, i) => ({ id: `${i}`, title: 'x', done: true, position: 1, day: dia.day, area_slug: 'treino', updated_at: '' }))
    const base = eventosXpDoDia({ ...dia, goals: metas as never }) // 13 x 15 = 195
    const com = eventosXpDoDia({ ...dia, goals: [...metas, ...metas.slice(0, 13)].map((g, i) => ({ ...g, id: `${i}` })) as never, aportes: 1 })
    expect(somaXp(base)).toBe(195)
    expect(somaXp(com)).toBe(400) // 26 x 15 = 390 + 10 do aporte (corte no teto)
  })
})

describe('sobra prevista no fim do mês (M5)', () => {
  const doExemplo = (validarArquivoConfiguracao(exemplo) as { ok: true; config: { bolso: Bolso } }).config.bolso
  const noite = (id: string, day: string, category: string, cents: number): Expense => ({ ...gasto(id, day, category, cents), checkin_id: `${day}:night` })
  it('exemplo público em 7/12: 3.000,00 − 568,90 − 350,00 = 2.081,10', () => {
    const dias = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']
    const gastos = [
      ...dias.flatMap((d, i) => [noite(`m${i}`, d, 'Mercado', 5000), noite(`t${i}`, d, 'Transporte', 1000)]),
      gasto('fixo:2026-12:natacao', '2026-12-05', 'Saúde', 9900),
    ]
    const r = resumoDoMes(doExemplo, gastos, [], '2026-12')
    expect(r.real).toBe(33900)
    expect(r.planejado).toBe(45050)
    expect(r.aportesPlanejados).toBe(35000)
    expect(sobraPrevista(r)).toBe(208110)
  })
  it('aporte do mês acima do planejado conta pelo valor guardado', () => {
    const r = resumoDoMes(doExemplo, [], [aporte('a', '2026-12-02', 50000)], '2026-12')
    expect(sobraPrevista(r)).toBe(300000 - 45050 - 50000)
  })
  it('fica negativa quando o real passa da renda', () => {
    const b: Bolso = { renda_mensal_cents: 100000, metas: [], itens: [item('a', 'moradia', 'eu', true, 80000)] }
    const r = resumoDoMes(b, [gasto('g', '2026-12-05', 'Moradia', 90000), gasto('h', '2026-12-06', 'Lazer', 30000)], [], '2026-12')
    expect(sobraPrevista(r)).toBe(-20000)
  })
})
