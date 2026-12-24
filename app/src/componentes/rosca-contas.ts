// Contas puras da rosca e da barra de macros: separadas do componente para poder testar.

export type Macro = 'prot' | 'carb' | 'gord'
export const MACROS: readonly Macro[] = ['prot', 'carb', 'gord']
export const KCAL_MACRO: Record<Macro, number> = { prot: 4, carb: 4, gord: 9 }
export const NOME_MACRO: Record<Macro, string> = { prot: 'Proteína', carb: 'Carboidrato', gord: 'Gordura' }

export type GramasMacros = Record<Macro, number>

/** kcal de cada macro (gramas negativas ou inválidas contam zero). */
export const kcalDosMacros = (g: GramasMacros): GramasMacros => ({
  prot: Math.max(0, g.prot || 0) * KCAL_MACRO.prot,
  carb: Math.max(0, g.carb || 0) * KCAL_MACRO.carb,
  gord: Math.max(0, g.gord || 0) * KCAL_MACRO.gord,
})

/** Parte das kcal de cada macro em inteiros que somam 100 (maior resto); tudo zero quando não há nada. */
export function percentuaisDeGramas(g: GramasMacros): GramasMacros {
  const k = kcalDosMacros(g)
  const soma = k.prot + k.carb + k.gord
  if (!soma) return { prot: 0, carb: 0, gord: 0 }
  const brutos = MACROS.map((m) => (k[m] / soma) * 100)
  const pisos = brutos.map(Math.floor)
  let resto = 100 - pisos.reduce((a, b) => a + b, 0)
  brutos
    .map((v, i) => [v - pisos[i], i] as const)
    .sort((a, b) => b[0] - a[0])
    .forEach(([, i]) => { if (resto > 0) { pisos[i]++; resto-- } })
  return { prot: pisos[0], carb: pisos[1], gord: pisos[2] }
}

export interface FatiaRosca { macro: Macro | 'trilho'; inicio: number; fim: number }

/**
 * Ângulos das fatias em graus, a partir do topo (-90) no sentido horário, já com o espaço de `folgaGraus` entre elas.
 * Com `planoKcal` maior que o comido, o anel inteiro vale o plano e o que falta vira uma fatia de trilho.
 * Fatia pequena demais ganha um mínimo de 4 graus para continuar visível.
 */
export function fatiasRosca(g: GramasMacros, folgaGraus: number, planoKcal?: number): FatiaRosca[] {
  const k = kcalDosMacros(g)
  const soma = k.prot + k.carb + k.gord
  if (!soma) return []
  const total = Math.max(soma, planoKcal ?? 0)
  const cheio = soma >= total
  let angs = MACROS.map((m) => (k[m] ? Math.max((k[m] / total) * 360, 4) : 0))
  const somaAngs = angs.reduce((a, b) => a + b, 0)
  angs = angs.map((v) => v * (cheio ? 360 / somaAngs : Math.min(1, 360 / somaAngs)))
  const fatias: FatiaRosca[] = []
  let a = -90
  angs.forEach((ang, i) => {
    if (!ang) return
    if (ang > folgaGraus) fatias.push({ macro: MACROS[i], inicio: a + folgaGraus / 2, fim: a + ang - folgaGraus / 2 })
    a += ang
  })
  if (!cheio && 270 - a > folgaGraus) fatias.push({ macro: 'trilho', inicio: a + folgaGraus / 2, fim: 270 - folgaGraus / 2 })
  return fatias
}

/** Número em pt-BR, sem casas por padrão. */
export const numeroBr = (n: number, casas = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })

/** Texto alternativo completo: prefixo, depois cada macro com gramas e percentual. */
export function textoMacros(g: GramasMacros, prefixo?: string): string {
  const pc = percentuaisDeGramas(g)
  const partes = MACROS.map((m, i) => `${NOME_MACRO[m]} ${numeroBr(g[m])} gramas, ${pc[m]}%${i ? '' : ' das calorias'}`)
  return `${prefixo ? prefixo + '. ' : ''}${partes.join('. ')}.`
}
