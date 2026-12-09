// Leitura dos arquivos `.ics` escolhidos na aba Agenda: confere os limites, lê os bytes e monta o que a prévia mostra. Nada é gravado aqui.
import { idDoUid, lerIcs, LIMITES_ICS, sugerirArea, type EventoIcs, type ForaIcs } from '../dominio/ics'
import type { ConfigAreas } from '../dominio/areas'
import type { AreaId } from '../dominio/tipos'

export interface ArquivoIcs {
  nome: string
  /** Nome do calendário (`X-WR-CALNAME`) ou, sem ele, o do arquivo sem a extensão. */
  rotulo: string
  /** Mensagem pronta quando o arquivo inteiro foi recusado; os outros seguem (RN222). */
  erro: string | null
  eventos: (EventoIcs & { id: string })[]
  fora: ForaIcs[]
  areaSugerida: AreaId
}

export const MENSAGEM_MUITOS_ARQUIVOS = `Escolha até ${LIMITES_ICS.arquivos} arquivos por vez.`
const ERROS = {
  nao_calendario: 'não é um arquivo de calendário (.ics).',
  sem_eventos: 'não tem nenhum evento.',
  eventos_demais: `tem eventos demais (máximo ${LIMITES_ICS.eventos}).`,
  grande: 'é grande demais (máximo 1 MB).',
}

/** Lança se o navegador não tem `crypto.subtle` (fora de HTTPS): quem chama mostra o erro de importação (risco R7). */
export async function lerArquivosIcs(arquivos: File[], areas: ConfigAreas): Promise<ArquivoIcs[]> {
  const vistos = new Set<string>()
  const saida: ArquivoIcs[] = []
  for (const f of arquivos) {
    const semExtensao = f.name.replace(/\.ics$/i, '')
    const recusado = (motivo: keyof typeof ERROS): ArquivoIcs =>
      ({ nome: f.name, rotulo: semExtensao, erro: `“${f.name}” ${ERROS[motivo]}`, eventos: [], fora: [], areaSugerida: 'projeto' })
    if (f.size > LIMITES_ICS.bytes) {
      saida.push(recusado('grande'))
      continue
    }
    const r = lerIcs(new Uint8Array(await f.arrayBuffer()), vistos)
    if (!r.ok) {
      saida.push(recusado(r.erro))
      continue
    }
    const eventos = await Promise.all(r.eventos.map(async (e) => ({ ...e, id: await idDoUid(e.uid) })))
    const rotulo = r.calendario ?? semExtensao
    saida.push({ nome: f.name, rotulo, erro: null, eventos, fora: r.fora, areaSugerida: sugerirArea(rotulo, areas) })
  }
  return saida
}
