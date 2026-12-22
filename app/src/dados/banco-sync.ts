// Transações do IndexedDB da sincronização: ler o que falta enviar, confirmar o que foi, aplicar o que chegou e vincular o aparelho.
// O que chega do servidor é gravado direto, sem carimbo novo nem pendência; só as decisões locais (água junta, versão trazida de volta) passam por `gravar`.
import { abrirTx, configDaTx, estadoSync, gerarFixosTx, gravar, importarTabelas, lerConfig, pendenciaDaConfig, recalcularXp, type Banco, type Tx } from './banco'
import { lerJson, META_SYNC, podarVersoes, type NotaSync, type Recusado, type UltimaSync, type VersaoSubstituida } from './sync-estado'
import { totalAgua, type EstadoAgua } from '../dominio/agua'
import {
  carimboDoDia, carimboEfetivo, chaveLocal, deRemoto, FORMATO, ID_CONFIG, idSync, juntarAgua, mesmoConteudo, nomeDoAparelho, paraRemoto, plataformaDe,
  TABELA_CONFIG, TABELAS_SYNC, vence, type Conteudo, type Mudanca, type Pendente, type RegistroRemoto, type ResultadoItem, type TabelaRemota, type TabelaSync,
  type TipoErroSync,
} from '../dominio/sync'
import { juntarExtras } from '../dominio/bolso'
import type { Personalizacao } from '../dominio/personalizacao'
import type { Expense, SavingsDeposit, TabelasApp, WaterLog } from '../dominio/tipos'

export interface EstadoSync { aparelho: string; usuario: string | null; email: string | null; cursor: number; epoca: number | null }

const valor = async (tx: Tx, chave: string) => (await tx.objectStore('meta').get(chave))?.value
const por = (tx: Tx, chave: string, v: string) => tx.objectStore('meta').put({ key: chave, value: v })

/** Estado do aparelho. Na primeira leitura cria o identificador, que começa pelo nome da plataforma (`Mac-<uuid>`). */
export async function lerEstadoSync(db: Banco): Promise<EstadoSync> {
  const tx = abrirTx(db)
  let aparelho = await valor(tx, META_SYNC.aparelho)
  if (!aparelho) {
    aparelho = `${plataformaDe(typeof navigator !== 'undefined' ? navigator.userAgent : '')}-${crypto.randomUUID()}`
    await por(tx, META_SYNC.aparelho, aparelho)
  }
  const [usuario, email, cursor, epoca] = await Promise.all([valor(tx, META_SYNC.usuario), valor(tx, META_SYNC.email), valor(tx, META_SYNC.cursor), valor(tx, META_SYNC.epoca)])
  await tx.done
  return { aparelho, usuario: usuario || null, email: email || null, cursor: Number(cursor ?? 0) || 0, epoca: epoca ? Number(epoca) : null }
}

// Evento da agenda não tem "dia do registro": não gera XP nem conta para sequência, então nunca entra nos dias recalculados (RN231).
/** A configuração sem as listas que se juntam por item: só o que difere aqui é conflito do documento. */
const semExtras = (c: Conteudo): Conteudo => {
  const b = (c as unknown as Personalizacao).bolso
  if (!b) return c
  const resto = { ...b }
  delete resto.entradas_extras
  delete resto.me_devem
  delete resto.extrato
  delete resto.apagados
  return { ...c, bolso: resto } as unknown as Conteudo
}

const diaDe = (tabela: TabelaRemota, dados: Conteudo | null): string | null => {
  if (!dados || tabela === TABELA_CONFIG || tabela === 'events') return null
  const d = tabela === 'savings_deposits' ? dados.registered_day : tabela === 'fixed_removals' ? dados.mes : dados.day
  return typeof d === 'string' ? d : null
}

// ---------- envio ----------

/** Até `limite` mudanças esperando, as mais antigas primeiro, já com o conteúdo. Pendência sem registro (órfã) é descartada. */
export async function lerPendentes(db: Banco, limite: number): Promise<{ mudancas: Mudanca[]; total: number }> {
  const tx = abrirTx(db)
  const fila = tx.objectStore('sync_pendentes')
  const todas = (await fila.getAll()).sort((a, b) => (a.alterado_em < b.alterado_em ? -1 : a.alterado_em > b.alterado_em ? 1 : 0))
  const mudancas: Mudanca[] = []
  let total = todas.length
  for (const p of todas) {
    if (mudancas.length >= limite) break
    const base = { tabela: p.tabela, id: p.id, alterado_em: p.alterado_em, formato: FORMATO }
    if (p.excluido) {
      mudancas.push({ ...base, dados: null, excluido: true })
      continue
    }
    let dados: Conteudo | null = null
    if (p.tabela === TABELA_CONFIG) {
      const cfg = await valor(tx, ID_CONFIG)
      if (cfg) dados = lerConfig(cfg) as unknown as Conteudo
    } else {
      const reg = await tx.objectStore(p.tabela).get(chaveLocal(p.tabela, p.id) as never)
      if (reg) dados = paraRemoto(p.tabela, reg)
    }
    if (dados) mudancas.push({ ...base, dados, excluido: false })
    else {
      await fila.delete([p.tabela, p.id])
      total--
    }
  }
  await tx.done
  return { mudancas, total }
}

/**
 * Tira da fila o que o servidor respondeu, se o registro não mudou durante a chamada (mesmo carimbo).
 * Item recusado também sai da fila, para não travar os outros, e fica anotado para Ajustes mostrar (RN171): ele continua no aparelho e no backup.
 */
export async function confirmarEnviados(db: Banco, enviados: Mudanca[], resultados: ResultadoItem[], agoraIso: string): Promise<{ confirmados: number; recusados: number }> {
  const tx = abrirTx(db)
  const fila = tx.objectStore('sync_pendentes')
  let lista = lerJson<Recusado[]>(await valor(tx, META_SYNC.recusados), [])
  const antes = JSON.stringify(lista)
  let confirmados = 0
  let recusados = 0
  for (let i = 0; i < enviados.length; i++) {
    const m = enviados[i]
    const r = resultados[i]
    if (!r) continue
    const p = await fila.get([m.tabela, m.id])
    const mesma = p && p.alterado_em === m.alterado_em && p.excluido === m.excluido
    lista = lista.filter((x) => !(x.tabela === m.tabela && x.id === m.id))
    if (r.estado === 'recusado') {
      recusados++
      lista.push({ tabela: m.tabela, id: m.id, dia: diaDe(m.tabela, m.dados), motivo: r.motivo ?? '', em: agoraIso })
    } else confirmados++
    if (mesma) await fila.delete([m.tabela, m.id])
  }
  if (JSON.stringify(lista) !== antes) await por(tx, META_SYNC.recusados, JSON.stringify(lista))
  await tx.done
  return { confirmados, recusados }
}

/**
 * Recusa por tabela desconhecida vem de servidor sem a migração da tabela, e deixa de valer quando ela é aplicada.
 * Cada ciclo recoloca esses itens na fila com o carimbo do próprio registro, sem alterá-lo; se o servidor recusar de novo,
 * `confirmarEnviados` anota outra vez. Registro que não existe mais no aparelho sai da lista. Os outros motivos ficam como estão.
 */
export async function reenfileirarRecusados(db: Banco): Promise<number> {
  const tx = abrirTx(db)
  const fila = tx.objectStore('sync_pendentes')
  const lista = lerJson<Recusado[]>(await valor(tx, META_SYNC.recusados), [])
  const fica: Recusado[] = []
  let voltaram = 0
  for (const x of lista) {
    if (x.motivo !== 'tabela_desconhecida' || x.tabela === TABELA_CONFIG) {
      fica.push(x)
      continue
    }
    const reg = (await tx.objectStore(x.tabela).get(chaveLocal(x.tabela, x.id) as never)) as Conteudo | undefined
    if (!reg) continue
    fica.push(x)
    // editado depois da recusa: a pendência que já existe leva a versão nova
    if (await fila.get([x.tabela, x.id])) continue
    await fila.put({ tabela: x.tabela, id: x.id, alterado_em: String(reg.updated_at ?? CARIMBO_MINIMO), excluido: false })
    voltaram++
  }
  if (fica.length !== lista.length) await por(tx, META_SYNC.recusados, JSON.stringify(fica))
  await tx.done
  return voltaram
}

// ---------- recebimento ----------

export interface OpcoesAplicar {
  cursor: number
  agoraServidorMs: number
  hoje: string
  /** Última página da rodada: é quando os fixos do mês são conferidos (antes disso, a marca de "remover deste mês" pode não ter chegado). */
  fim: boolean
  /** Itens da página que nem tinham a forma mínima e já foram descartados: entram na conta dos inválidos. */
  descartados?: number
}
/** `perdidos` são os conflitos em que a versão deste aparelho perdeu. `invalidos` foram descartados sem derrubar a página. */
export interface ResultadoAplicar { aplicados: number; conflitos: number; perdidos: number; invalidos: number; dias: string[] }

/**
 * Aplica uma página do servidor numa transação só: decide cada registro, grava ou apaga sem gerar pendência,
 * guarda a versão que perdeu, recalcula o XP dos dias tocados e avança o cursor. Repetir a mesma página dá o mesmo resultado.
 */
export async function aplicarRemotos(db: Banco, registros: RegistroRemoto[], op: OpcoesAplicar): Promise<ResultadoAplicar> {
  const tx = abrirTx(db)
  const fila = tx.objectStore('sync_pendentes')
  const meu = (await valor(tx, META_SYNC.aparelho)) ?? ''
  const agoraIso = new Date(op.agoraServidorMs).toISOString()
  const res: ResultadoAplicar = { aplicados: 0, conflitos: 0, perdidos: 0, invalidos: op.descartados ?? 0, dias: [] }
  const dias = new Set<string>()
  const metas = new Set<string>()
  let configMudou = false

  // o relógio híbrido nunca fica atrás do que o servidor já mostrou: uma edição feita depois de ver a versão remota vence essa versão
  const maior = registros.reduce((m, r) => (r.alterado_em > m ? r.alterado_em : m), '')
  const relogio = await valor(tx, META_SYNC.relogio)
  if (maior && (!relogio || maior > relogio)) await por(tx, META_SYNC.relogio, maior)

  const versoes = lerJson<VersaoSubstituida[]>(await valor(tx, META_SYNC.substituidas), [])
  const antes = versoes.length
  const guardar = (r: RegistroRemoto, local: Conteudo | null, carimboLocal: string, localVenceu: boolean) => {
    const daqui = { dados: local, alterado_em: carimboLocal, aparelho: nomeDoAparelho(meu) }
    const dela = { dados: r.excluido ? null : r.dados, alterado_em: r.alterado_em, aparelho: nomeDoAparelho(r.device_id) }
    const perdeu = localVenceu ? dela : daqui
    const chave = `${r.tabela}|${r.id}|${perdeu.alterado_em}`
    if (versoes.some((v) => v.chave === chave)) return
    versoes.push({ chave, tabela: r.tabela, id: r.id, dia: diaDe(r.tabela, local ?? dela.dados), em: agoraIso, motivo: 'conflito', perdeu, ficou: localVenceu ? daqui : dela })
    res.conflitos++
    if (!localVenceu) res.perdidos++
  }
  const fixoAutomatico = (id: string, dados: Conteudo | null, carimbo: string) =>
    id.startsWith('fixo:') && typeof dados?.day === 'string' && carimbo === carimboDoDia(dados.day, '00')
  const tocar = (tabela: TabelaSync, dados: Conteudo | null | undefined) => {
    if (!dados) return
    const d = diaDe(tabela, dados)
    if (d && tabela !== 'fixed_removals') dias.add(d)
    if (tabela === 'savings_deposits' && typeof dados.meta_id === 'string') metas.add(dados.meta_id)
  }
  const localVence = (p: Pendente, r: RegistroRemoto) =>
    vence({ alterado_em: carimboEfetivo(p.alterado_em, op.agoraServidorMs), device_id: meu }, r)

  for (const r of registros) {
    const p = await fila.get([r.tabela, r.id])
    // eco de uma gravação deste aparelho com outra mais nova esperando: a daqui é sempre a mais recente
    if (p && r.device_id === meu) continue

    if (r.tabela === TABELA_CONFIG) {
      const remota = r.excluido ? null : deRemoto(TABELA_CONFIG, r.id, r.dados, r.alterado_em)
      if (!remota) {
        if (!r.excluido) res.invalidos++
        continue
      }
      const guardada = await valor(tx, ID_CONFIG)
      const local = guardada ? (lerConfig(guardada) as unknown as Conteudo) : null
      // O documento inteiro segue a última gravação, mas entradas extras, me devem e extrato se juntam por item (`juntarExtras`):
      // o que um aparelho criou não some porque o outro gravou a configuração depois. RN393: a configuração de um app antigo
      // (formato menor que 7) não traz essas listas, e a junção mantém as do aparelho.
      const venceu = p && local && !mesmoConteudo(semExtras(local), semExtras(remota)) ? localVence(p, r) : null
      if (venceu !== null && local) guardar(r, local, (p as Pendente).alterado_em, venceu)
      const [ganha, perde] = (venceu ? [local, remota] : [remota, local]) as unknown as [Personalizacao, Personalizacao | null]
      const juntada = (ganha.bolso && perde?.bolso ? { ...ganha, bolso: juntarExtras(ganha.bolso, perde.bolso) } : ganha) as unknown as Conteudo
      if (!venceu && p) await fila.delete([r.tabela, r.id])
      if (!local || !mesmoConteudo(local, juntada)) {
        await por(tx, ID_CONFIG, JSON.stringify(juntada))
        configMudou = true
        res.aplicados++
      }
      // a junção trouxe algo que o servidor não tem: volta para lá (a pendência que venceu já está na fila)
      if (!venceu && !mesmoConteudo(juntada, remota)) await pendenciaDaConfig(tx)
      continue
    }

    const tabela = r.tabela
    const store = tx.objectStore(tabela)
    const chave = chaveLocal(tabela, r.id) as never
    const local = ((await store.get(chave)) ?? null) as Conteudo | null
    const remoto = r.excluido ? null : deRemoto(tabela, r.id, r.dados, r.alterado_em)
    if (!r.excluido && !remoto) {
      res.invalidos++
      continue
    }
    const aplicar = async () => {
      tocar(tabela, local)
      tocar(tabela, remoto)
      if (remoto) await store.put((tabela === 'water_logs' ? { ...remoto, xp_granted: Boolean(local?.xp_granted) } : remoto) as never)
      else if (local) await store.delete(chave)
      res.aplicados++
    }

    if (!p) {
      if (!remoto) {
        if (local) await aplicar()
        continue
      }
      if (local && mesmoConteudo(local, remoto)) {
        // mesmo conteúdo com outra data de alteração (registro restaurado de um backup): fica a data da conta, igual em todos os aparelhos
        if (local.updated_at !== remoto.updated_at) await store.put((tabela === 'water_logs' ? { ...remoto, xp_granted: Boolean(local.xp_granted) } : remoto) as never)
        continue
      }
      // gasto de outra noite do mesmo dia, salva sem ver a daqui: segue a noite que vencer (RN144)
      const noite = tabela === 'expenses' && !local && typeof remoto.checkin_id === 'string' ? await fila.get(['checkins', remoto.checkin_id]) : undefined
      if (noite && !noite.excluido && remoto.updated_at !== noite.alterado_em && localVence(noite, r)) {
        guardar(r, null, noite.alterado_em, true)
        await fila.put({ tabela, id: r.id, alterado_em: (await estadoSync(tx)).carimbo, excluido: true })
        continue
      }
      await aplicar()
      continue
    }

    // daqui para baixo: o registro mudou neste aparelho e ainda não foi enviado, e chegou outra versão dele
    const vivo = !p.excluido && local !== null
    if ((!vivo && !remoto) || (vivo && remoto && mesmoConteudo(local, remoto))) {
      // os dois chegaram ao mesmo resultado: não é conflito, e a data de alteração passa a ser a da conta
      if (remoto) await store.put((tabela === 'water_logs' ? { ...remoto, xp_granted: Boolean(local?.xp_granted) } : remoto) as never)
      await fila.delete([tabela, r.id])
      continue
    }
    if (tabela === 'water_logs' && vivo && remoto) {
      const junta = juntarAgua(local as unknown as EstadoAgua, remoto as unknown as EstadoAgua)
      tocar(tabela, local)
      if (mesmoConteudo(junta, { bottle1: remoto.bottle1, bottle2: remoto.bottle2, half_cups: remoto.half_cups })) {
        await store.put({ ...remoto, xp_granted: Boolean(local.xp_granted) } as never)
        await fila.delete([tabela, r.id])
      } else {
        // a junção é uma versão nova: carimbo novo e pendência, para valer também no servidor
        await gravar(tx, 'water_logs', { ...(local as unknown as WaterLog), ...junta, total_ml: totalAgua(junta) })
      }
      res.aplicados++
      continue
    }
    const venceu = localVence(p, r)
    const automatico = fixoAutomatico(r.id, vivo ? local : null, p.alterado_em) || fixoAutomatico(r.id, remoto, r.alterado_em)
    if (!automatico) guardar(r, vivo ? local : null, p.alterado_em, venceu)
    if (venceu) continue
    await aplicar()
    await fila.delete([tabela, r.id])
    if (tabela === 'checkins' && r.id.endsWith(':night')) {
      // a noite daqui perdeu: os gastos dela, que ainda não tinham saído do aparelho, vão junto (RN144)
      for (const g of (await tx.objectStore('expenses').index('por_dia').getAll(r.id.slice(0, 10))) as Expense[]) {
        const pg = g.checkin_id === r.id ? await fila.get(['expenses', g.id]) : undefined
        if (!pg || pg.excluido) continue
        guardar({ ...r, tabela: 'expenses', id: g.id }, g as unknown as Conteudo, pg.alterado_em, false)
        await tx.objectStore('expenses').delete(g.id)
        await fila.delete(['expenses', g.id])
      }
    }
  }

  // XP é derivado: recalcula cada dia tocado, os dias de registro das metas mexidas e, se a configuração mudou, todo dia com aporte
  const aportes = metas.size || configMudou ? ((await tx.objectStore('savings_deposits').getAll()) as SavingsDeposit[]) : []
  for (const a of aportes) if (configMudou || metas.has(a.meta_id)) dias.add(a.registered_day)
  for (const d of dias) await recalcularXp(tx, d)
  if (op.fim) await gerarFixosTx(tx, (await configDaTx(tx)).bolso, op.hoje)

  if (versoes.length !== antes) {
    await por(tx, META_SYNC.substituidas, JSON.stringify(podarVersoes(versoes, op.agoraServidorMs)))
    await por(tx, META_SYNC.novos, String((Number(await valor(tx, META_SYNC.novos)) || 0) + res.conflitos))
  }
  if (res.invalidos) await por(tx, META_SYNC.invalidos, String((Number(await valor(tx, META_SYNC.invalidos)) || 0) + res.invalidos))
  await por(tx, META_SYNC.cursor, String(op.cursor))
  await tx.done
  res.dias = [...dias]
  return res
}

/**
 * A conta foi substituída inteira em outro aparelho (época nova). O que esperava aqui e foi feito antes disso não entra
 * por cima: vai para "Versões substituídas" e sai do aparelho, que fica igual à conta (RN166).
 * `jaPerdidas` são as alterações daqui que perderam para o backup ao aplicar as páginas desta mesma rodada: entram na conta do aviso.
 */
export async function descartarAnterioresA(db: Banco, epocaEm: string, agoraIso: string, jaPerdidas = 0): Promise<number> {
  const tx = abrirTx(db)
  const fila = tx.objectStore('sync_pendentes')
  const meu = nomeDoAparelho((await valor(tx, META_SYNC.aparelho)) ?? '')
  const versoes = lerJson<VersaoSubstituida[]>(await valor(tx, META_SYNC.substituidas), [])
  const dias = new Set<string>()
  let perdidas = 0
  for (const p of await fila.getAll()) {
    if (p.alterado_em >= epocaEm) continue
    await fila.delete([p.tabela, p.id])
    if (p.excluido || p.tabela === TABELA_CONFIG) continue
    const local = (await tx.objectStore(p.tabela).get(chaveLocal(p.tabela, p.id) as never)) as Conteudo | undefined
    if (!local) continue
    perdidas++
    versoes.push({
      chave: `${p.tabela}|${p.id}|${p.alterado_em}`, tabela: p.tabela, id: p.id, dia: diaDe(p.tabela, local), em: agoraIso, motivo: 'restauracao',
      perdeu: { dados: local, alterado_em: p.alterado_em, aparelho: meu }, ficou: { dados: null, alterado_em: epocaEm, aparelho: 'backup' },
    })
    await tx.objectStore(p.tabela).delete(chaveLocal(p.tabela, p.id) as never)
    const d = diaDe(p.tabela, local)
    if (d && p.tabela !== 'fixed_removals') dias.add(d)
  }
  for (const d of dias) await recalcularXp(tx, d)
  if (perdidas) {
    await por(tx, META_SYNC.substituidas, JSON.stringify(podarVersoes(versoes, Date.parse(agoraIso))))
    await por(tx, META_SYNC.novos, String((Number(await valor(tx, META_SYNC.novos)) || 0) + perdidas))
  }
  if (perdidas + jaPerdidas) await por(tx, META_SYNC.nota, JSON.stringify({ restaurada_em: epocaEm, perdidas: perdidas + jaPerdidas } satisfies NotaSync))
  await tx.done
  return perdidas
}

// ---------- estado do aparelho ----------

export async function gravarEpoca(db: Banco, epoca: number): Promise<void> {
  await db.put('meta', { key: META_SYNC.epoca, value: String(epoca) })
}

/**
 * Guarda a diferença contra a hora do servidor (usada nos carimbos quando passa de 2 minutos) e desfaz um relógio
 * híbrido que ficou no futuro por causa de data errada no aparelho, para ele não vencer conflitos para sempre (RN148).
 */
export async function registrarHoraDoServidor(db: Banco, servidorMs: number, aparelhoMs: number): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  const desvio = servidorMs - aparelhoMs
  await tx.store.put({ key: META_SYNC.desvio, value: String(Math.abs(desvio) > 120_000 ? desvio : 0) })
  const relogio = (await tx.store.get(META_SYNC.relogio))?.value
  if (relogio && Date.parse(relogio) > servidorMs + 300_000) await tx.store.put({ key: META_SYNC.relogio, value: new Date(servidorMs).toISOString() })
  await tx.done
}

/** Resultado do ciclo para Ajustes e para a faixa de erro longo: `desde` é o começo da sequência de falhas. */
export async function registrarResultado(db: Banco, erro: TipoErroSync | null, agoraIso: string): Promise<void> {
  const tx = db.transaction('meta', 'readwrite')
  const atual = lerJson<UltimaSync>((await tx.store.get(META_SYNC.ultima))?.value, { ok_em: null, erro: null })
  const nova: UltimaSync = erro
    ? { ok_em: atual.ok_em, erro: { tipo: erro, em: agoraIso, desde: atual.erro && atual.erro.tipo !== 'rede' ? atual.erro.desde : agoraIso } }
    : { ok_em: agoraIso, erro: null }
  await tx.store.put({ key: META_SYNC.ultima, value: JSON.stringify(nova) })
  await tx.done
}

/**
 * A conta deixou de existir no servidor: o aparelho fica desconectado, com tudo o que tem, e não reenvia nada sozinho.
 * Com `nota`, foi outro aparelho que apagou e a seção avisa (RN162); sem ela, foi este mesmo (RN161).
 * As lápides saem da fila: sem conta, a fila volta a ser só "o que existe aqui".
 */
export async function desconectarConta(db: Banco, nota: 'conta_apagada' | null): Promise<void> {
  const tx = abrirTx(db)
  const meta = tx.objectStore('meta')
  for (const chave of [META_SYNC.sessao, META_SYNC.usuario, META_SYNC.email, META_SYNC.cursor, META_SYNC.epoca, META_SYNC.ultima,
    META_SYNC.recusados, META_SYNC.invalidos, META_SYNC.nota]) await meta.delete(chave)
  for (const p of await tx.objectStore('sync_pendentes').getAll()) if (p.excluido) await tx.objectStore('sync_pendentes').delete([p.tabela, p.id])
  if (nota) await por(tx, META_SYNC.nota, JSON.stringify(nota satisfies NotaSync))
  await tx.done
}

export const definirMeta = (db: Banco, chave: string, v: string | null): Promise<unknown> =>
  (v === null ? db.delete('meta', chave) : db.put('meta', { key: chave, value: v }))

/** "Usar esta versão": regrava a versão guardada como uma alteração nova, que sincroniza como qualquer outra (RN146). */
export async function usarVersao(db: Banco, chave: string): Promise<boolean> {
  const tx = abrirTx(db)
  const versoes = lerJson<VersaoSubstituida[]>(await valor(tx, META_SYNC.substituidas), [])
  const v = versoes.find((x) => x.chave === chave)
  const reg = v?.perdeu.dados ? deRemoto(v.tabela, v.id, v.perdeu.dados, v.perdeu.alterado_em) : null
  if (!v || !reg) {
    await tx.done
    return false
  }
  if (v.tabela === TABELA_CONFIG) {
    await por(tx, ID_CONFIG, JSON.stringify(reg))
    await pendenciaDaConfig(tx)
  } else {
    await gravar(tx, v.tabela, reg as never)
    const d = diaDe(v.tabela, reg)
    if (d && v.tabela !== 'fixed_removals') await recalcularXp(tx, d)
  }
  await por(tx, META_SYNC.substituidas, JSON.stringify(versoes.filter((x) => x.chave !== chave)))
  await tx.done
  return true
}

// ---------- restaurar backup com conta (RN165) ----------

export interface ConteudoRestauracao {
  /** Estado completo que a conta passa a ter, nas tabelas do escopo. */
  mudancas: Mudanca[]
  /** Tabelas substituídas. Nulo quer dizer todas (backup v3 em diante); v1 e v2 só trocam as que trazem (RN57). */
  escopo: TabelaRemota[] | null
}

/** Monta, a partir de um backup já validado, o que `sync_substituir_tudo` recebe. Só lê o aparelho (o orçamento atual, quando o arquivo não traz). */
export async function montarRestauracao(db: Banco, tabelas: Partial<TabelasApp>, config: Personalizacao | null, agoraIso: string): Promise<ConteudoRestauracao> {
  const itens = new Map<string, Mudanca>()
  const escopo: TabelaRemota[] = []
  for (const tabela of TABELAS_SYNC) {
    const lista = tabelas[tabela] as object[] | undefined
    if (!lista) continue
    escopo.push(tabela)
    // id repetido no arquivo: vale o último, como na gravação local
    for (const r of lista) {
      const id = idSync(tabela, r)
      // restaurar é uma ação de agora: a data de alteração do arquivo, quando existe, não vale
      itens.set(`${tabela}|${id}`, { tabela, id, dados: { ...paraRemoto(tabela, r), updated_at: agoraIso }, excluido: false, alterado_em: agoraIso, formato: FORMATO })
    }
  }
  if (config) {
    escopo.push(TABELA_CONFIG)
    // sem "bolso" no arquivo, o orçamento salvo é mantido, igual à gravação local (RN30)
    const atual = lerConfig((await db.get('meta', ID_CONFIG))?.value)
    const dados = paraRemoto(TABELA_CONFIG, { ...config, bolso: config.bolso ?? atual.bolso })
    itens.set(`${TABELA_CONFIG}|${ID_CONFIG}`, { tabela: TABELA_CONFIG, id: ID_CONFIG, dados, excluido: false, alterado_em: agoraIso, formato: FORMATO })
  }
  return { mudancas: [...itens.values()], escopo: escopo.length === TABELAS_SYNC.length + 1 ? null : escopo }
}

/**
 * Depois que o servidor confirmou a troca: grava o backup neste aparelho e, na mesma transação, tira da fila o que a conta
 * já tem (o que foi enviado e as exclusões, que o servidor fez sozinho), guarda a época nova e adianta o relógio até o carimbo da troca.
 * Fica na fila só o que nasceu aqui depois (fixo do mês lançado ao importar) e o que é de tabela fora do escopo.
 */
export async function aplicarRestauracao(
  db: Banco, tabelas: Partial<TabelasApp>, config: Personalizacao | null, hoje: string, conteudo: ConteudoRestauracao, troca: { epoca: number; carimbo: string },
): Promise<void> {
  const enviados = new Set(conteudo.mudancas.map((m) => `${m.tabela}|${m.id}`))
  await importarTabelas(db, tabelas, config, hoje, async (tx) => {
    const fila = tx.objectStore('sync_pendentes')
    for (const p of await fila.getAll()) {
      if (conteudo.escopo && !conteudo.escopo.includes(p.tabela)) continue
      if (p.excluido || enviados.has(`${p.tabela}|${p.id}`)) await fila.delete([p.tabela, p.id])
    }
    await por(tx, META_SYNC.epoca, String(troca.epoca))
    const relogio = await valor(tx, META_SYNC.relogio)
    if (!relogio || troca.carimbo > relogio) await por(tx, META_SYNC.relogio, troca.carimbo)
    await tx.objectStore('meta').delete(META_SYNC.nota)
  })
}

// ---------- primeira sincronização ----------

/** Tudo o que o aparelho tem, no formato que viaja. Serve para comparar com a conta e para "usar só os deste aparelho". */
export async function lerTudoLocal(db: Banco): Promise<{ registros: Mudanca[]; config: Conteudo | null }> {
  const tx = abrirTx(db)
  const registros: Mudanca[] = []
  for (const tabela of TABELAS_SYNC) {
    for (const r of (await tx.objectStore(tabela).getAll()) as unknown as Conteudo[]) {
      registros.push({ tabela, id: idSync(tabela, r), dados: paraRemoto(tabela, r), excluido: false, alterado_em: String(r.updated_at ?? ''), formato: FORMATO })
    }
  }
  const cfg = await valor(tx, ID_CONFIG)
  await tx.done
  return { registros, config: cfg ? (lerConfig(cfg) as unknown as Conteudo) : null }
}

export type ModoPrimeira = 'enviar' | 'baixar' | 'juntar' | 'so_conta' | 'so_aparelho'
export interface OpcoesPrimeira {
  modo: ModoPrimeira
  /** A conta já tem configuração guardada. */
  configNaConta: boolean
  /** Só em "juntar" com configurações diferentes: qual das duas vale (decisão D4). */
  escolhaConfig?: 'conta' | 'aparelho'
  /** Só em "usar só os deste aparelho": o que `sync_substituir_tudo` devolveu. */
  substituida?: { epoca: number; carimbo: string }
}

/** Carimbo de uma configuração que deve perder para a da conta (o menor que o servidor aceita). */
const CARIMBO_MINIMO = '2000-01-01T00:00:00.000Z'

/**
 * Vincula o aparelho à conta, numa transação: zera o cursor, garante que tudo o que existe aqui está na fila de envio
 * (menos em "usar só os da conta", que apaga os registros daqui) e ajusta a pendência da configuração conforme a escolha.
 * Depois disso o ciclo normal faz o resto e pode ser retomado se for interrompido, sem perguntar de novo (RN133).
 */
export async function vincular(db: Banco, conta: { id: string; email: string }, op: OpcoesPrimeira): Promise<void> {
  const tx = abrirTx(db)
  const fila = tx.objectStore('sync_pendentes')
  const meta = tx.objectStore('meta')
  // lápides são de outra conta (ou de nenhuma): não viajam para esta
  for (const p of await fila.getAll()) if (p.excluido || op.modo === 'so_conta' || op.modo === 'so_aparelho') await fila.delete([p.tabela, p.id])
  if (op.modo === 'so_conta') {
    for (const tabela of [...TABELAS_SYNC, 'xp_events'] as const) await tx.objectStore(tabela).clear()
  } else if (op.modo !== 'so_aparelho') {
    for (const tabela of TABELAS_SYNC) {
      for (const r of (await tx.objectStore(tabela).getAll()) as unknown as Conteudo[]) {
        const id = idSync(tabela, r)
        if (!(await fila.get([tabela, id]))) await fila.put({ tabela, id, alterado_em: String(r.updated_at ?? CARIMBO_MINIMO), excluido: false })
      }
    }
  }
  const temConfig = Boolean(await meta.get(ID_CONFIG))
  const chaveConfig: [string, string] = [TABELA_CONFIG, ID_CONFIG]
  if (!temConfig || op.modo === 'so_aparelho') await fila.delete(chaveConfig)
  else if (op.modo === 'enviar' || op.escolhaConfig === 'aparelho') await pendenciaDaConfig(tx)
  else if ((op.modo === 'baixar' || op.modo === 'so_conta') && op.configNaConta) await fila.delete(chaveConfig)
  else if (op.escolhaConfig === 'conta') await fila.put({ tabela: TABELA_CONFIG, id: ID_CONFIG, alterado_em: CARIMBO_MINIMO, excluido: false })
  else if (!(await fila.get(chaveConfig))) await pendenciaDaConfig(tx)

  await meta.put({ key: META_SYNC.usuario, value: conta.id })
  await meta.put({ key: META_SYNC.email, value: conta.email })
  await meta.put({ key: META_SYNC.cursor, value: '0' })
  await meta.delete(META_SYNC.ultima)
  await meta.delete(META_SYNC.nota)
  await meta.delete(META_SYNC.invalidos)
  if (op.substituida) {
    await meta.put({ key: META_SYNC.epoca, value: String(op.substituida.epoca) })
    const relogio = (await meta.get(META_SYNC.relogio))?.value
    if (!relogio || op.substituida.carimbo > relogio) await meta.put({ key: META_SYNC.relogio, value: op.substituida.carimbo })
  } else await meta.delete(META_SYNC.epoca)
  await tx.done
}
