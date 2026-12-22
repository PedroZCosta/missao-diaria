import { describe, expect, it } from 'vitest'
import {
  CHAVES, contaDaSobra, fixosDoMes, gastosDaChave, ignorarPar, lerBolso, marcaDoPar, oQueMaisPesa, origemDoArquivo, provaveisRepetidos, resumoDoMes,
  sobraPrevista, textoDaOrigem, type Bolso, type ItemBolso, type TipoSobra,
} from './bolso'
import { validarPersonalizacao } from './personalizacao'
import type { Expense, SavingsDeposit } from './tipos'

// Adendo 2 ("Bolso que se explica"): dados inventados, os do exemplo da seção B7 da spec.
const HOJE = '2026-12-09'
const MES = '2026-12'
const it_ = (id: string, nome: string, categoria: ItemBolso['categoria'], valor: number, extra: Partial<ItemBolso> = {}): ItemBolso =>
  ({ id, nome, categoria, pago_por: 'eu', ativo: true, lancamento: 'manual', dia: 1, calculo: { tipo: 'fixo', valor_cents: valor, quantidade_mes: 1 }, ...extra })
const bolso: Bolso = {
  renda_mensal_cents: 300000,
  itens: [
    it_('aluguel', 'Aluguel', 'moradia', 100000, { lancamento: 'automatico', dia: 5 }),
    it_('luz', 'Luz', 'moradia', 20000),
    it_('mercado', 'Mercado', 'alimentacao', 80000),
    it_('onibus', 'Ônibus', 'transporte', 30000),
    it_('lazer', 'Lazer', 'lazer', 30000),
    it_('streaming', 'Streaming', 'assinaturas', 2990, { lancamento: 'automatico', dia: 15 }),
    it_('musica', 'Música', 'assinaturas', 2990, { lancamento: 'automatico', dia: 20 }),
  ],
  metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 5000000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
}
let seq = 0
const g = (day: string, category: string, amount_cents: number, note: string | null = null, id = `g${seq++}`): Expense =>
  ({ id, day, category, amount_cents, note, checkin_id: null, updated_at: `${day}T12:00:${String(seq % 60).padStart(2, '0')}.000Z` })
const aporte = (id: string, day: string, amount_cents: number, meta_id = 'viagem'): SavingsDeposit =>
  ({ id, meta_id, amount_cents, day, registered_day: day, created_at: `${day}T12:00:00.000Z`, updated_at: `${day}T12:00:00.000Z` })

const fixoAluguel = g('2026-12-05', 'Moradia', 100000, 'Aluguel', 'fixo:2026-12:aluguel')
const aluguelAMao = g('2026-12-06', 'Moradia', 100000, 'Aluguel', 'manual-aluguel')
const gastos: Expense[] = [
  fixoAluguel, aluguelAMao, g('2026-12-02', 'Moradia', 20000, 'Luz'),
  ...Array.from({ length: 23 }, (_, i) => g(`2026-12-0${1 + (i % 9)}`, i % 2 ? 'Mercado' : 'Restaurante', 5000)),
  ...Array.from({ length: 7 }, () => g('2026-12-03', 'Transporte', 4000)), g('2026-12-04', 'Transporte', 7000),
  ...Array.from({ length: 4 }, () => g('2026-12-07', 'Lazer', 5000)),
  g('2026-11-30', 'Lazer', 99900), // mês passado: fora da conta
]
const aportes = [aporte('a1', '2026-12-04', 10000)]
const resumo = resumoDoMes(bolso, gastos, aportes, MES)
const conta = (tipo: TipoSobra, e = gastos, a = aportes, b = bolso) => contaDaSobra(tipo, resumoDoMes(b, e, a, MES), b, e, a, MES)

describe('De onde vem: aba Real (RN353, CA377, CA378)', () => {
  const c = conta('real')
  it('linhas em ordem, com quantidade e fixos já lançados, fechando em menos mil', () => {
    expect(c.renda).toBe(300000)
    expect(c.linhas.map((l) => [l.nome, l.valor, l.detalhe])).toEqual([
      ['Moradia e contas', 220000, '3 gastos · inclui R$ 1.000,00 de 1 fixo já lançado'],
      ['Alimentação', 115000, '23 gastos'],
      ['Transporte', 35000, '8 gastos'],
      ['Lazer e pessoal', 20000, '4 gastos'],
      ['Guardado nas metas', 10000, '1 valor'],
    ])
    expect(c.total).toBe(-100000)
    expect(c.total).toBe(resumo.sobraReal)
  })
  it('Assinaturas ainda por vir não entra na conta real, e os pendentes são os dias 15 e 20', () => {
    expect(c.linhas.some((l) => l.id === 'assinaturas')).toBe(false)
    const pendentes = fixosDoMes(bolso, HOJE).filter((f) => !f.devido)
    expect(pendentes.map((f) => [+f.dia.slice(8), f.valor])).toEqual([[15, 2990], [20, 2990]])
    expect(c.semGasto).toEqual(['Assinaturas'])
  })
  it('sobra negativa: o que mais pesa e acima do plano (RN365, CA394)', () => {
    expect(oQueMaisPesa(c).map((l) => l.nome)).toEqual(['Moradia e contas', 'Alimentação', 'Transporte'])
    expect(c.acimaDoPlano).toEqual([
      { nome: 'Moradia e contas', excesso: 100000 }, { nome: 'Alimentação', excesso: 35000 }, { nome: 'Transporte', excesso: 5000 },
    ])
  })
  it('apagar o aluguel lançado à mão leva a sobra real a zero (B7)', () => {
    const sem = conta('real', gastos.filter((e) => e.id !== aluguelAMao.id))
    expect(sem.linhas[0]).toMatchObject({ nome: 'Moradia e contas', valor: 120000, quantidade: 2 })
    expect(sem.total).toBe(0)
  })
  it('mês sem gastos: nenhuma linha de categoria e a sobra real igual à renda menos o guardado (RN364, CA393)', () => {
    const vazio = conta('real', [], [])
    expect(vazio.linhas).toEqual([])
    expect(vazio.total).toBe(300000)
  })
})

describe('De onde vem: abas Planejada e Prevista (RN354, RN355, CA379, CA380)', () => {
  it('Planejada fecha em R$ 190,20, com itens e metas', () => {
    const c = conta('planejada')
    expect(c.linhas.map((l) => [l.nome, l.valor, l.detalhe])).toEqual([
      ['Moradia e contas', 120000, '2 itens'],
      ['Alimentação', 80000, '1 item'],
      ['Transporte', 30000, '1 item'],
      ['Lazer e pessoal', 30000, '1 item'],
      ['Assinaturas', 5980, '2 itens'],
      ['Guardar nas metas', 15000, '1 meta'],
    ])
    expect(c.total).toBe(19020)
    expect(c.total).toBe(resumo.sobraPlanejada)
  })
  it('Prevista explica pelo real ou pelo plano e fecha em menos R$ 1.209,80, igual ao número grande', () => {
    const c = conta('prevista')
    expect(c.linhas.map((l) => [l.nome, l.valor, l.detalhe])).toEqual([
      ['Moradia e contas', 220000, 'já saiu R$ 2.200,00 · R$ 1.000,00 acima do plano'],
      ['Alimentação', 115000, 'já saiu R$ 1.150,00 · R$ 350,00 acima do plano'],
      ['Transporte', 35000, 'já saiu R$ 350,00 · R$ 50,00 acima do plano'],
      ['Lazer e pessoal', 30000, 'já saiu R$ 200,00 · ainda vai sair R$ 100,00'],
      ['Assinaturas', 5980, 'já saiu R$ 0,00 · ainda vai sair R$ 59,80'],
      ['Metas', 15000, 'já guardou R$ 100,00 · ainda vai guardar R$ 50,00'],
    ])
    expect(c.total).toBe(-120980)
    expect(c.total).toBe(sobraPrevista(resumo))
  })
  it('categoria sem plano aparece como fora do plano, e não na Planejada (EB20)', () => {
    const e = [g('2026-12-05', 'Pet', 3000)]
    expect(conta('prevista', e).linhas.find((l) => l.id === 'outros')?.detalhe).toBe('já saiu R$ 30,00 · fora do plano')
    expect(conta('planejada', e).linhas.some((l) => l.id === 'outros')).toBe(false)
  })
})

/** Gerador simples com semente, para o teste de propriedade ser repetível. */
function aleatorio(semente: number) {
  let x = semente
  return (n: number) => {
    x = (x * 1103515245 + 12345) % 2147483648
    return x % n
  }
}

describe('fechamento centavo a centavo (RN356, CA381)', () => {
  const categorias = ['Mercado', 'Restaurante', 'Transporte', 'Moradia', 'Saúde', 'Lazer', 'Estudo', 'Outros', 'Assinaturas', 'Pet', 'Antiga']
  it('em 300 meses gerados ao acaso, renda menos as linhas é o total, igual ao da tela, e as quantidades somam os gastos do mês', () => {
    for (let s = 1; s <= 300; s++) {
      const r = aleatorio(s)
      const b: Bolso = {
        renda_mensal_cents: r(3) === 0 ? 0 : r(900000),
        itens: Array.from({ length: r(10) }, (_, i) => it_(`i${i}`, `Item ${i}`, CHAVES[r(CHAVES.length)], 1 + r(90000), { pago_por: r(4) ? 'eu' : 'outro', ativo: r(5) > 0 })),
        metas: Array.from({ length: r(3) }, (_, i) => ({ id: `m${i}`, nome: `M${i}`, alvo_cents: 1 + r(200000), guardado_inicial_cents: r(100000), aporte_mensal_cents: r(30000), ativa: r(4) > 0 })),
      }
      const e = Array.from({ length: r(60) }, (_, i) => {
        const day = `2026-${r(6) ? '12' : '11'}-${String(1 + r(28)).padStart(2, '0')}`
        return g(day, categorias[r(categorias.length)], 1 + r(50000), null, r(5) ? `x${i}` : `fixo:2026-12:i${i}`)
      })
      const a = Array.from({ length: r(5) }, (_, i) => aporte(`a${i}`, `2026-${r(4) ? '12' : '11'}-0${1 + r(9)}`, 1 + r(40000), r(3) ? 'm0' : 'apagada'))
      const res = resumoDoMes(b, e, a, MES)
      const telas = { real: res.sobraReal, planejada: res.sobraPlanejada, prevista: sobraPrevista(res) }
      for (const tipo of ['real', 'planejada', 'prevista'] as const) {
        const c = contaDaSobra(tipo, res, b, e, a, MES)
        expect(c.renda - c.linhas.reduce((t, l) => t + l.valor, 0)).toBe(c.total)
        expect(c.total).toBe(telas[tipo])
        for (const l of c.linhas) expect(Number.isInteger(l.valor) && l.valor > 0).toBe(true)
      }
      const real = contaDaSobra('real', res, b, e, a, MES)
      const doMes = e.filter((x) => x.day.startsWith(MES))
      expect(real.linhas.filter((l) => l.id !== 'metas').reduce((t, l) => t + l.quantidade, 0)).toBe(doMes.filter((x) => x.amount_cents > 0).length)
      for (const l of real.linhas) if (l.id !== 'metas') expect(gastosDaChave(e, l.id, MES).reduce((t, x) => t + x.amount_cents, 0)).toBe(l.valor)
    }
  }, 30_000) // folga para a suíte completa em paralelo
})

describe('filtro por categoria (RN357, CA382, CA383)', () => {
  it('Alimentação traz Mercado e Restaurante; Outros traz também categorias fora da lista', () => {
    expect(gastosDaChave(gastos, 'alimentacao', MES)).toHaveLength(23)
    const pet = g('2026-12-08', 'Pet', 3000)
    expect(gastosDaChave([...gastos, pet], 'outros', MES).map((e) => e.category)).toEqual(['Pet'])
    expect(gastosDaChave(gastos, 'moradia', MES).reduce((s, e) => s + e.amount_cents, 0)).toBe(220000)
  })
})

describe('provável lançamento repetido (RN360, RN362, CA386, CA387, CA390)', () => {
  it('mesma categoria e mesmo valor: um par, com o nome do item', () => {
    const p = provaveisRepetidos(gastos, bolso, MES)
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ nome: 'Aluguel', valoresDiferentes: false })
    expect(p[0].fixo.id).toBe(fixoAluguel.id)
    expect(p[0].manual.id).toBe(aluguelAMao.id)
  })
  it('descrição igual ao nome do item, com valor diferente: par pelo critério (b); "Aluguel casa" não', () => {
    const diferente = g('2026-12-06', 'Moradia', 95000, ' aluguel ')
    expect(provaveisRepetidos([fixoAluguel, diferente], bolso, MES)[0]).toMatchObject({ valoresDiferentes: true })
    expect(provaveisRepetidos([fixoAluguel, g('2026-12-06', 'Moradia', 95000, 'Aluguel casa')], bolso, MES)).toEqual([])
    expect(provaveisRepetidos([fixoAluguel, g('2026-12-06', 'Moradia', 95000, 'ALÚGUEL')], bolso, MES)).toHaveLength(1)
  })
  it('dois fixos de R$ 29,90 e um gasto à mão de R$ 29,90: um aviso só (EB9)', () => {
    const lista = [
      g('2026-12-10', 'Assinaturas', 2990, 'Streaming', 'fixo:2026-12:streaming'), g('2026-12-10', 'Assinaturas', 2990, 'Música', 'fixo:2026-12:musica'),
      g('2026-12-11', 'Assinaturas', 2990), g('2026-12-11', 'Lazer', 2990),
    ]
    expect(provaveisRepetidos(lista, bolso, MES)).toHaveLength(1)
  })
  it('critério (a) vence o (b), e no mesmo critério vale o gasto lançado por último', () => {
    const porNome = g('2026-12-07', 'Moradia', 90000, 'Aluguel', 'por-nome')
    const porValor = g('2026-12-06', 'Moradia', 100000, null, 'por-valor')
    expect(provaveisRepetidos([fixoAluguel, porNome, porValor], bolso, MES)[0].manual.id).toBe('por-valor')
    const antigo = g('2026-12-06', 'Moradia', 100000, null, 'antigo')
    const novo = g('2026-12-08', 'Moradia', 100000, null, 'novo')
    expect(provaveisRepetidos([fixoAluguel, antigo, novo], bolso, MES)[0].manual.id).toBe('novo')
  })
  it('gasto de outro mês não forma par', () => {
    expect(provaveisRepetidos([fixoAluguel, g('2026-11-06', 'Moradia', 100000, 'Aluguel')], bolso, MES)).toEqual([])
  })
  it('"Não é repetido" cala o par; se o gasto à mão muda de valor, a marca deixa de valer', () => {
    const [p] = provaveisRepetidos(gastos, bolso, MES)
    const marca = marcaDoPar(p, MES)
    expect(provaveisRepetidos(gastos, bolso, MES, [marca])).toEqual([])
    const mudado = gastos.map((e) => (e.id === aluguelAMao.id ? { ...e, amount_cents: 99000 } : e))
    expect(provaveisRepetidos(mudado, bolso, MES, [marca])).toHaveLength(1) // volta pelo critério (b)
  })
  it('marcas de meses anteriores ao mês passado são descartadas ao gravar uma nova', () => {
    const velha = { fixo_id: 'f', gasto_id: 'x', amount_cents: 1, category: 'Lazer', note: null, mes: '2026-10' }
    const recente = { ...velha, gasto_id: 'y', mes: '2026-11' }
    const nova = { ...velha, gasto_id: 'z', mes: MES }
    expect(ignorarPar([velha, recente], nova, HOJE).map((m) => m.gasto_id)).toEqual(['y', 'z'])
  })
})

describe('origem da renda (RN363, CA391, CA396)', () => {
  const base = { renda_mensal_cents: 300000, itens: [], metas: [] }
  it('só o nome do arquivo, sem pasta, cortado em 120 caracteres', () => {
    expect(origemDoArquivo('C:\\Users\\x\\configuracao.json', '2026-12-03T15:00:00.000Z')?.arquivo).toBe('configuracao.json')
    expect(origemDoArquivo('/home/x/<script>.json', '2026-12-03T15:00:00.000Z')?.arquivo).toBe('<script>.json')
    expect([...(origemDoArquivo(`${'é'.repeat(130)}.json`, '2026-12-03T15:00:00.000Z')?.arquivo ?? '')]).toHaveLength(120)
  })
  it('lerBolso aceita a origem válida e ignora a inválida sem recusar o arquivo', () => {
    const ok = lerBolso({ ...base, origem: { arquivo: 'configuracao.json', importado_em: '2026-12-03T15:00:00.000Z' } }) as Bolso
    expect(ok.origem).toEqual({ arquivo: 'configuracao.json', importado_em: '2026-12-03T15:00:00.000Z' })
    expect((lerBolso({ ...base, origem: { arquivo: 'a.json', importado_em: 'ontem' } }) as Bolso).origem).toBeNull()
    expect((lerBolso({ ...base, origem: { arquivo: '', importado_em: '2026-12-03T15:00:00.000Z' } }) as Bolso).origem).toBeNull()
    expect('origem' in (lerBolso(base) as Bolso)).toBe(false)
  })
  it('a configuração com origem passa pela validação de backup e sincronização', () => {
    const r = validarPersonalizacao({ nome: 'Ana', bolso: { ...base, origem: { arquivo: 'c.json', importado_em: '2026-12-03T15:00:00.000Z' } } })
    expect(r.ok && r.config.bolso?.origem?.arquivo).toBe('c.json')
  })
  it('texto da linha Renda, com e sem origem', () => {
    expect(textoDaOrigem({ arquivo: 'configuracao.json', importado_em: '2026-12-03T15:00:00.000Z' })).toMatch(/^do arquivo configuracao\.json, importado em 03\/12\/2026$/)
    expect(textoDaOrigem(undefined)).toBe('do arquivo de orçamento (data da importação não registrada)')
    expect(textoDaOrigem(null)).toBe('definida no app')
  })
})
