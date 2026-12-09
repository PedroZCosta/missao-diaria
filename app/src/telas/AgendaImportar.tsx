import { useState } from 'react'
import type { ArquivoIcs } from '../dados/ics-arquivos'
import { registroDoIcs, situacaoDe, type SituacaoIcs } from '../dominio/ics'
import { areasDisponiveis, infoArea, type ConfigAreas } from '../dominio/areas'
import type { AgendaEvent, AreaId } from '../dominio/tipos'

const PALAVRAS: Record<SituacaoIcs, [string, string]> = {
  novo: ['novo', 'novos'], igual: ['igual', 'iguais'], atualizado: ['atualizado', 'atualizados'], mantido: ['mantido', 'mantidos'],
}
const ORDEM: SituacaoIcs[] = ['novo', 'igual', 'atualizado', 'mantido']
const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** "28 eventos importados."; com atualizados, "20 novos e 8 atualizados." (seção 7.6). */
export function mensagemDaImportacao(novos: number, atualizados: number): string {
  if (!atualizados) return novos === 1 ? '1 evento importado.' : `${novos} eventos importados.`
  if (!novos) return atualizados === 1 ? '1 evento atualizado.' : `${atualizados} eventos atualizados.`
  return `${contar(novos, 'novo', 'novos')} e ${contar(atualizados, 'atualizado', 'atualizados')}.`
}

/**
 * Prévia da importação de `.ics` (fluxo F4): uma linha por arquivo, com a contagem e a área. Nada é gravado antes de confirmar,
 * e `aoConfirmar` grava tudo numa transação só; se devolver falso, a folha continua aberta com o erro (RN221, RN236).
 */
export function PreviaImportacao({ arquivos, existentes, areas, aoConfirmar, aoFechar }: {
  arquivos: ArquivoIcs[]
  existentes: AgendaEvent[]
  areas: ConfigAreas
  aoConfirmar: (registros: Omit<AgendaEvent, 'updated_at'>[], novos: number, atualizados: number) => Promise<boolean>
  aoFechar: () => void
}) {
  const [areaDe, setAreaDe] = useState<AreaId[]>(() => arquivos.map((a) => a.areaSugerida))
  const [substituir, setSubstituir] = useState(false)
  const [importando, setImportando] = useState(false)
  const [erro, setErro] = useState(false)
  const porId = new Map(existentes.map((e) => [e.id, e]))

  const registros: Omit<AgendaEvent, 'updated_at'>[] = []
  const total: Record<SituacaoIcs, number> = { novo: 0, igual: 0, atualizado: 0, mantido: 0 }
  let editados = 0
  let outroFuso = 0
  const linhas = arquivos.map((a, i) => {
    const n: Record<SituacaoIcs, number> = { novo: 0, igual: 0, atualizado: 0, mantido: 0 }
    for (const e of a.eventos) {
      const atual = porId.get(e.id)
      const s = situacaoDe(e, areaDe[i], atual, substituir)
      n[s]++
      total[s]++
      if (e.outroFuso) outroFuso++
      // editados no app que o arquivo mudaria: são os que a opção de substituir alcança
      if (atual && situacaoDe(e, areaDe[i], atual, false) === 'mantido') editados++
      if (s === 'novo' || s === 'atualizado') registros.push(registroDoIcs(e.id, e, areaDe[i], atual?.created_at ?? new Date().toISOString()))
    }
    return ORDEM.filter((s) => n[s] > 0).map((s) => contar(n[s], ...PALAVRAS[s])).join(', ') || 'nenhum evento aproveitado'
  })

  async function importar() {
    if (importando || registros.length === 0) return
    setImportando(true)
    setErro(false)
    if (!(await aoConfirmar(registros, total.novo, total.atualizado))) {
      setErro(true)
      setImportando(false)
    }
  }

  return (
    <>
      <ul className="agimp">
        {arquivos.map((a, i) => (
          <li key={i}>
            {a.erro ? <p className="err" role="alert">{a.erro}</p> : (
              <>
                <div className="agimplin">
                  <span className="sp"><b>{a.rotulo}</b> · <span className="num">{linhas[i]}</span></span>
                  <select className="fld" aria-label={`Área dos eventos de ${a.rotulo}`} value={areaDe[i]} disabled={importando}
                    onChange={(e) => setAreaDe(areaDe.map((x, j) => (j === i ? e.target.value : x)))}>
                    {[...areasDisponiveis(areas), ...(areasDisponiveis(areas).some((x) => x.slug === areaDe[i]) ? [] : [infoArea(areas, areaDe[i])])].map((x) => <option key={x.slug} value={x.slug}>{x.nome}</option>)}
                  </select>
                </div>
                {a.fora.length > 0 && (
                  <details className="detalhes agfora">
                    <summary><span className="sp mut">{a.fora.length === 1 ? '1 evento ficou de fora.' : `${a.fora.length} eventos ficaram de fora.`}</span>Ver quais</summary>
                    <ul>{a.fora.map((f, j) => <li key={j}>{f.titulo}: {f.motivo}</li>)}</ul>
                  </details>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {outroFuso > 0 && <p className="help" role="status">{outroFuso === 1 ? '1 evento usa outro fuso.' : `${outroFuso} eventos usam outro fuso.`} Usei a hora escrita no arquivo.</p>}
      {editados > 0 && (
        <label className="agmarca">
          <input type="checkbox" checked={substituir} disabled={importando} onChange={(e) => setSubstituir(e.target.checked)} />
          Substituir também os que eu editei ({editados})
        </label>
      )}
      {erro && <p className="err" role="alert">Não consegui importar. Nada foi alterado.</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={importando || registros.length === 0} onClick={() => void importar()}>
          {importando ? <><span className="gira" />Importando...</>
            : registros.length === 0 ? 'Nada novo para importar'
              : registros.length === 1 ? 'Importar 1 evento' : `Importar ${registros.length} eventos`}
        </button>
        <button type="button" className="btn2" disabled={importando} onClick={aoFechar}>{registros.length === 0 ? 'Fechar' : 'Cancelar'}</button>
      </div>
    </>
  )
}
