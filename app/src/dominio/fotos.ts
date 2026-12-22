// Fotos do corpo: regras puras (chave, nome do arquivo, tamanho da redução, dias para comparar).
// As fotos ficam só no aparelho: não entram na sincronização, no backup nem na IA.

export const ANGULOS = ['frente', 'lado', 'costas'] as const
export type Angulo = (typeof ANGULOS)[number]
export const NOMES_ANGULO: Record<Angulo, string> = { frente: 'Frente', lado: 'Lado', costas: 'Costas' }

/** Lado maior da foto guardada, em px. */
export const LADO_MAX = 1600
/** Lado maior da miniatura, em px. */
export const LADO_MINI = 320
export const QUALIDADE_JPEG = 0.82

export const ehAngulo = (s: unknown): s is Angulo => typeof s === 'string' && (ANGULOS as readonly string[]).includes(s)

/** Uma foto por dia e ângulo: a chave é `AAAA-MM-DD:angulo`. */
export const chaveFoto = (dia: string, angulo: Angulo) => `${dia}:${angulo}`

export function lerChaveFoto(chave: string): { dia: string; angulo: Angulo } | null {
  const [dia, angulo, ...resto] = chave.split(':')
  if (resto.length || !/^\d{4}-\d{2}-\d{2}$/.test(dia ?? '') || !ehAngulo(angulo)) return null
  return { dia, angulo }
}

export const nomeArquivoFoto = (dia: string, angulo: Angulo) => `corpo-${dia}-${angulo}.jpg`

/** Dimensões depois de reduzir para caber em `max` no lado maior. Nunca aumenta a imagem. */
export function dimensoesReduzidas(largura: number, altura: number, max: number = LADO_MAX): { largura: number; altura: number } {
  if (!(largura > 0) || !(altura > 0)) return { largura: 0, altura: 0 }
  const escala = Math.min(1, max / Math.max(largura, altura))
  return { largura: Math.max(1, Math.round(largura * escala)), altura: Math.max(1, Math.round(altura * escala)) }
}

/** Um dia da linha do tempo, com o que houver de cada ângulo. */
export interface DiaDeFotos<T> { dia: string; fotos: Partial<Record<Angulo, T>> }

/** Agrupa por dia, do mais recente para o mais antigo. */
export function agruparPorDia<T extends { dia: string; angulo: Angulo }>(lista: T[]): DiaDeFotos<T>[] {
  const mapa = new Map<string, DiaDeFotos<T>>()
  for (const f of lista) {
    const d = mapa.get(f.dia) ?? { dia: f.dia, fotos: {} }
    d.fotos[f.angulo] = f
    mapa.set(f.dia, d)
  }
  return [...mapa.values()].sort((a, b) => b.dia.localeCompare(a.dia))
}

/** Primeira foto do dia na ordem frente, lado, costas. */
export const primeiraDoDia = <T>(d: DiaDeFotos<T>): T | null => ANGULOS.map((a) => d.fotos[a]).find((f) => f !== undefined) ?? null

/** Ângulos que os dois dias têm em comum, na ordem frente, lado, costas. */
export const angulosEmComum = <T>(a: DiaDeFotos<T>, b: DiaDeFotos<T>): Angulo[] => ANGULOS.filter((x) => a.fotos[x] && b.fotos[x])

/**
 * Par inicial da comparação: o dia mais recente e o mais antigo que divide algum ângulo com ele (a maior distância).
 * Devolve o par em ordem cronológica (antes, depois) e o primeiro ângulo em comum. Sem par possível, nulo.
 */
export function parInicial<T>(dias: DiaDeFotos<T>[]): { antes: string; depois: string; angulo: Angulo } | null {
  const ordem = [...dias].sort((a, b) => b.dia.localeCompare(a.dia))
  for (let i = 0; i < ordem.length; i++) {
    for (let j = ordem.length - 1; j > i; j--) {
      const comum = angulosEmComum(ordem[i], ordem[j])
      if (comum.length) return { antes: ordem[j].dia, depois: ordem[i].dia, angulo: comum[0] }
    }
  }
  return null
}

/** Dois dias escolhidos em qualquer ordem: devolve em ordem cronológica. */
export const emOrdem = (a: string, b: string): [string, string] => (a <= b ? [a, b] : [b, a])

export function formatarBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  const mb = n / (1024 * 1024)
  return `${(mb < 10 ? mb.toFixed(1) : Math.round(mb).toString()).replace('.', ',')} MB`
}
