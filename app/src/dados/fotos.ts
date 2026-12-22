import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { chaveFoto, dimensoesReduzidas, LADO_MAX, LADO_MINI, nomeArquivoFoto, QUALIDADE_JPEG, type Angulo } from '../dominio/fotos'

// Fotos do corpo num banco SEPARADO do principal: não muda a versão dele, não entra no backup JSON nem na sincronização.
// As fotos ficam só neste aparelho. Nada aqui usa a rede.

export const NOME_BANCO_FOTOS = 'missao-diaria-fotos'
const VERSAO_FOTOS = 1

/** Foto inteira (já reduzida). Lida só ao abrir, comparar ou exportar. */
export interface FotoCheia { id: string; dia: string; angulo: Angulo; imagem: Blob }
/** O que a linha do tempo precisa: miniatura e dados da foto, sem a imagem grande. */
export interface FotoResumo { id: string; dia: string; angulo: Angulo; miniatura: Blob; largura: number; altura: number; bytes: number; criada_em: string }
/** Registro completo: usado para gravar e para o Desfazer. */
export type FotoCompleta = FotoResumo & { imagem: Blob }

interface EsquemaFotos extends DBSchema {
  fotos: { key: string; value: FotoCheia; indexes: { por_dia: string } }
  miniaturas: { key: string; value: FotoResumo; indexes: { por_dia: string } }
}
export type BancoFotos = IDBPDatabase<EsquemaFotos>

export function abrirFotos(nome = NOME_BANCO_FOTOS): Promise<BancoFotos> {
  return openDB<EsquemaFotos>(nome, VERSAO_FOTOS, {
    upgrade(db) {
      db.createObjectStore('fotos', { keyPath: 'id' }).createIndex('por_dia', 'dia')
      db.createObjectStore('miniaturas', { keyPath: 'id' }).createIndex('por_dia', 'dia')
    },
  })
}

// uma conexão para o app inteiro, aberta na primeira vez que uma tela precisa
let conexao: Promise<BancoFotos> | null = null
export function bancoFotos(): Promise<BancoFotos> {
  conexao ??= abrirFotos().catch((e) => { conexao = null; throw e })
  return conexao
}

const dividir = (f: FotoCompleta): [FotoCheia, FotoResumo] => {
  const { imagem, ...resumo } = f
  return [{ id: f.id, dia: f.dia, angulo: f.angulo, imagem }, resumo]
}

/** Grava a foto do dia e ângulo, trocando a que houver. Devolve a anterior (para o Desfazer) ou nulo. */
export async function salvarFoto(db: BancoFotos, foto: Omit<FotoCompleta, 'id'>): Promise<FotoCompleta | null> {
  const id = chaveFoto(foto.dia, foto.angulo)
  const tx = db.transaction(['fotos', 'miniaturas'], 'readwrite')
  const [cheia, resumo] = await Promise.all([tx.objectStore('fotos').get(id), tx.objectStore('miniaturas').get(id)])
  const [novaCheia, novoResumo] = dividir({ ...foto, id })
  await Promise.all([tx.objectStore('fotos').put(novaCheia), tx.objectStore('miniaturas').put(novoResumo), tx.done])
  return cheia && resumo ? { ...resumo, imagem: cheia.imagem } : null
}

/** Põe de volta um registro inteiro (Desfazer de apagar ou de trocar). */
export async function restaurarFoto(db: BancoFotos, foto: FotoCompleta): Promise<void> {
  const tx = db.transaction(['fotos', 'miniaturas'], 'readwrite')
  const [cheia, resumo] = dividir(foto)
  await Promise.all([tx.objectStore('fotos').put(cheia), tx.objectStore('miniaturas').put(resumo), tx.done])
}

/** Apaga a foto e devolve o registro apagado (para o Desfazer). */
export async function apagarFoto(db: BancoFotos, id: string): Promise<FotoCompleta | null> {
  const tx = db.transaction(['fotos', 'miniaturas'], 'readwrite')
  const [cheia, resumo] = await Promise.all([tx.objectStore('fotos').get(id), tx.objectStore('miniaturas').get(id)])
  await Promise.all([tx.objectStore('fotos').delete(id), tx.objectStore('miniaturas').delete(id), tx.done])
  return cheia && resumo ? { ...resumo, imagem: cheia.imagem } : null
}

/** Todas as miniaturas, sem a imagem grande. */
export const listarFotos = (db: BancoFotos): Promise<FotoResumo[]> => db.getAll('miniaturas')
export const fotosDoDia = (db: BancoFotos, dia: string): Promise<FotoResumo[]> => db.getAllFromIndex('miniaturas', 'por_dia', dia)
export const contarFotos = (db: BancoFotos): Promise<number> => db.count('miniaturas')
export const lerImagem = async (db: BancoFotos, id: string): Promise<Blob | null> => (await db.get('fotos', id))?.imagem ?? null

// ---------- redução no aparelho ----------

/** Imagem pronta para desenhar em canvas, já na orientação certa. */
interface Decodificada { fonte: CanvasImageSource; largura: number; altura: number; liberar: () => void }

/**
 * Decodifica respeitando a orientação EXIF. O caminho principal é o <img>: todos os navegadores atuais aplicam a
 * orientação ao desenhar um <img> no canvas, e no Safari o createImageBitmap com 'from-image' tem relatos de foto girada.
 * Se o <img> falhar, tenta o createImageBitmap.
 */
async function decodificar(arquivo: Blob): Promise<Decodificada> {
  const url = URL.createObjectURL(arquivo)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    if (!img.naturalWidth) throw new Error('sem dimensões')
    return { fonte: img, largura: img.naturalWidth, altura: img.naturalHeight, liberar: () => URL.revokeObjectURL(url) }
  } catch {
    URL.revokeObjectURL(url)
    const bmp = await createImageBitmap(arquivo, { imageOrientation: 'from-image' })
    return { fonte: bmp, largura: bmp.width, altura: bmp.height, liberar: () => bmp.close() }
  }
}

function desenhar(d: Decodificada, max: number): Promise<{ blob: Blob; largura: number; altura: number }> {
  const { largura, altura } = dimensoesReduzidas(d.largura, d.altura, max)
  const canvas = document.createElement('canvas')
  canvas.width = largura
  canvas.height = altura
  const c = canvas.getContext('2d')
  if (!c) return Promise.reject(new Error('sem canvas'))
  c.imageSmoothingQuality = 'high'
  c.drawImage(d.fonte, 0, 0, largura, altura)
  return new Promise((ok, falha) => canvas.toBlob((b) => {
    // libera a memória do canvas logo (o iOS tem limite baixo para canvas)
    canvas.width = 0
    canvas.height = 0
    if (b) ok({ blob: b, largura, altura })
    else falha(new Error('sem JPEG'))
  }, 'image/jpeg', QUALIDADE_JPEG))
}

/**
 * Reduz a foto (lado maior 1600 px, JPEG 0,82) e gera a miniatura (320 px). Redesenhar no canvas descarta os
 * metadados do arquivo original, inclusive a localização. Rejeita se o navegador não conseguir ler a imagem.
 */
export async function reduzirFoto(arquivo: Blob): Promise<{ imagem: Blob; miniatura: Blob; largura: number; altura: number }> {
  const d = await decodificar(arquivo)
  try {
    const grande = await desenhar(d, LADO_MAX)
    const mini = await desenhar(d, LADO_MINI)
    return { imagem: grande.blob, miniatura: mini.blob, largura: grande.largura, altura: grande.altura }
  } finally {
    d.liberar()
  }
}

// ---------- armazenamento do aparelho ----------

/** Pede para o navegador não apagar os dados do app sozinho. Pode ser negado: aí a resposta é falso. */
export async function pedirPersistencia(): Promise<boolean> {
  const s = navigator.storage
  if (!s?.persist) return false
  try {
    if (s.persisted && (await s.persisted())) return true
    return await s.persist()
  } catch {
    return false
  }
}

/** Espaço usado pelo app inteiro neste navegador, quando o navegador informa. */
export async function espacoUsado(): Promise<{ usado: number; cota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.()
    return e && typeof e.usage === 'number' ? { usado: e.usage, cota: e.quota ?? 0 } : null
  } catch {
    return null
  }
}

// ---------- exportar ----------

export const arquivoFoto = (f: { dia: string; angulo: Angulo }, imagem: Blob) => new File([imagem], nomeArquivoFoto(f.dia, f.angulo), { type: 'image/jpeg' })

/** Lê as imagens grandes e monta os arquivos `corpo-AAAA-MM-DD-angulo.jpg`, na ordem recebida. */
export async function prepararArquivos(db: BancoFotos, fotos: { id: string; dia: string; angulo: Angulo }[]): Promise<File[]> {
  const arquivos: File[] = []
  for (const f of fotos) {
    const img = await lerImagem(db, f.id)
    if (img) arquivos.push(arquivoFoto(f, img))
  }
  return arquivos
}

export const podeCompartilhar = (arquivos: File[]) => typeof navigator.canShare === 'function' && arquivos.length > 0 && navigator.canShare({ files: arquivos })

function baixar(arquivo: File) {
  const url = URL.createObjectURL(arquivo)
  const a = document.createElement('a')
  a.href = url
  a.download = arquivo.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export type ResultadoExportar = 'compartilhado' | 'baixado' | 'cancelado'

/**
 * Entrega arquivos já prontos, no padrão do backup: com Web Share de arquivos (iPhone), abre a folha de compartilhar
 * com todos; sem suporte, baixa um por um (computador). Chame direto no toque, sem esperar nada antes: o Safari só
 * abre o compartilhamento dentro do gesto do usuário. Lança se falhar por outro motivo que não cancelar.
 */
export async function entregarArquivos(arquivos: File[]): Promise<ResultadoExportar> {
  if (!arquivos.length) return 'cancelado'
  if (podeCompartilhar(arquivos)) {
    try {
      await navigator.share({ files: arquivos })
      return 'compartilhado'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelado'
      throw e
    }
  }
  for (const [i, a] of arquivos.entries()) {
    // um intervalo entre downloads: sem ele o navegador costuma bloquear os seguintes
    if (i > 0) await new Promise((ok) => setTimeout(ok, 350))
    baixar(a)
  }
  return 'baixado'
}
