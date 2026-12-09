import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { abrirBanco, alternarMeta, carregarTudo, importarConfiguracao, mudarAreas, salvarManha, salvarNoite, VERSAO_BANCO, type Banco } from './banco'
import { apagarArea, criarArea, infoArea, renomearArea } from '../dominio/areas'
import { validarArquivoConfiguracao } from '../dominio/backup'
import { personalizacaoPadrao, type Personalizacao } from '../dominio/personalizacao'
import { somaXp } from '../dominio/xp'

let db: Banco
let n = 0
beforeEach(async () => {
  db = await abrirBanco(`areas-${n++}`)
})
const DIA = '2026-12-09'
const linhas = (titulos: string[], area = 'trabalho') => titulos.map((title) => ({ title, area_slug: area }))
const manha = (goals: { title: string; area_slug: string }[]) => salvarManha(db, { day: DIA, pesoKg: null, sleepHours: null, energy: null, goals })
const pendenciaConfig = async () => (await db.getAll('sync_pendentes')).some((p) => p.tabela === 'config')

describe('até 6 metas no banco (RN329 a RN332)', () => {
  it('grava as posições 1 a 6 e, ao limpar a do meio, as outras mantêm id e feito (CA354, EM6)', async () => {
    await manha(linhas(['A', 'B', 'C', 'D', 'E']))
    await alternarMeta(db, `${DIA}:3`)
    await manha(linhas(['A', '', 'C', 'D', 'E']))
    const d = await carregarTudo(db)
    expect(d.goals.map((g) => g.id).sort()).toEqual([`${DIA}:1`, `${DIA}:3`, `${DIA}:4`, `${DIA}:5`])
    expect(d.goals.find((g) => g.id === `${DIA}:3`)?.done).toBe(true)
    expect(VERSAO_BANCO).toBe(5)
  })
  it('6 metas feitas dão 90 XP de metas, e trocar a área de uma feita move os 15 XP (CA355, EM9)', async () => {
    await manha([...linhas(['A', 'B', 'C', 'D', 'E']), { title: 'F', area_slug: 'saude' }])
    await salvarNoite(db, { day: DIA, workout: null, diet: null, water: { bottle1: false, bottle2: false, half_cups: 0 }, expenses: [],
      goalsDone: Object.fromEntries([1, 2, 3, 4, 5, 6].map((p) => [`${DIA}:${p}`, true])) })
    let d = await carregarTudo(db)
    const metas = d.xp_events.filter((e) => e.reason === 'goal_done')
    expect(somaXp(metas)).toBe(90)
    expect(metas.find((e) => e.source_id === `${DIA}:6`)?.area_slug).toBe('saude')
    const total = somaXp(d.xp_events)
    await manha([...linhas(['A', 'B', 'C', 'D', 'E']), { title: 'F', area_slug: 'reuniao' }])
    d = await carregarTudo(db)
    expect(d.xp_events.find((e) => e.source_id === `${DIA}:6`)?.area_slug).toBe('reuniao')
    expect(somaXp(d.xp_events)).toBe(total)
  })
})

describe('áreas na configuração (RN337 a RN349)', () => {
  it('criar grava areas_proprias com pendência da configuração e mantém o resto (CA361, RN346)', async () => {
    const r = await mudarAreas(db, (c) => criarArea(c, 'Igreja', 'roxo', 'minha-k3f9q2ab'))
    expect(r.ok).toBe(true)
    const d = await carregarTudo(db)
    expect(d.config.areas_proprias).toEqual([{ slug: 'minha-k3f9q2ab', nome: 'Igreja', cor: 'roxo', apagada: false }])
    expect(await pendenciaConfig()).toBe(true)
    expect(await mudarAreas(db, (c) => criarArea(c, 'igreja', 'azul', 'minha-zzzzzzzz'))).toMatchObject({ ok: false, erro: 'Já existe uma área com este nome.' })
    expect((await carregarTudo(db)).config.areas_proprias).toHaveLength(1)
  })
  it('apagar área em uso não muda nenhuma meta, que continua com o nome; pronta renomeada aparece nas metas antigas (CA364, CA365)', async () => {
    await mudarAreas(db, (c) => criarArea(c, 'Reunião de pais', 'laranja', 'minha-aaaaaaaa'))
    await manha([{ title: 'Levar o boletim', area_slug: 'minha-aaaaaaaa' }, { title: 'Consulta', area_slug: 'saude' }])
    const antes = (await carregarTudo(db)).goals
    await mudarAreas(db, (c) => apagarArea(c, 'minha-aaaaaaaa'))
    await mudarAreas(db, (c) => renomearArea(c, 'saude', 'Médico'))
    const d = await carregarTudo(db)
    expect(d.goals).toEqual(antes)
    expect(infoArea(d.config, 'minha-aaaaaaaa')).toMatchObject({ nome: 'Reunião de pais', apagada: true })
    expect(infoArea(d.config, 'saude').nome).toBe('Médico')
  })
  it('importar arquivo com áreas próprias mantém as do aparelho; aparelho sem áreas recebe as do arquivo (CA373)', async () => {
    const arquivo = (nome: string): Personalizacao => {
      const r = validarArquivoConfiguracao({ app: 'missao-diaria', tipo: 'configuracao', versao: 2, nome, areas_proprias: [{ slug: 'minha-v1o1a0aa', nome: 'Violão', cor: 'azul' }] })
      if (!r.ok) throw new Error(r.erro)
      return r.config
    }
    await importarConfiguracao(db, arquivo('Ana'), DIA)
    expect((await carregarTudo(db)).config.areas_proprias.map((a) => a.nome)).toEqual(['Violão'])

    const outro = await abrirBanco(`areas-${n++}`)
    const tx = { ...personalizacaoPadrao(), areas_proprias: [
      { slug: 'minha-igreja00', nome: 'Igreja', cor: 'roxo' as const, apagada: false }, { slug: 'minha-pilates0', nome: 'Pilates', cor: 'verde' as const, apagada: false },
    ] }
    await mudarAreas(outro, () => ({ ok: true, slug: '', config: tx }))
    await importarConfiguracao(outro, arquivo('Bia'), DIA)
    const d = await carregarTudo(outro)
    expect(d.config.nome).toBe('Bia')
    expect(d.config.areas_proprias.map((a) => a.nome)).toEqual(['Igreja', 'Pilates'])
  })
})
