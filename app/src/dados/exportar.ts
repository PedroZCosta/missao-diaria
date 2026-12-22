import { montarBackup } from '../dominio/backup'
import { registrarExport, tabelasDe } from './banco'
import type { Ctx } from './contexto'

/**
 * Exporta o backup (M9). Com suporte a compartilhar arquivo (iOS), abre a folha de compartilhar e só registra
 * a data do backup quando o usuário salva; cancelar não muda nada. Sem suporte, baixa o arquivo como antes.
 */
export async function exportarBackup(ctx: Ctx): Promise<void> {
  const { dados, db, hoje } = ctx
  const agora = new Date()
  const json = JSON.stringify(montarBackup(tabelasDe(dados), agora, dados.config), null, 2)
  const nome = `missao-diaria-backup-${hoje}.json`
  const arquivo = new File([json], nome, { type: 'application/json' })
  const compartilhar = typeof navigator.canShare === 'function' && navigator.canShare({ files: [arquivo] })
  if (compartilhar) {
    try {
      await navigator.share({ files: [arquivo], title: 'Backup do Missão Diária' })
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      ctx.avisar('Não consegui abrir o compartilhamento. Tente de novo.', 'erro')
      return
    }
  } else {
    const url = URL.createObjectURL(arquivo)
    const a = document.createElement('a')
    a.href = url
    a.download = nome
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  await registrarExport(db, agora.toISOString())
  await ctx.recarregar()
  // o aviso segue o caminho usado: no iPhone o arquivo foi compartilhado; no computador, baixado
  ctx.avisar(compartilhar ? 'Backup salvo. Guarde o arquivo em Arquivos ou no iCloud.' : 'Backup baixado. Está na pasta Downloads.')
}
