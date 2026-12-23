import { describe, expect, it } from 'vitest'
import { somarDias } from '../datas'
import { analisarPeso, estimarGasto, marcarSuspeitos, MIN_DIAS_COMPLETOS_GASTO } from './balanca'
import { avaliarMicronutrientes, escolhasPadrao, totaisVazios, totalRefeicao } from './contas'
import { aderenciaSemana, comidoDaRefeicao, compararComPlano, diasDaSemanaAte, mediaDeTotais, novoRegistro, resumirDia } from './registros'
import { ctx, PLANO, TABELA } from './teste/contexto'
import type { RegistroRefeicao } from './tipos'

const AGORA = new Date('2026-12-23T12:00:00Z')
const ref = (id: string) => PLANO.refeicoes.find((r) => r.id === id)!
const reg = (dia: string, refeicaoId: string, extra: Partial<RegistroRefeicao> = {}): RegistroRefeicao => ({ ...novoRegistro({ dia, refeicaoId, planoId: 'p1', estado: 'segui', agora: AGORA }), ...extra })
const kcal = (id: string, g: number) => (TABELA.get(id)!.por100.kcal! * g) / 100

describe('registros e plano contra comido', () => {
  const almocoPlano = totalRefeicao(ref('almoco'), escolhasPadrao(), ctx()).valores.kcal

  it('segui: comido igual ao plano; troquei: tira os desmarcados e soma os extras', () => {
    expect(comidoDaRefeicao(ref('almoco'), reg('2026-12-22', 'almoco'), ctx())!.valores.kcal).toBeCloseTo(almocoPlano, 9)
    // troquei o frango (item 1) por 2 conchas de feijão (140 g cada)
    const troca = reg('2026-12-22', 'almoco', { estado: 'troquei', desmarcados: [1], extras: [{ tipo: 'alimento', alimentoId: 'taco-561', quantidade: 2, medida: 'concha' }], motivo: 'rua' })
    expect(comidoDaRefeicao(ref('almoco'), troca, ctx())!.valores.kcal).toBeCloseTo(almocoPlano - kcal('taco-410', 160) + kcal('taco-561', 280), 9)
    // "segui" ignora desmarcados
    expect(comidoDaRefeicao(ref('almoco'), { ...troca, estado: 'segui', extras: [] }, ctx())!.valores.kcal).toBeCloseTo(almocoPlano, 9)
  })

  it('saí do plano: no lugar (todos desmarcados) com texto livre, ou a mais', () => {
    const itens = ref('jantar').variantes[0].itens.map((_, i) => i)
    const lugar = reg('2026-12-22', 'jantar', { estado: 'sai', desmarcados: itens, extras: [{ tipo: 'livre', descricao: 'Churrasco', kcal: 1100 }], motivo: 'social' })
    const t = comidoDaRefeicao(ref('jantar'), lugar, ctx())!
    expect(t.valores.kcal).toBe(1100)
    // texto livre só tem kcal: o resto fica sem dado
    expect(t.semDado.proteina).toBe(1)
    const aMais = reg('2026-12-22', 'jantar', { estado: 'sai', extras: [{ tipo: 'alimento', alimentoId: 'taco-495', quantidade: 40, medida: 'g' }] })
    expect(comidoDaRefeicao(ref('jantar'), aMais, ctx())!.valores.kcal).toBeCloseTo(totalRefeicao(ref('jantar'), escolhasPadrao(), ctx()).valores.kcal + kcal('taco-495', 40), 9)
    // só escolhas, sem estado: não conta como comido
    expect(comidoDaRefeicao(ref('jantar'), { ...aMais, estado: null }, ctx())).toBeNull()
  })

  it('resumo do dia: plano com as escolhas, plano das registradas e comido', () => {
    const dia = '2026-12-22'
    const regs = [
      reg(dia, 'desjejum'),
      reg(dia, 'almoco', { escolhas: { variante: 0, opcoes: { 0: 2 }, assado: {} } }),
      reg('2026-12-21', 'jantar'),
    ]
    const r = resumirDia(PLANO, dia, regs, ctx())
    expect(r.registradas).toEqual(['desjejum', 'almoco'])
    expect(r.completo).toBe(false)
    expect(r.diferencaKcal).toBeCloseTo(0, 9)
    // a batata doce escolhida no almoço entra também no plano do dia
    expect(r.plano.valores.kcal - r.porRefeicao.reduce((s, x) => s + x.plano.valores.kcal, 0)).toBeCloseTo(0, 9)
    expect(r.porRefeicao[1].plano.valores.kcal).toBeCloseTo(almocoPlano - kcal('taco-3', 90) + kcal('taco-88', 140), 9)
    expect(compararComPlano(r.diferencaKcal)).toEqual({ situacao: 'dentro', kcal: 0 })
    expect(compararComPlano(-250.4)).toEqual({ situacao: 'abaixo', kcal: 250 })
    const media = mediaDeTotais([r.comido, r.comido])
    expect(media.valores.kcal).toBeCloseTo(r.comido.valores.kcal, 9)
  })

  it('média da semana: as contagens de "sem dado" ficam por dia, não somadas', () => {
    const dia = (sem: number, com: number) => {
      const t = totaisVazios()
      t.valores.vitaminaC = 30
      t.semDado.vitaminaC = sem
      t.comDado.vitaminaC = com
      return t
    }
    const sete = Array.from({ length: 7 }, () => dia(1, 9))
    const media = mediaDeTotais(sete)
    expect(media.valores.vitaminaC).toBeCloseTo(30, 9)
    expect(media.semDado.vitaminaC).toBe(1)
    expect(media.comDado.vitaminaC).toBe(9)
    // um item sem dado por dia não deixa a média "parcial" (somado daria 7)
    expect(avaliarMicronutrientes(media, ['vitaminaC'])[0].parcial).toBe(false)
    // nutriente com dado em um dia só continua com dado na média
    expect(mediaDeTotais([dia(0, 1), dia(2, 0), dia(2, 0)]).comDado.vitaminaC).toBe(1)
  })

  it('aderência da semana: N de M refeições registradas ficaram no plano', () => {
    const dias = diasDaSemanaAte('2026-12-23')
    expect(dias).toEqual(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'])
    const regs = [
      reg('2026-12-17', 'desjejum'), reg('2026-12-17', 'almoco', { estado: 'troquei', motivo: 'fome' }),
      reg('2026-12-18', 'jantar', { estado: 'sai', motivo: 'social' }), reg('2026-12-19', 'jantar', { estado: 'sai', motivo: 'social' }),
      reg('2026-12-20', 'lanche', { estado: null }), reg('2026-12-10', 'desjejum'),
    ]
    const a = aderenciaSemana(regs, dias, PLANO.refeicoes.length)
    expect(a).toMatchObject({ segui: 1, troquei: 1, sai: 2, registradas: 4, noPlano: 2, possiveis: 28, semRegistro: 24 })
    expect(a.motivos).toEqual([{ motivo: 'social', vezes: 2 }, { motivo: 'fome', vezes: 1 }])
  })
})

describe('peso de tendência, ritmo e projeção', () => {
  // pesagens fictícias: perda reta de 0,1 kg por dia, com um salto irreal no 10º dia
  const pontos = Array.from({ length: 21 }, (_, i) => ({ dia: somarDias('2026-01-01', i), kg: Math.round((90 - 0.1 * i) * 10) / 10 }))
  pontos[9] = { ...pontos[9], kg: 92.6 }

  it('marca o ponto do salto como suspeito e o deixa fora da conta', () => {
    expect(marcarSuspeitos(pontos).filter((p) => p.suspeito).map((p) => p.dia)).toEqual(['2026-01-10'])
    const a = analisarPeso(pontos, { metaKg: 86 })
    expect(a.usados).toHaveLength(20)
    expect(a.ritmoKgSemana).toBeCloseTo(-0.7, 6)
    expect(a.kgTendencia).toBeCloseTo(88.3, 6)
    expect(a.situacaoMeta).toBe('projetada')
    // (86 - 88,3) / -0,1 = 23 dias depois da última pesagem (21/01)
    expect(a.projecao!.dia).toBe('2026-02-13')
    expect(a.projecao!.semanas).toBeCloseTo(23 / 7, 4)
    // contando a suspeita, o ritmo muda
    expect(analisarPeso(pontos, { metaKg: 86, contarSuspeitos: true }).ritmoKgSemana).not.toBeCloseTo(-0.7, 3)
  })

  it('meta já alcançada, sem queda e poucos dados', () => {
    expect(analisarPeso(pontos, { metaKg: 95 }).situacaoMeta).toBe('ja-na-meta')
    const subindo = pontos.map((p, i) => ({ ...p, kg: 80 + 0.05 * i }))
    expect(analisarPeso(subindo, { metaKg: 70 })).toMatchObject({ situacaoMeta: 'sem-queda', projecao: null })
    expect(analisarPeso(pontos.slice(0, 2), { metaKg: 70 })).toMatchObject({ situacaoMeta: 'poucos-dados', ritmoKgSemana: null })
    expect(analisarPeso(pontos).situacaoMeta).toBe('sem-meta')
    expect(analisarPeso([]).kgTendencia).toBeNull()
  })

  it('gasto estimado: comido médio mais o déficit da balança, só com dias suficientes', () => {
    const analise = analisarPeso(pontos, { metaKg: 86 })
    const dias = (n: number) => Array.from({ length: n }, (_, i) => ({ dia: somarDias('2026-01-21', -i), completo: true, kcal: 2000 }))
    const g = estimarGasto({ analise, dias: dias(MIN_DIAS_COMPLETOS_GASTO), hoje: '2026-01-21', planoKcal: 2286, gastoFormulaKcal: 2890 })
    expect(g.disponivel).toBe(true)
    expect(g.deficitBalancaKcal).toBeCloseTo(770, 4)
    expect(g.gastoKcal).toBe(2770)
    // plano: 2.890 menos 2.286 = 604 kcal de déficit, contra 770 da balança
    expect(g.conclusao).toBe('balanca-mais-rapida')
    expect(g.ritmoPeloPlanoKgSemana).toBeCloseTo(-(604 * 7) / 7700, 6)
    const pouco = estimarGasto({ analise, dias: dias(MIN_DIAS_COMPLETOS_GASTO - 1), hoje: '2026-01-21', planoKcal: 2286 })
    expect(pouco).toMatchObject({ disponivel: false, faltamDias: 1, gastoKcal: null })
    // dias fora da janela de 14 dias não contam
    const velhos = dias(7).map((d) => ({ ...d, dia: somarDias(d.dia, -30) }))
    expect(estimarGasto({ analise, dias: velhos, hoje: '2026-01-21', planoKcal: 2286 }).diasCompletos).toBe(0)
  })
})
