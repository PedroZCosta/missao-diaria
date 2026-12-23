import type { AjustesDieta, OpcaoPlano } from './tipos'

// Pesos padrão de medidas caseiras, por alimento. Usados quando o plano diz "Fatia: 2" sem dizer quanto pesa a fatia.
// Aparecem na conferência como suposição e o usuário pode trocar (AjustesDieta.pesosMedida).

export interface MedidaPadrao {
  alimentoId: string
  medida: string
  gramas: number
  /** Opções sugeridas na conferência, em gramas. */
  sugestoes: number[]
  /** Como chamar uma medida na pergunta: "fatia", "pão", "ovo, sem a casca". */
  rotulo: string
}

export const MEDIDAS_PADRAO: readonly MedidaPadrao[] = [
  { alimentoId: 'taco-52', medida: 'fatia', gramas: 25, sugestoes: [20, 25, 30, 35], rotulo: 'fatia' },
  { alimentoId: 'taco-53', medida: 'unidade', gramas: 50, sugestoes: [40, 50, 60], rotulo: 'pão' },
  { alimentoId: 'comp-peito-peru', medida: 'fatia', gramas: 15, sugestoes: [10, 15, 20], rotulo: 'fatia' },
  { alimentoId: 'taco-488', medida: 'unidade', gramas: 50, sugestoes: [45, 50, 60], rotulo: 'ovo, sem a casca' },
  { alimentoId: 'taco-79', medida: 'folha', gramas: 10, sugestoes: [5, 10, 15], rotulo: 'folha' },
  { alimentoId: 'taco-8', medida: 'unidade', gramas: 5, sugestoes: [5, 6, 8], rotulo: 'biscoito' },
  { alimentoId: 'comp-oregano', medida: 'colher de chá', gramas: 1, sugestoes: [0.5, 1, 2], rotulo: 'colher de chá' },
  // para registrar o que foi comido fora do plano
  { alimentoId: 'comp-frutas-vermelhas', medida: 'xícara', gramas: 100, sugestoes: [80, 100, 120], rotulo: 'xícara' },
  { alimentoId: 'comp-pizza-mucarela', medida: 'fatia', gramas: 100, sugestoes: [80, 100, 120], rotulo: 'fatia' },
  { alimentoId: 'taco-140', medida: 'unidade', gramas: 25, sugestoes: [20, 25, 40], rotulo: 'pão de queijo' },
  { alimentoId: 'taco-386', medida: 'unidade', gramas: 110, sugestoes: [80, 110, 140], rotulo: 'coxinha' },
  { alimentoId: 'taco-56', medida: 'unidade', gramas: 90, sugestoes: [70, 90, 120], rotulo: 'pastel' },
  { alimentoId: 'taco-417', medida: 'unidade', gramas: 90, sugestoes: [60, 90, 120], rotulo: 'hambúrguer' },
  { alimentoId: 'taco-474', medida: 'lata', gramas: 350, sugestoes: [269, 350, 473], rotulo: 'lata' },
  { alimentoId: 'taco-480', medida: 'lata', gramas: 350, sugestoes: [220, 350], rotulo: 'lata' },
  { alimentoId: 'taco-561', medida: 'concha', gramas: 140, sugestoes: [100, 140, 180], rotulo: 'concha' },
]

export const chaveMedida = (alimentoId: string, medida: string) => `${alimentoId}|${medida}`
export const ehMedidaDireta = (medida: string) => medida === 'g' || medida === 'ml'

export const medidaPadrao = (alimentoId: string, medida: string): MedidaPadrao | null =>
  MEDIDAS_PADRAO.find((m) => m.alimentoId === alimentoId && m.medida === medida) ?? null

/** Medidas caseiras conhecidas de um alimento (para o seletor de quantidade dos extras). */
export const medidasDoAlimento = (alimentoId: string, ajustes?: AjustesDieta): { medida: string; gramas: number }[] => {
  const r = new Map<string, number>()
  for (const m of MEDIDAS_PADRAO) if (m.alimentoId === alimentoId) r.set(m.medida, m.gramas)
  for (const [k, g] of Object.entries(ajustes?.pesosMedida ?? {})) { const [id, med] = k.split('|'); if (id === alimentoId) r.set(med, g) }
  return [...r].map(([medida, gramas]) => ({ medida, gramas }))
}

/** De onde veio o peso usado: escrito na medida, direto em g/ml, padrão do app, do usuário ou desconhecido. */
export type OrigemPeso = 'direto' | 'plano' | 'padrão' | 'usuário' | 'desconhecido'

/** Gramas por uma medida de um alimento: ajuste do usuário, senão padrão do app, senão null. */
export function gramasPorMedida(alimentoId: string | null, medida: string, ajustes: AjustesDieta): { gramas: number | null; origem: OrigemPeso } {
  if (ehMedidaDireta(medida)) return { gramas: 1, origem: 'direto' }
  if (!alimentoId) return { gramas: null, origem: 'desconhecido' }
  const doUsuario = ajustes.pesosMedida[chaveMedida(alimentoId, medida)]
  if (typeof doUsuario === 'number') return { gramas: doUsuario, origem: 'usuário' }
  const p = medidaPadrao(alimentoId, medida)
  return p ? { gramas: p.gramas, origem: 'padrão' } : { gramas: null, origem: 'desconhecido' }
}

/**
 * Gramas de uma opção do plano. Ordem: g ou ml direto; peso escrito na medida do plano ("Fatia grande (30g)",
 * de cada fatia, ou do total se o usuário disse que é o total); peso da medida do usuário ou padrão; senão null.
 */
export function gramasDaOpcao(op: Pick<OpcaoPlano, 'quantidade' | 'medida' | 'gramasNaMedida'>, alimentoId: string | null, ajustes: AjustesDieta, chaveTexto: string): { gramas: number | null; origem: OrigemPeso } {
  if (ehMedidaDireta(op.medida)) return { gramas: op.quantidade, origem: 'direto' }
  if (op.gramasNaMedida !== null) {
    const noTotal = ajustes.medidaNoTotal[`${chaveTexto}|${op.medida}`] === true
    return { gramas: noTotal ? op.gramasNaMedida : op.quantidade * op.gramasNaMedida, origem: noTotal ? 'usuário' : 'plano' }
  }
  const { gramas, origem } = gramasPorMedida(alimentoId, op.medida, ajustes)
  return { gramas: gramas === null ? null : op.quantidade * gramas, origem }
}
