import { useEffect, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import { arquivoDieta, bancoDieta, exportarDieta, importarDieta } from '../dados/dieta'
import { entregarArquivos } from '../dados/fotos'
import { CREDITOS_FONTES, lerArquivoDieta, type ArquivoDieta } from '../dominio/dieta'
import { dataBr } from './dieta-textos'

// Seção "Dieta" dos Ajustes: exportar e importar os dados da dieta em JSON (ficam só neste aparelho, fora do backup
// principal e da sincronização) e os créditos das fontes dos valores.

export function SecaoDieta({ ctx }: { ctx: Ctx }) {
  // o arquivo fica pronto antes do toque: o Safari só abre o compartilhar dentro do gesto
  const [pronto, setPronto] = useState<File | null>(null)
  const [pendente, setPendente] = useState<ArquivoDieta | null>(null)
  const [erro, setErro] = useState('')
  const [importando, setImportando] = useState(false)
  const entrada = useRef<HTMLInputElement>(null)
  const { hoje } = ctx

  // muda depois de importar, para montar o arquivo de novo
  const [versao, setVersao] = useState(0)
  useEffect(() => {
    let vivo = true
    bancoDieta().then((db) => exportarDieta(db, new Date())).then((a) => { if (vivo) setPronto(arquivoDieta(a, hoje)) }, () => { if (vivo) setPronto(null) })
    return () => { vivo = false }
  }, [hoje, versao])

  async function exportar() {
    if (!pronto) return
    try {
      const r = await entregarArquivos([pronto])
      if (r === 'baixado') ctx.avisar('Arquivo da dieta salvo.')
    } catch {
      ctx.avisar('Não consegui exportar. Tente de novo.', 'erro')
    }
  }

  async function escolher(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    setErro('')
    if (!f) return
    const r = lerArquivoDieta(await f.text())
    if (!r.ok) return setErro(r.erro)
    setPendente(r.arquivo)
  }

  async function confirmar() {
    if (!pendente || importando) return
    setImportando(true)
    try {
      await importarDieta(await bancoDieta(), pendente)
      setPendente(null)
      setVersao((v) => v + 1)
      ctx.avisar('Dados da dieta restaurados.')
    } catch {
      setPendente(null)
      ctx.avisar('Não consegui importar. Nada foi alterado.', 'erro')
    } finally {
      setImportando(false)
    }
  }

  const emUso = pendente?.planos.find((p) => p.arquivadoEm === null)
  return (
    <>
      <h2>Dieta</h2>
      <section className="card">
        <p className="help dt-sem-mt">O plano, os registros e os alimentos cadastrados ficam só neste aparelho. Não vão no backup acima nem na sincronização: guarde este arquivo à parte.</p>
        <div className="dt-botoes">
          <button type="button" className="btn2" disabled={!pronto} onClick={() => void exportar()}><Icone nome="download" />Exportar dados da dieta</button>
          <button type="button" className="btn2" onClick={() => entrada.current?.click()}><Icone nome="upload" />Importar dados da dieta</button>
        </div>
        <input ref={entrada} type="file" accept="application/json,.json" hidden onChange={(e) => void escolher(e)} aria-label="Arquivo da dieta" />
        {erro && <p className="err" role="alert">{erro}</p>}
        <details className="dt-creditos">
          <summary>Créditos das fontes dos valores</summary>
          {CREDITOS_FONTES.map((c) => <p key={c.titulo}><b>{c.titulo}.</b> {c.texto}</p>)}
        </details>
      </section>

      <Dialogo aberto={pendente !== null} aoFechar={() => { if (!importando) setPendente(null) }} titulo="Importar os dados da dieta?" idTitulo="dlg-dt-importar">
        {pendente && (
          <>
            <ul className="dt-lista-imp">
              <li>{pendente.planos.length} {pendente.planos.length === 1 ? 'plano' : 'planos'}{emUso ? `, em uso o de ${dataBr(emUso.data)}` : ''}</li>
              <li>{pendente.registros.length} registros de refeição</li>
              <li>{pendente.alimentos.length} alimentos cadastrados</li>
            </ul>
            <p><b>Isto substitui tudo o que a dieta tem neste aparelho.</b> O resto do app não muda.</p>
            <div className="acoes">
              <button type="button" className="cta" disabled={importando} onClick={() => void confirmar()}>{importando ? <><span className="gira" />Importando...</> : 'Substituir os dados da dieta'}</button>
              <button type="button" className="btn2" disabled={importando} onClick={() => setPendente(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>
    </>
  )
}
