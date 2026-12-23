// Normalização de texto para comparar nomes de alimentos: minúsculas, sem acento, sem pontuação e sem palavras vazias.

const PALAVRAS_VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'em', 'a', 'o', 'as', 'os', 'para', 'ou', 'tipo', 'ao', 'na', 'no'])

export const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Palavras significativas de um nome, já normalizadas. "Macarrão Cozido(a)" vira ['macarrao', 'cozido']. */
export function palavras(s: string): string[] {
  return semAcento(s.toLowerCase())
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((p) => p && !PALAVRAS_VAZIAS.has(p))
}

/** Chave de comparação de um nome: as palavras significativas separadas por espaço. */
export const normalizarTexto = (s: string) => palavras(s).join(' ')

/** Radical simples para comparar plural e gênero: "cozidas" e "cozido" dão "cozid". */
export const radical = (p: string) => (p.length > 3 ? p.replace(/s$/, '').replace(/[aoe]$/, '') : p)

/**
 * Nome de alimento arrumado para a tela, o mesmo em todas as telas da Dieta. A TACO escreve "Pão, de queijo, assado"
 * e o plano "Macarrão Cozido(a)"; na tela ficam "Pão de queijo assado" e "Macarrão cozido".
 */
export function nomeDeExibicao(nome: string): string {
  const s = nome
    .replace(/\((a|o|as|os)\)/gi, '')
    .replace(/\s*\(([^)]*)\)/g, ' $1')
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}
