import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import {
  ajustesVazios, comFonteConhecida, montarArquivoDieta, nomeArquivoDieta, serializarArquivoDieta,
  type AjustesDieta, type Alimento, type ArquivoDieta, type ConteudoDieta, type PlanoAlimentar, type PlanoSalvo, type RegistroRefeicao,
} from '../dominio/dieta'

// Dieta num banco SEPARADO do principal: não muda a versão dele, não entra no backup JSON nem na sincronização.
// Fica só neste aparelho; a cópia de segurança é o arquivo de exportar (exportarDieta / importarDieta).
// Nada aqui usa a rede.

export const NOME_BANCO_DIETA = 'missao-diaria-dieta'
const VERSAO_DIETA = 1
const CHAVE_AJUSTES = 'ajustes'

interface EsquemaDieta extends DBSchema {
  planos: { key: string; value: PlanoSalvo; indexes: { por_importacao: string } }
  registros: { key: string; value: RegistroRefeicao; indexes: { por_dia: string } }
  alimentos: { key: string; value: Alimento }
  ajustes: { key: string; value: AjustesDieta }
}
export type BancoDieta = IDBPDatabase<EsquemaDieta>

export function abrirDieta(nome = NOME_BANCO_DIETA): Promise<BancoDieta> {
  return openDB<EsquemaDieta>(nome, VERSAO_DIETA, {
    upgrade(db) {
      db.createObjectStore('planos', { keyPath: 'id' }).createIndex('por_importacao', 'importadoEm')
      db.createObjectStore('registros', { keyPath: 'id' }).createIndex('por_dia', 'dia')
      db.createObjectStore('alimentos', { keyPath: 'id' })
      db.createObjectStore('ajustes')
    },
  })
}

// uma conexão para o app inteiro, aberta na primeira vez que uma tela precisa
let conexao: Promise<BancoDieta> | null = null
export function bancoDieta(): Promise<BancoDieta> {
  conexao ??= abrirDieta().catch((e) => { conexao = null; throw e })
  return conexao
}

// ---------- planos ----------

/** O plano em uso (o único sem `arquivadoEm`), ou null antes da primeira importação. */
export async function planoEmUso(db: BancoDieta): Promise<PlanoSalvo | null> {
  return (await db.getAll('planos')).find((p) => p.arquivadoEm === null) ?? null
}

/** Todos os planos, do mais novo para o mais antigo (o em uso primeiro). */
export async function listarPlanos(db: BancoDieta): Promise<PlanoSalvo[]> {
  return (await db.getAll('planos')).sort((a, b) => (a.arquivadoEm === null ? -1 : b.arquivadoEm === null ? 1 : b.importadoEm.localeCompare(a.importadoEm)))
}

/** Grava o plano importado como o plano em uso; o anterior fica guardado com a data em que saiu de uso. */
export async function salvarPlano(db: BancoDieta, plano: PlanoAlimentar, agora: Date, id: string = crypto.randomUUID()): Promise<PlanoSalvo> {
  const tx = db.transaction('planos', 'readwrite')
  const quando = agora.toISOString()
  for (const p of await tx.store.getAll()) if (p.arquivadoEm === null) await tx.store.put({ ...p, arquivadoEm: quando })
  const novo: PlanoSalvo = { id, titulo: plano.titulo, data: plano.data, importadoEm: quando, arquivadoEm: null, plano }
  await tx.store.put(novo)
  await tx.done
  return novo
}

/** Volta a usar um plano anterior (o atual fica guardado). Devolve o plano reativado ou null se o id não existir. */
export async function usarPlano(db: BancoDieta, id: string, agora: Date): Promise<PlanoSalvo | null> {
  const tx = db.transaction('planos', 'readwrite')
  const alvo = await tx.store.get(id)
  if (!alvo) { await tx.done; return null }
  const quando = agora.toISOString()
  for (const p of await tx.store.getAll()) if (p.arquivadoEm === null && p.id !== id) await tx.store.put({ ...p, arquivadoEm: quando })
  const ativo = { ...alvo, arquivadoEm: null }
  await tx.store.put(ativo)
  await tx.done
  return ativo
}

// ---------- ajustes ----------

/** Ajustes do usuário (respostas da conferência, pesos, meta). Sem nada gravado, os vazios. */
export async function lerAjustes(db: BancoDieta): Promise<AjustesDieta> {
  return { ...ajustesVazios(), ...((await db.get('ajustes', CHAVE_AJUSTES)) ?? {}) }
}
export async function salvarAjustes(db: BancoDieta, ajustes: AjustesDieta): Promise<void> {
  await db.put('ajustes', ajustes, CHAVE_AJUSTES)
}

// ---------- registros ----------

/** Grava o registro da refeição no dia, trocando o que houver. Devolve o anterior (para o Desfazer) ou null. */
export async function salvarRegistro(db: BancoDieta, registro: RegistroRefeicao): Promise<RegistroRefeicao | null> {
  const tx = db.transaction('registros', 'readwrite')
  const anterior = (await tx.store.get(registro.id)) ?? null
  await tx.store.put(registro)
  await tx.done
  return anterior
}

/** Apaga e devolve o registro apagado (para o Desfazer). */
export async function apagarRegistro(db: BancoDieta, id: string): Promise<RegistroRefeicao | null> {
  const tx = db.transaction('registros', 'readwrite')
  const anterior = (await tx.store.get(id)) ?? null
  await tx.store.delete(id)
  await tx.done
  return anterior
}

export const registrosDoDia = (db: BancoDieta, dia: string): Promise<RegistroRefeicao[]> => db.getAllFromIndex('registros', 'por_dia', dia)
/** Registros de `inicio` a `fim`, inclusive ('AAAA-MM-DD'). */
export const registrosEntre = (db: BancoDieta, inicio: string, fim: string): Promise<RegistroRefeicao[]> =>
  db.getAllFromIndex('registros', 'por_dia', IDBKeyRange.bound(inicio, fim))

// ---------- alimentos próprios (de rótulo ou estimados por IA) ----------

export const listarAlimentosProprios = async (db: BancoDieta): Promise<Alimento[]> => (await db.getAll('alimentos')).map(comFonteConhecida)
export async function salvarAlimentoProprio(db: BancoDieta, alimento: Alimento): Promise<void> {
  await db.put('alimentos', alimento)
}
export async function apagarAlimentoProprio(db: BancoDieta, id: string): Promise<Alimento | null> {
  const tx = db.transaction('alimentos', 'readwrite')
  const anterior = (await tx.store.get(id)) ?? null
  await tx.store.delete(id)
  await tx.done
  return anterior
}

// ---------- exportar e importar tudo ----------

export async function lerTudo(db: BancoDieta): Promise<ConteudoDieta> {
  const [planos, registros, alimentos, ajustes] = await Promise.all([db.getAll('planos'), db.getAll('registros'), db.getAll('alimentos'), lerAjustes(db)])
  return { planos, registros, alimentos, ajustes }
}

/** Monta o arquivo com tudo da dieta. */
export async function exportarDieta(db: BancoDieta, agora: Date): Promise<ArquivoDieta> {
  return montarArquivoDieta(await lerTudo(db), agora)
}

/** Arquivo pronto para `entregarArquivos` (dados/fotos.ts): compartilhar no iPhone ou baixar no computador. */
export const arquivoDieta = (a: ArquivoDieta, dia: string) => new File([serializarArquivoDieta(a)], nomeArquivoDieta(dia), { type: 'application/json' })

/** Substitui TUDO da dieta pelo conteúdo do arquivo (já validado por `validarArquivoDieta`), numa transação só. */
export async function importarDieta(db: BancoDieta, arquivo: ConteudoDieta): Promise<void> {
  const tx = db.transaction(['planos', 'registros', 'alimentos', 'ajustes'], 'readwrite')
  await Promise.all([tx.objectStore('planos').clear(), tx.objectStore('registros').clear(), tx.objectStore('alimentos').clear(), tx.objectStore('ajustes').clear()])
  await Promise.all([
    ...arquivo.planos.map((p) => tx.objectStore('planos').put(p)),
    ...arquivo.registros.map((r) => tx.objectStore('registros').put(r)),
    ...arquivo.alimentos.map((a) => tx.objectStore('alimentos').put(a)),
    tx.objectStore('ajustes').put(arquivo.ajustes, CHAVE_AJUSTES),
  ])
  await tx.done
}
