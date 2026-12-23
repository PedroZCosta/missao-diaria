// Monta as linhas de texto de uma página de PDF a partir dos pedaços que o pdf.js devolve (getTextContent).
// O pdf.js entrega os pedaços na ordem do arquivo, que nem sempre é a de leitura: aqui eles são ordenados de cima
// para baixo e da esquerda para a direita, e os que estão na mesma altura viram uma linha.

/** O que importa de um `TextItem` do pdf.js: texto, posição (transform[4], transform[5]) e largura. */
export interface PedacoTextoPdf { str: string; x: number; y: number; largura: number }

const TOLERANCIA_Y = 2

export function montarLinhasPdf(pedacos: readonly PedacoTextoPdf[]): string[] {
  const its = pedacos.filter((p) => p.str !== '').slice().sort((a, b) => b.y - a.y || a.x - b.x)
  const grupos: { y: number; its: PedacoTextoPdf[] }[] = []
  for (const it of its) {
    const g = grupos.at(-1)
    if (g && Math.abs(g.y - it.y) < TOLERANCIA_Y) g.its.push(it)
    else grupos.push({ y: it.y, its: [it] })
  }
  return grupos
    .map((g) => {
      const ord = g.its.sort((a, b) => a.x - b.x)
      let linha = ''
      ord.forEach((it, i) => {
        const ant = ord[i - 1]
        // espaço só quando há folga entre os pedaços e nenhum dos dois já traz o espaço (ligaduras como "fi" vêm coladas)
        const folga = ant ? it.x - (ant.x + ant.largura) : 0
        if (ant && folga > 1 && !linha.endsWith(' ') && !it.str.startsWith(' ')) linha += ' '
        linha += it.str
      })
      return linha.replace(/\s+/g, ' ').trim()
    })
    .filter((l) => l !== '')
}

/** Junta as páginas num texto só: linhas separadas por \n e páginas por \f (o formato de `interpretarTextoDietbox`). */
export const juntarPaginas = (paginas: readonly string[][]): string => paginas.map((p) => p.join('\n')).join('\n\f\n')
