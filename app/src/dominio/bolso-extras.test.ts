import { describe, expect, it } from 'vitest'
import {
  carimbarExtras, comExtrasDe, comVinculo, juntarExtras, contaDaSobra, entradaIgual, estadoMeDevem, gastosParecidos, itensQueVoltaram, jaSaiuEAinda, lerBolso, resumoDoMes, sobraPrevista,
  validarEntrada, validarMeDevem, validarRecebi, type Bolso, type EntradaExtra, type ItemBolso, type MeDevem, type TipoSobra,
} from './bolso'
import type { Expense } from './tipos'

// Adendo 3, exemplo conferido da seção C7 (hoje 09/12/2026; tudo inventado).
const HOJE = '2026-12-09'
const MES = '2026-12'
const AGORA = '2026-12-09T12:00:00.000Z'
const it_ = (id: string, nome: string, categoria: ItemBolso['categoria'], valor: number, extra: Partial<ItemBolso> = {}): ItemBolso =>
  ({ id, nome, categoria, pago_por: 'eu', ativo: true, lancamento: 'manual', dia: 1, calculo: { tipo: 'fixo', valor_cents: valor, quantidade_mes: 1 }, ...extra })
const base: Bolso = {
  renda_mensal_cents: 300000,
  itens: [
    it_('aluguel', 'Aluguel', 'moradia', 100000, { lancamento: 'automatico', dia: 5 }),
    it_('luz', 'Luz', 'moradia', 20000),
    it_('mercado', 'Mercado', 'alimentacao', 80000),
    it_('onibus', 'Ônibus', 'transporte', 30000),
    it_('saidas', 'Saídas', 'lazer', 30000),
    it_('tatuagem', 'Tatuagem', 'lazer', 110000),
    it_('streaming', 'Streaming', 'assinaturas', 2990, { lancamento: 'automatico', dia: 15 }),
    it_('musica', 'Música', 'assinaturas', 2990, { lancamento: 'automatico', dia: 20 }),
  ],
  metas: [{ id: 'viagem', nome: 'Viagem', alvo_cents: 5000000, guardado_inicial_cents: 0, aporte_mensal_cents: 15000, ativa: true }],
}
let seq = 0
const g = (day: string, category: string, amount_cents: number, note: string | null = null, id = `g${++seq}`): Expense =>
  ({ id, day, category, amount_cents, note, checkin_id: null, updated_at: `${day}T12:00:00.000Z` })
const gastos: Expense[] = [
  g('2026-12-05', 'Moradia', 100000, 'Aluguel', 'fixo:2026-12:aluguel'), g('2026-12-02', 'Moradia', 20000, 'Luz'),
  g('2026-12-03', 'Mercado', 84000), g('2026-12-04', 'Transporte', 45000), g('2026-12-06', 'Lazer', 20000),
]
const entrada = (id: string, dia: string, valor_cents: number, descricao: string, extra: Partial<EntradaExtra> = {}): EntradaExtra =>
  ({ id, dia, valor_cents, descricao, tipo: 'outra', me_devem_id: null, paga: [], atualizado_em: AGORA, ...extra })
const pix = entrada('extrato:nuconta:x:e', '2026-12-05', 15000, 'Pix de Fulano de Tal', { tipo: 'reembolso' })
const ferias = entrada('ferias', '2026-12-20', 200000, 'Férias', { tipo: 'ferias' })
const tatuagemNasFerias = { ...ferias, paga: [{ item_id: 'tatuagem', mes: MES, gastos: [] }] }
const irmao: MeDevem = { id: 'irmao', quem: 'Irmão', valor_cents: 20000, desde: '2026-11-15', nota: null, atualizado_em: AGORA }
const com = (entradas: EntradaExtra[], me_devem: MeDevem[] = []): Bolso => ({ ...base, entradas_extras: entradas, me_devem })
const tres = (b: Bolso, e = gastos, hoje = HOJE) => {
  const r = resumoDoMes(b, e, [], MES, hoje)
  const conta = (t: TipoSobra) => contaDaSobra(t, r, b, e, [], MES, hoje)
  return { r, prevista: conta('prevista'), real: conta('real'), planejada: conta('planejada') }
}

describe('conta com entradas e "pago com" (RN383, RN387, CA421, CA426)', () => {
  it('sem entradas e sem vínculo, a fórmula de antes: menos R$ 1.099,80', () => {
    const { r, prevista } = tres(base)
    expect(sobraPrevista(r)).toBe(-109980)
    expect(prevista.total).toBe(-109980)
  })
  it('com as entradas e sem "pago com": prevista R$ 1.050,20 e real R$ 460,00 (Férias ainda não entrou)', () => {
    const { r, prevista, real } = tres(com([pix, ferias]))
    expect(prevista.total).toBe(105020)
    expect(real.total).toBe(46000)
    expect(r.metasPedemAMais).toBe(resumoDoMes(base, gastos, [], MES).metasPedemAMais)
    expect(r.extras.aindaVaiEntrar).toBe(200000)
  })
  it('em 20/12 a real inclui os R$ 2.000,00', () => {
    expect(tres(com([pix, ferias]), gastos, '2026-12-20').real.total).toBe(246000)
  })
  it('com a Tatuagem paga com Férias: prevista igual, real R$ 460,00 e planejada R$ 1.240,20', () => {
    const { prevista, real, planejada } = tres(com([pix, tatuagemNasFerias]))
    expect(prevista.total).toBe(105020)
    expect(real.total).toBe(46000)
    expect(planejada.total).toBe(124020)
  })
  it('em 21/12, Tatuagem paga e marcada no vínculo, fixos lançados e o Recebi do Irmão: real R$ 1.500,20 e prevista R$ 1.250,20', () => {
    const tatuagem = g('2026-12-21', 'Lazer', 110000, 'Estúdio Exemplo')
    const e = [...gastos, tatuagem, g('2026-12-15', 'Assinaturas', 2990, 'Streaming', 'fixo:2026-12:streaming'), g('2026-12-20', 'Assinaturas', 2990, 'Música', 'fixo:2026-12:musica')]
    const recebi = entrada('rec', '2026-12-10', 20000, 'Irmão (me devia)', { tipo: 'me_devem', me_devem_id: 'irmao' })
    const ligada = { ...ferias, paga: [{ item_id: 'tatuagem', mes: MES, gastos: [tatuagem.id] }] }
    const { real, prevista } = tres(com([pix, recebi, ligada], [irmao]), e, '2026-12-21')
    expect(real.total).toBe(150020)
    expect(prevista.total).toBe(125020)
  })
})

describe('"De onde vem" com entradas e "já saiu" (RN388, RN389, CA423, CA428, CA429)', () => {
  const { r, prevista } = tres(com([pix, tatuagemNasFerias]))
  it('linha das entradas e linhas da prevista como na tabela de C7', () => {
    expect(prevista.extras.total).toBe(105000)
    expect(prevista.extras.linhas.map((l) => l.detalhe)).toEqual(['Pix de Fulano de Tal R$ 150,00', 'Férias R$ 2.000,00, menos Tatuagem R$ 1.100,00, entra dia 20'])
    expect(prevista.linhas.map((l) => [l.nome, l.valor, l.detalhe])).toEqual([
      ['Moradia e contas', 120000, 'já saiu R$ 1.200,00 · ainda vai sair R$ 0,00'],
      ['Alimentação', 84000, 'já saiu R$ 840,00 · R$ 40,00 acima do plano'],
      ['Transporte', 45000, 'já saiu R$ 450,00 · R$ 150,00 acima do plano'],
      ['Lazer e pessoal', 30000, 'já saiu R$ 200,00 · ainda vai sair R$ 100,00 · sem Tatuagem (paga com Férias)'],
      ['Assinaturas', 5980, 'já saiu R$ 0,00 · ainda vai sair R$ 59,80'],
      ['Metas', 15000, 'já guardou R$ 0,00 · ainda vai guardar R$ 150,00'],
    ])
  })
  it('já saiu R$ 2.690,00 e ainda vai sair R$ 309,80, iguais no topo e na folha', () => {
    expect([prevista.jaSaiu, prevista.aindaVaiSair]).toEqual([269000, 30980])
    expect(jaSaiuEAinda(r)).toEqual({ jaSaiu: 269000, aindaVaiSair: 30980 })
  })
  it('propriedade: em cada aba, renda mais entradas menos as linhas é o total, igual às sobras do resumo', () => {
    for (const b of [base, com([pix]), com([pix, ferias]), com([pix, tatuagemNasFerias]), com([{ ...ferias, valor_cents: 100000, paga: tatuagemNasFerias.paga }])]) {
      for (const hoje of [HOJE, '2026-12-25']) {
        const t = tres(b, gastos, hoje)
        for (const c of [t.prevista, t.real, t.planejada]) expect(c.total).toBe(c.renda + c.extras.total - c.linhas.reduce((s, l) => s + l.valor, 0))
        expect(t.prevista.total).toBe(sobraPrevista(t.r))
        expect(t.real.total).toBe(t.r.sobraReal)
        expect(t.planejada.total).toBe(t.r.sobraPlanejada)
      }
    }
  })
})

describe('saldo da entrada e outros meses (RN386, CA425, CA427)', () => {
  it('entrada menor que o item: falta R$ 100,00 e contribui com menos R$ 100,00', () => {
    const curta = { ...tatuagemNasFerias, valor_cents: 100000 }
    const l = tres(com([curta])).prevista.extras.linhas[0]
    expect(l.valor).toBe(-10000)
    expect(l.falta).toBe(10000)
  })
  it('item que saiu do arquivo não pesa', () => {
    const b = { ...com([tatuagemNasFerias]), itens: base.itens.filter((i) => i.id !== 'tatuagem') }
    const l = tres(b).prevista.extras.linhas[0]
    expect(l.valor).toBe(200000)
    expect(l.detalhe).toContain('item que saiu do plano')
  })
  it('Férias de janeiro pagando a Tatuagem de dezembro: dezembro sem a Tatuagem e com o aviso; em janeiro contribui R$ 900,00', () => {
    const jan = { ...ferias, dia: '2027-01-10', paga: [{ item_id: 'tatuagem', mes: MES, gastos: [] }] }
    const dez = tres(com([jan])).prevista
    expect(dez.linhas.find((l) => l.id === 'lazer')?.valor).toBe(30000)
    expect(dez.outrosMeses).toBe('Pago com entradas de outros meses: Tatuagem R$ 1.100,00 (Férias de janeiro). Não está na conta acima.')
    const r = resumoDoMes(com([jan]), gastos, [], '2027-01', '2027-01-15')
    expect(r.extras.prevista).toBe(90000)
  })
  it('no mês seguinte, o item volta ao plano com aviso (CA424)', () => {
    expect(itensQueVoltaram(com([tatuagemNasFerias]), '2027-01-05')).toEqual(['Tatuagem'])
  })
  it('ligar a outra entrada troca o vínculo; o gasto parecido é sugerido', () => {
    const outra = entrada('outra', '2026-12-01', 150000, 'Venda')
    const lista = comVinculo([tatuagemNasFerias, outra], 'tatuagem', MES, { entradaId: 'outra', gastos: ['gx'] }, '2026-12-10T00:00:00.000Z')
    expect(lista.map((e) => e.paga.map((v) => v.item_id))).toEqual([[], ['tatuagem']])
    expect(lista[0].atualizado_em).toBe('2026-12-10T00:00:00.000Z')
    const parecido = g('2026-12-08', 'Lazer', 110000, 'Estúdio Exemplo')
    expect(gastosParecidos(base, base.itens[5], MES, [...gastos, parecido]).map((e) => e.id)).toEqual([parecido.id])
  })
})

describe('validação e me devem (RN381, RN390 a RN393, CA420, CA430, CA431, CA433)', () => {
  it('entrada: valor zero e descrição vazia não salvam; igual avisa', () => {
    const r = validarEntrada({ valor: '0', descricao: ' ', tipo: 'ferias', dia: '2026-12-20' }, HOJE)
    expect(r.ok).toBe(false)
    expect(!r.ok && Object.keys(r.erros).sort()).toEqual(['descricao', 'valor'])
    const v = validarEntrada({ valor: '2.000,00', descricao: 'Férias', tipo: 'ferias', dia: '2026-12-20' }, HOJE)
    expect(v.ok && v.entrada).toEqual({ valor_cents: 200000, descricao: 'Férias', tipo: 'ferias', dia: '2026-12-20' })
    expect(v.ok && entradaIgual([ferias], v.entrada)).toBe(true)
    expect(validarEntrada({ valor: '10', descricao: 'x', tipo: 'me_devem', dia: HOJE }, HOJE).ok).toBe(false)
  })
  it('me devem: quem vazio ou com 41 letras não salva; quanto abaixo do recebido avisa', () => {
    expect(validarMeDevem({ quem: '', valor: '200', desde: '2026-11-15', nota: '' }, HOJE).ok).toBe(false)
    expect(validarMeDevem({ quem: 'x'.repeat(41), valor: '200', desde: '2026-11-15', nota: '' }, HOJE).ok).toBe(false)
    const r = validarMeDevem({ quem: 'Irmão', valor: '100', desde: '2026-11-15', nota: '' }, HOJE, 15000)
    expect(!r.ok && r.erros.valor).toBe('Você já recebeu R$ 150,00 desta dívida.')
  })
  it('recebi: falta derivada, recebido em parte e valor acima do que falta', () => {
    const parte = entrada('r1', '2026-12-10', 10000, 'Irmão (me devia)', { tipo: 'me_devem', me_devem_id: 'irmao' })
    expect(estadoMeDevem(irmao, [parte])).toEqual({ recebido: 10000, falta: 10000, quitado: false, recebidoEm: '2026-12-10' })
    const r = validarRecebi('250,00', HOJE, irmao, 20000, HOJE)
    expect(!r.ok && r.erros.valor).toBe('O valor passa do que falta (R$ 200,00).')
  })
  it('"me devem" fica fora de toda conta', () => {
    expect(tres(com([pix], [irmao])).prevista.total).toBe(tres(com([pix])).prevista.total)
  })
  it('lerBolso descarta só o registro inválido e liga o recebimento a quem existe', () => {
    const b = lerBolso({
      renda_mensal_cents: 1000, itens: [], metas: [],
      entradas_extras: [pix, { ...ferias, valor_cents: 0 }, { ...ferias, id: 'z', me_devem_id: 'nao-existe' }],
      me_devem: [irmao, { ...irmao, id: 'b', quem: '' }],
      extrato: { contas_proprias: ['0123456789abcdef', 'nome em claro'], fontes_salario: [], periodos: [{ fonte: 'conta', de: '2026-07-01', ate: '2026-07-19' }], chave: '0f'.repeat(32) },
    })
    if (typeof b === 'string') throw new Error(b)
    expect(b.entradas_extras?.map((e) => [e.id, e.me_devem_id])).toEqual([[pix.id, null], ['z', null]])
    expect(b.me_devem?.map((m) => m.id)).toEqual(['irmao'])
    expect(b.extrato?.contas_proprias).toEqual(['0123456789abcdef'])
    // impressão sem chave é do SHA-256 sem sal de antes: sai; os períodos ficam
    const semChave = lerBolso({ renda_mensal_cents: 1000, itens: [], metas: [], extrato: { contas_proprias: ['0123456789abcdef'], fontes_salario: ['0123456789abcdef'], periodos: [{ fonte: 'conta', de: '2026-07-01', ate: '2026-07-19' }] } })
    expect(typeof semChave !== 'string' && semChave.extrato).toEqual({ contas_proprias: [], fontes_salario: [], periodos: [{ fonte: 'conta', de: '2026-07-01', ate: '2026-07-19' }] })
    // configuração antiga, sem os campos: nada aparece
    expect(lerBolso({ renda_mensal_cents: 1000, itens: [], metas: [] })).toEqual({ renda_mensal_cents: 1000, itens: [], metas: [] })
  })
  it('importar o arquivo de configuração mantém as entradas e os me devem do aparelho', () => {
    const doArquivo: Bolso = { ...base, renda_mensal_cents: 999, entradas_extras: [ferias] }
    const r = comExtrasDe(doArquivo, com([pix], [irmao]))
    expect(r.renda_mensal_cents).toBe(999)
    expect(r.entradas_extras).toEqual([pix])
    expect(r.me_devem).toEqual([irmao])
    expect(comExtrasDe(doArquivo, null).entradas_extras).toBeUndefined()
  })
})

describe('junção entre aparelhos: entradas e me devem por item, com lápide (Adendo 3, revisão de segurança)', () => {
  const DEPOIS = '2026-12-09T13:00:00.000Z'
  const MAIS = '2026-12-09T14:00:00.000Z'
  it('cada aparelho criou uma entrada: a junção tem as duas, nos dois sentidos', () => {
    const a = com([pix])
    const b = com([ferias], [irmao])
    const ab = juntarExtras(a, b)
    expect(ab.entradas_extras?.map((e) => e.id).sort()).toEqual([ferias.id, pix.id].sort())
    expect(ab.me_devem).toEqual([irmao])
    expect(juntarExtras(b, a).entradas_extras?.map((e) => e.id).sort()).toEqual(ab.entradas_extras?.map((e) => e.id).sort())
  })
  it('a mesma entrada editada nos dois: fica a de carimbo mais novo', () => {
    const velha = { ...ferias, valor_cents: 100 }
    const nova = { ...ferias, valor_cents: 999, atualizado_em: DEPOIS }
    expect(juntarExtras(com([nova]), com([velha])).entradas_extras).toEqual([nova])
    expect(juntarExtras(com([velha]), com([nova])).entradas_extras).toEqual([nova])
  })
  it('apagar deixa lápide; a lápide vence o registro mais velho e perde para a edição mais nova', () => {
    const antes = com([pix, ferias], [irmao])
    const apagou = carimbarExtras(antes, com([pix], []), DEPOIS)
    expect(apagou.apagados).toEqual([{ lista: 'entradas', id: ferias.id, em: DEPOIS }, { lista: 'me_devem', id: irmao.id, em: DEPOIS }])
    // o outro aparelho ainda tem as duas: não voltam
    const j = juntarExtras(antes, apagou)
    expect(j.entradas_extras?.map((e) => e.id)).toEqual([pix.id])
    expect(j.me_devem).toEqual([])
    // editada no outro aparelho depois de apagada aqui: volta, e a lápide sai
    const editada = { ...ferias, descricao: 'Férias de verão', atualizado_em: MAIS }
    const k = juntarExtras(com([pix, editada], [irmao]), apagou)
    expect(k.entradas_extras?.map((e) => e.descricao)).toEqual([pix.descricao, 'Férias de verão'])
    expect(k.apagados).toEqual([{ lista: 'me_devem', id: irmao.id, em: DEPOIS }])
  })
  it('desfazer e mudança sem carimbo (me devem apagado solta a entrada) ganham carimbo novo', () => {
    const recebida = entrada('r1', '2026-12-08', 5000, 'Irmão (me devia)', { tipo: 'me_devem', me_devem_id: irmao.id })
    const antes = com([recebida], [irmao])
    const solta = carimbarExtras(antes, com([{ ...recebida, me_devem_id: null }], []), DEPOIS)
    expect(solta.entradas_extras?.[0]).toMatchObject({ me_devem_id: null, atualizado_em: DEPOIS })
    const apagada = carimbarExtras(com([ferias]), com([]), DEPOIS)
    const devolvida = carimbarExtras(apagada, { ...apagada, entradas_extras: [ferias] }, MAIS)
    expect(devolvida.entradas_extras?.[0].atualizado_em).toBe(MAIS)
    expect(devolvida.apagados).toEqual([])
    // registro que não mudou fica com o carimbo dele
    expect(carimbarExtras(com([ferias]), com([ferias]), MAIS).entradas_extras?.[0].atualizado_em).toBe(AGORA)
  })
  it('extrato: chave e impressões do mais novo; os períodos se somam', () => {
    const p1 = { fonte: 'conta' as const, de: '2026-10-01', ate: '2026-10-31' }
    const p2 = { fonte: 'conta' as const, de: '2026-12-01', ate: '2026-12-08' }
    const a: Bolso = { ...base, extrato: { contas_proprias: ['aaaaaaaaaaaaaaaa'], fontes_salario: [], periodos: [p1], chave: '0a'.repeat(32), atualizado_em: AGORA } }
    const b: Bolso = { ...base, extrato: { contas_proprias: ['bbbbbbbbbbbbbbbb'], fontes_salario: [], periodos: [p2], chave: '0b'.repeat(32), atualizado_em: DEPOIS } }
    const esperado = { contas_proprias: ['bbbbbbbbbbbbbbbb'], fontes_salario: [], periodos: [p1, p2], chave: '0b'.repeat(32), atualizado_em: DEPOIS }
    expect(juntarExtras(a, b).extrato).toEqual(esperado)
    expect(juntarExtras(b, a).extrato).toEqual(esperado)
    expect(juntarExtras(base, a).extrato).toEqual(a.extrato)
  })
})
