import type { ChaveNutriente } from './tipos'

// Referência diária de vitaminas e minerais, para homem adulto de 31 a 50 anos.
// Fonte: Dietary Reference Intakes (DRI), National Academies of Sciences, Engineering, and Medicine (RDA ou AI de cada nutriente).
// Sódio e potássio pela revisão de 2019 (Dietary Reference Intakes for Sodium and Potassium): no sódio vale também o
// limite de redução de risco crônico (CDRR) de 2.300 mg.

export interface ReferenciaDiaria {
  /** Meta diária (RDA ou AI), na unidade de `UNIDADES`. */
  ref: number
  /** Limite superior a não passar, quando houver (sódio). */
  limite?: number
}

export const FONTE_REFERENCIAS = 'Dietary Reference Intakes (National Academies), homem de 31 a 50 anos; sódio e potássio pela revisão de 2019.'

export const REFERENCIAS_DIARIAS: Partial<Record<ChaveNutriente, ReferenciaDiaria>> = {
  fibra: { ref: 38 },
  sodio: { ref: 1500, limite: 2300 },
  calcio: { ref: 1000 },
  ferro: { ref: 8 },
  potassio: { ref: 3400 },
  magnesio: { ref: 420 },
  zinco: { ref: 11 },
  vitaminaC: { ref: 90 },
  vitaminaA: { ref: 900 },
  vitaminaB12: { ref: 2.4 },
  fosforo: { ref: 700 },
  cobre: { ref: 0.9 },
  manganes: { ref: 2.3 },
  tiamina: { ref: 1.2 },
  riboflavina: { ref: 1.3 },
  niacina: { ref: 16 },
  piridoxina: { ref: 1.3 },
}

/** Os cinco que a tela mostra à vista; os demais ficam em "ver todos" (como no protótipo). */
export const MICROS_A_VISTA: readonly ChaveNutriente[] = ['fibra', 'sodio', 'calcio', 'potassio', 'ferro']
export const MICROS_DEMAIS: readonly ChaveNutriente[] = ['magnesio', 'zinco', 'vitaminaC', 'vitaminaA', 'vitaminaB12', 'fosforo', 'cobre', 'manganes', 'tiamina', 'riboflavina', 'niacina', 'piridoxina']

export const NOMES_NUTRIENTES: Record<ChaveNutriente, string> = {
  kcal: 'Energia', proteina: 'Proteína', carboidrato: 'Carboidrato', gordura: 'Gordura', fibra: 'Fibra',
  sodio: 'Sódio', calcio: 'Cálcio', ferro: 'Ferro', potassio: 'Potássio', magnesio: 'Magnésio', zinco: 'Zinco',
  vitaminaC: 'Vitamina C', vitaminaA: 'Vitamina A', vitaminaB12: 'Vitamina B12', colesterol: 'Colesterol',
  fosforo: 'Fósforo', manganes: 'Manganês', cobre: 'Cobre', tiamina: 'Tiamina (B1)', riboflavina: 'Riboflavina (B2)',
  piridoxina: 'Piridoxina (B6)', niacina: 'Niacina (B3)',
}

export const UNIDADES: Record<ChaveNutriente, string> = {
  kcal: 'kcal', proteina: 'g', carboidrato: 'g', gordura: 'g', fibra: 'g',
  sodio: 'mg', calcio: 'mg', ferro: 'mg', potassio: 'mg', magnesio: 'mg', zinco: 'mg', vitaminaC: 'mg',
  vitaminaA: 'µg', vitaminaB12: 'µg', colesterol: 'mg', fosforo: 'mg', manganes: 'mg', cobre: 'mg',
  tiamina: 'mg', riboflavina: 'mg', piridoxina: 'mg', niacina: 'mg',
}
