import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  abrirDieta, apagarAlimentoProprio, apagarRegistro, arquivoDieta, exportarDieta, importarDieta, lerAjustes, lerTudo, listarAlimentosProprios,
  listarPlanos, planoEmUso, registrosDoDia, registrosEntre, salvarAjustes, salvarAlimentoProprio, salvarPlano, salvarRegistro, usarPlano, type BancoDieta,
} from './dieta'
import { ajustesVazios, criarAlimentoEstimado, criarAlimentoProprio, lerArquivoDieta, novoRegistro, serializarArquivoDieta, validarArquivoDieta } from '../dominio/dieta'
import { PLANO } from '../dominio/dieta/teste/contexto'

let db: BancoDieta
let n = 0
beforeEach(async () => {
  db = await abrirDieta(`teste-dieta-${n++}`)
})

const T1 = new Date('2026-11-14T10:00:00Z')
const T2 = new Date('2026-12-20T10:00:00Z')
const reg = (dia: string, refeicaoId: string) => novoRegistro({ dia, refeicaoId, planoId: 'p1', estado: 'segui', agora: T2 })

describe('banco da dieta separado', () => {
  it('salva o plano em uso e guarda o anterior com a data em que saiu de uso', async () => {
    expect(await planoEmUso(db)).toBeNull()
    const p1 = await salvarPlano(db, PLANO, T1, 'p1')
    expect(p1).toMatchObject({ id: 'p1', titulo: 'Plano alimentar, Definição', data: '2026-11-13', arquivadoEm: null })
    const p2 = await salvarPlano(db, { ...PLANO, titulo: 'Plano novo' }, T2, 'p2')
    expect((await planoEmUso(db))!.id).toBe('p2')
    const todos = await listarPlanos(db)
    expect(todos.map((p) => [p.id, p.arquivadoEm])).toEqual([['p2', null], ['p1', T2.toISOString()]])
    expect(todos[1].plano.refeicoes).toHaveLength(4)
    // voltar ao anterior
    await usarPlano(db, 'p1', T2)
    expect((await planoEmUso(db))!.id).toBe('p1')
    expect((await listarPlanos(db)).find((p) => p.id === p2.id)!.arquivadoEm).toBe(T2.toISOString())
    expect(await usarPlano(db, 'nao-existe', T2)).toBeNull()
  })

  it('ajustes: vazios sem nada gravado, e gravados por inteiro', async () => {
    expect(await lerAjustes(db)).toEqual(ajustesVazios())
    const aj = { ...ajustesVazios(), pesosMedida: { 'taco-52|fatia': 30 }, metaKg: 80 }
    await salvarAjustes(db, aj)
    expect(await lerAjustes(db)).toEqual(aj)
  })

  it('registros por dia e por período, com Desfazer', async () => {
    expect(await salvarRegistro(db, reg('2026-12-20', 'almoco'))).toBeNull()
    await salvarRegistro(db, reg('2026-12-21', 'almoco'))
    await salvarRegistro(db, reg('2026-12-23', 'jantar'))
    const anterior = await salvarRegistro(db, { ...reg('2026-12-20', 'almoco'), estado: 'troquei' })
    expect(anterior!.estado).toBe('segui')
    expect((await registrosDoDia(db, '2026-12-20')).map((r) => r.estado)).toEqual(['troquei'])
    expect((await registrosEntre(db, '2026-12-20', '2026-12-22')).map((r) => r.id).sort()).toEqual(['2026-12-20:almoco', '2026-12-21:almoco'])
    expect((await apagarRegistro(db, '2026-12-21:almoco'))!.id).toBe('2026-12-21:almoco')
    expect(await apagarRegistro(db, '2026-12-21:almoco')).toBeNull()
  })

  it('alimentos próprios de rótulo', async () => {
    const a = criarAlimentoProprio({ id: 'proprio-1', nome: ' Barra de proteína X ', por100: { kcal: 350, proteina: 30, sodio: Number.NaN } })
    expect(a).toMatchObject({ nome: 'Barra de proteína X', fonte: 'rótulo' })
    expect(a.por100.sodio).toBeNull()
    await salvarAlimentoProprio(db, a)
    expect(await listarAlimentosProprios(db)).toEqual([a])
    expect(await apagarAlimentoProprio(db, 'proprio-1')).toEqual(a)
    expect(await listarAlimentosProprios(db)).toEqual([])
  })

  it('exporta tudo num JSON e importa em outro banco igual', async () => {
    await salvarPlano(db, PLANO, T1, 'p1')
    await salvarPlano(db, PLANO, T2, 'p2')
    await salvarRegistro(db, { ...reg('2026-12-20', 'almoco'), estado: 'troquei', desmarcados: [1], extras: [{ tipo: 'livre', descricao: 'Pastel', kcal: 300 }], motivo: 'rua' })
    await salvarAlimentoProprio(db, criarAlimentoProprio({ id: 'proprio-1', nome: 'Barra', por100: { kcal: 350 } }))
    await salvarAjustes(db, { ...ajustesVazios(), confirmadas: ['marca:comp-iogurte-sabor-zero'], contarSuspeitos: true })
    const arq = await exportarDieta(db, T2)
    expect(arq).toMatchObject({ app: 'missao-diaria-dieta', versao: 1, exportadoEm: T2.toISOString() })
    const texto = serializarArquivoDieta(arq)
    const f = arquivoDieta(arq, '2026-12-20')
    expect(f.name).toBe('missao-diaria-dieta-2026-12-20.json')
    expect(await f.text()).toBe(texto)

    const lido = lerArquivoDieta(texto)
    expect(lido.ok).toBe(true)
    const outro = await abrirDieta(`teste-dieta-${n++}`)
    await salvarRegistro(outro, reg('2020-01-01', 'velho'))
    await importarDieta(outro, lido.ok ? lido.arquivo : (null as never))
    const [a, b] = await Promise.all([lerTudo(db), lerTudo(outro)])
    const ord = <T extends { id: string }>(l: T[]) => [...l].sort((x, y) => x.id.localeCompare(y.id))
    expect(ord(b.planos)).toEqual(ord(a.planos))
    expect(b.registros).toEqual(a.registros)
    expect(b.alimentos).toEqual(a.alimentos)
    expect(b.ajustes).toEqual(a.ajustes)
    expect(b.ajustes.contarSuspeitos).toBe(true)
  })

  it('ajustes sem "contar a pesagem suspeita" (gravados antes do campo) continuam válidos', async () => {
    await salvarPlano(db, PLANO, T1, 'p1')
    const arq = await exportarDieta(db, T2)
    expect(arq.ajustes.contarSuspeitos).toBeUndefined()
    expect(validarArquivoDieta(arq).ok).toBe(true)
    expect(validarArquivoDieta({ ...arq, ajustes: { ...arq.ajustes, contarSuspeitos: 'sim' } }).ok).toBe(false)
  })

  it('recusa arquivo de outro app, de versão mais nova, quebrado ou com registro incompleto', async () => {
    await salvarPlano(db, PLANO, T1, 'p1')
    const arq = await exportarDieta(db, T2)
    expect(lerArquivoDieta('{nao é json').ok).toBe(false)
    expect(validarArquivoDieta({ ...arq, app: 'outro' })).toMatchObject({ ok: false })
    expect(validarArquivoDieta({ ...arq, versao: 99 })).toMatchObject({ ok: false, erro: expect.stringMatching(/versão mais nova/) })
    expect(validarArquivoDieta({ ...arq, registros: [{ ...reg('2026-12-20', 'almoco'), estado: 'talvez' }] })).toMatchObject({ ok: false })
    expect(validarArquivoDieta({ ...arq, planos: [...arq.planos, { ...arq.planos[0], id: 'p9' }] })).toMatchObject({ ok: false, erro: expect.stringMatching(/mais de um plano em uso/) })
    const semQtd = structuredClone(arq)
    ;(semQtd.planos[0].plano.refeicoes[0].variantes[0].itens[0].opcoes[0] as { quantidade: unknown }).quantidade = '200'
    expect(validarArquivoDieta(semQtd).ok).toBe(false)
    expect(validarArquivoDieta(arq).ok).toBe(true)
  })
})

describe('alimento estimado por IA', () => {
  const estimado = criarAlimentoEstimado({ id: 'proprio-ia', nome: 'Pizza de frango', por100: { kcal: 265, proteina: 12, carboidrato: 28, gordura: 11.5 }, textoOriginal: 'pizza de frango', dia: '2026-12-25' })

  it('salva como alimento próprio e volta igual, com a fonte nova', async () => {
    await salvarAlimentoProprio(db, estimado)
    expect(await listarAlimentosProprios(db)).toEqual([estimado])
  })

  it('exporta e importa com a fonte nova', async () => {
    await salvarAlimentoProprio(db, estimado)
    const lido = lerArquivoDieta(serializarArquivoDieta(await exportarDieta(db, T2)))
    expect(lido.ok && lido.arquivo.alimentos).toEqual([estimado])
    const outro = await abrirDieta(`teste-dieta-${n++}`)
    await importarDieta(outro, lido.ok ? lido.arquivo : (null as never))
    expect((await listarAlimentosProprios(outro))[0].fonte).toBe('estimado por IA')
  })

  it('leitura tolerante: fonte desconhecida no arquivo ou no banco vira rótulo', async () => {
    const estranho = { ...estimado, id: 'proprio-novo', fonte: 'fonte de versão futura' }
    const arq = { ...(await exportarDieta(db, T2)), alimentos: [estranho] }
    const lido = validarArquivoDieta(JSON.parse(JSON.stringify(arq)))
    expect(lido.ok && lido.arquivo.alimentos[0].fonte).toBe('rótulo')
    await db.put('alimentos', estranho as never)
    expect((await listarAlimentosProprios(db))[0].fonte).toBe('rótulo')
  })
})
