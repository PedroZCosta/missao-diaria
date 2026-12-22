import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { abrirFotos, apagarFoto, fotosDoDia, lerImagem, listarFotos, restaurarFoto, salvarFoto, type BancoFotos } from './fotos'
import type { Angulo } from '../dominio/fotos'

let db: BancoFotos
let n = 0
beforeEach(async () => {
  db = await abrirFotos(`teste-fotos-${n++}`)
})

// imagens fictícias: só bytes de teste, nenhuma foto real
const foto = (dia: string, angulo: Angulo, marca = 'a') => ({
  dia, angulo, imagem: new Blob([`grande-${marca}`], { type: 'image/jpeg' }), miniatura: new Blob([`mini-${marca}`], { type: 'image/jpeg' }),
  largura: 1200, altura: 1600, bytes: 9, criada_em: '2026-12-22T09:00:00.000Z',
})
const texto = async (b: Blob | null) => (b ? b.text() : null)

describe('banco de fotos separado', () => {
  it('grava, lista só miniaturas e lê a imagem grande pela chave dia:ângulo', async () => {
    expect(await salvarFoto(db, foto('2026-12-22', 'frente'))).toBeNull()
    await salvarFoto(db, foto('2026-12-22', 'lado'))
    await salvarFoto(db, foto('2026-12-21', 'frente'))
    const lista = await listarFotos(db)
    expect(lista.map((f) => f.id).sort()).toEqual(['2026-12-21:frente', '2026-12-22:frente', '2026-12-22:lado'])
    expect(lista.every((f) => !('imagem' in f))).toBe(true)
    expect((await fotosDoDia(db, '2026-12-22')).map((f) => f.angulo).sort()).toEqual(['frente', 'lado'])
    expect(await texto(await lerImagem(db, '2026-12-22:lado'))).toBe('grande-a')
  })

  it('trocar o mesmo ângulo devolve a anterior, e restaurar desfaz', async () => {
    await salvarFoto(db, foto('2026-12-22', 'costas', 'velha'))
    const anterior = await salvarFoto(db, foto('2026-12-22', 'costas', 'nova'))
    expect(await texto(anterior!.imagem)).toBe('grande-velha')
    expect(await texto(await lerImagem(db, '2026-12-22:costas'))).toBe('grande-nova')
    await restaurarFoto(db, anterior!)
    expect(await texto(await lerImagem(db, '2026-12-22:costas'))).toBe('grande-velha')
    expect(await listarFotos(db)).toHaveLength(1)
  })

  it('apagar tira das duas partes e devolve o registro para o Desfazer', async () => {
    await salvarFoto(db, foto('2026-12-22', 'frente'))
    const apagada = await apagarFoto(db, '2026-12-22:frente')
    expect(apagada?.id).toBe('2026-12-22:frente')
    expect(await listarFotos(db)).toEqual([])
    expect(await lerImagem(db, '2026-12-22:frente')).toBeNull()
    await restaurarFoto(db, apagada!)
    expect(await texto(await lerImagem(db, '2026-12-22:frente'))).toBe('grande-a')
    expect(await apagarFoto(db, 'nao-existe')).toBeNull()
  })
})
