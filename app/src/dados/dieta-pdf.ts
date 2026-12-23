import { interpretarTextoDietbox, juntarPaginas, ligarPlano, montarLinhasPdf, type PedacoTextoPdf, type ResultadoInterpretacao, type TabelaAlimentos } from '../dominio/dieta'

// Leitura do PDF do plano no próprio aparelho, com o pdf.js (pdfjs-dist, build "legacy", a recomendada para Safari).
// O pdf.js e o worker são carregados só aqui, por import dinâmico: não pesam a abertura do app nem o cache inicial
// do service worker (ficam no cache depois do primeiro uso). O arquivo não sai do aparelho.

/** Texto do PDF, linhas separadas por \n e páginas por \f. Rejeita se o arquivo não for um PDF legível. */
export async function lerTextoDoPdf(arquivo: Blob): Promise<string> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) })
  try {
    const doc = await tarefa.promise
    const paginas: string[][] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const conteudo = await (await doc.getPage(n)).getTextContent()
      const pedacos: PedacoTextoPdf[] = []
      for (const it of conteudo.items) if ('str' in it) pedacos.push({ str: it.str, x: it.transform[4], y: it.transform[5], largura: it.width })
      paginas.push(montarLinhasPdf(pedacos))
    }
    return juntarPaginas(paginas)
  } finally {
    // libera o worker e a memória do documento
    await tarefa.destroy()
  }
}

/** Atalho do fluxo de importar: lê o PDF, interpreta e liga os itens à tabela. O resultado ainda passa pela conferência. */
export async function lerPlanoDoPdf(arquivo: Blob, tabela: TabelaAlimentos): Promise<ResultadoInterpretacao> {
  const r = interpretarTextoDietbox(await lerTextoDoPdf(arquivo))
  return { ...r, plano: ligarPlano(r.plano, tabela) }
}
