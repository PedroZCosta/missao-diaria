import type { ChaveNutriente, FonteAlimento, Nutrientes } from './tipos'

// Alimentos que a TACO não tem (ou não tem do jeito que o plano usa), com valores por 100 g ou 100 ml.
// Partem dos valores levantados no protótipo aprovado. Fonte de cada um:
// - "USDA": FoodData Central, domínio público, com o número do registro;
// - "rótulo típico": média de rótulos de marcas comuns no Brasil (varia por marca);
// - "estimado": nenhuma tabela tem; valor montado a partir de rótulos ou de alimentos parecidos.
// Campos não informados ficam null ("sem dado").

export interface Complemento {
  id: string
  nome: string
  fonte: FonteAlimento
  referencia: string
  categoria: string | null
  unidade: 'g' | 'ml'
  /** Valores conhecidos; o resto fica null. */
  valores: Partial<Nutrientes>
  /** Quando parte de um alimento da TACO: os valores dele entram primeiro e `valores` sobrescreve. */
  base?: string
  nota?: string
}

// ordem curta usada abaixo: kcal, proteína, carboidrato, gordura, fibra, sódio, cálcio, ferro, potássio, magnésio, zinco, vit. C, vit. A, B12
const ORDEM: ChaveNutriente[] = ['kcal', 'proteina', 'carboidrato', 'gordura', 'fibra', 'sodio', 'calcio', 'ferro', 'potassio', 'magnesio', 'zinco', 'vitaminaC', 'vitaminaA', 'vitaminaB12']
const v = (...n: (number | null)[]): Partial<Nutrientes> => Object.fromEntries(ORDEM.map((k, i) => [k, n[i] ?? null]))

const CEREAIS = 'Cereais e derivados'
const LEITE = 'Leite e derivados'
const FRUTAS = 'Frutas e derivados'

export const COMPLEMENTOS: readonly Complemento[] = [
  {
    id: 'comp-leite-desnatado', nome: 'Leite de vaca desnatado', fonte: 'rótulo típico', categoria: LEITE, unidade: 'ml', base: 'taco-457',
    referencia: 'Energia e macros: rótulo típico de leite desnatado UHT (200 ml = 70 kcal). Minerais: TACO 457, que não traz a energia deste leite',
    valores: { kcal: 35, proteina: 3.1, carboidrato: 4.8, gordura: 0, fibra: 0 },
  },
  { id: 'comp-leite-semidesnatado', nome: 'Leite de vaca semidesnatado', fonte: 'rótulo típico', categoria: LEITE, unidade: 'ml', referencia: 'Rótulo típico de leite semidesnatado UHT (200 ml = 88 kcal)', valores: v(44, 3.1, 4.6, 1.4, 0, 50, 120, 0, 140, 10, 0.4, 0, null, null) },
  { id: 'comp-whey-concentrado', nome: 'Whey protein concentrado', fonte: 'rótulo típico', categoria: LEITE, unidade: 'g', referencia: 'Rótulo típico de whey concentrado com 80% de proteína (30 g = 120 kcal)', nota: 'Varia por marca.', valores: v(400, 76, 10, 6.5, 0, 200, 450, null, 550, 70) },
  { id: 'comp-whey-isolado', nome: 'Whey protein isolado', fonte: 'rótulo típico', categoria: LEITE, unidade: 'g', referencia: 'Rótulo típico de whey isolado (30 g = 111 kcal)', nota: 'Varia por marca.', valores: v(370, 88, 3, 1, 0, 200, 450, null, 500, 60) },
  { id: 'comp-proteina-carne', nome: 'Proteína isolada da carne', fonte: 'rótulo típico', categoria: 'Carnes e derivados', unidade: 'g', referencia: 'Rótulo típico de proteína isolada de carne bovina (30 g = 114 kcal)', nota: 'Varia por marca.', valores: v(380, 90, 2, 1, 0, 400, 60, 2) },
  { id: 'comp-requeijao-light', nome: 'Requeijão light', fonte: 'rótulo típico', categoria: LEITE, unidade: 'g', referencia: 'Rótulo típico de requeijão cremoso light (30 g = 54 kcal); a TACO só tem o comum', valores: v(180, 10, 3.5, 14, 0, 520, 250) },
  { id: 'comp-iogurte-sabor-zero', nome: 'Iogurte desnatado com sabor, zero açúcar', fonte: 'rótulo típico', categoria: LEITE, unidade: 'g', referencia: 'Rótulo típico de iogurte desnatado zero açúcar com sabor', nota: 'Os valores variam entre marcas.', valores: v(40, 4.2, 5.4, 0, 0, 55, 150) },
  { id: 'comp-peito-peru', nome: 'Peito de peru fatiado', fonte: 'rótulo típico', categoria: 'Carnes e derivados', unidade: 'g', referencia: 'Rótulo típico de peito de peru defumado fatiado (a TACO só tem peru inteiro)', valores: v(100, 17, 3, 2, 0, 950, 10, 0.6) },
  { id: 'comp-tilapia-grelhada', nome: 'Filé de tilápia grelhado', fonte: 'USDA', categoria: 'Pescados e frutos do mar', unidade: 'g', referencia: 'USDA FoodData Central 175177: Fish, tilapia, cooked, dry heat', valores: v(128, 26.2, 0, 2.7, 0, 56, 14, 0.7, 380, 34, 0.4, 0, 0, 1.86) },
  { id: 'comp-macarrao-cozido', nome: 'Macarrão cozido', fonte: 'USDA', categoria: CEREAIS, unidade: 'g', referencia: 'USDA FoodData Central 168928: Pasta, cooked, enriched, without added salt (a TACO só tem macarrão cru)', valores: v(158, 5.8, 30.9, 0.9, 1.8, 1, 7, 1.3, 44, 18, 0.5, 0, 0, 0) },
  { id: 'comp-quinoa-cozida', nome: 'Quinoa cozida', fonte: 'USDA', categoria: CEREAIS, unidade: 'g', referencia: 'USDA FoodData Central 168917: Quinoa, cooked', valores: v(120, 4.4, 21.3, 1.9, 2.8, 7, 17, 1.5, 172, 64, 1.1, 0, 0, 0) },
  { id: 'comp-tapioca-goma', nome: 'Tapioca (goma hidratada)', fonte: 'rótulo típico', categoria: CEREAIS, unidade: 'g', referencia: 'Rótulo típico de goma de tapioca hidratada pronta (50 g = 120 kcal)', valores: v(240, 0, 60, 0, 0, 0, 0) },
  { id: 'comp-farelo-aveia', nome: 'Farelo de aveia', fonte: 'USDA', categoria: CEREAIS, unidade: 'g', referencia: 'USDA FoodData Central 169705: Oat bran, raw', valores: v(246, 17.3, 66.2, 7, 15.4, 4, 58, 5.4, 566, 235, 3.1, 0, 0, 0) },
  { id: 'comp-chia', nome: 'Chia (semente)', fonte: 'USDA', categoria: 'Nozes e sementes', unidade: 'g', referencia: 'USDA FoodData Central 170554: Seeds, chia seeds, dried', valores: v(486, 16.5, 42.1, 30.7, 34.4, 16, 631, 7.7, 407, 335, 4.6, 1.6, 0, 0) },
  { id: 'comp-farinha-chia', nome: 'Farinha de chia', fonte: 'estimado', categoria: 'Nozes e sementes', unidade: 'g', referencia: 'Estimado a partir de rótulos de farinha de chia parcialmente desengordurada', nota: 'Varia muito por marca.', valores: v(420, 20, 39, 22, 34, null, 600, 7, null, 330) },
  { id: 'comp-maionese-light', nome: 'Maionese light', fonte: 'rótulo típico', categoria: 'Gorduras e óleos', unidade: 'g', referencia: 'Rótulo típico de maionese light (12 g = 33 kcal)', valores: v(275, 0.5, 5, 28, 0, 1000) },
  { id: 'comp-oregano', nome: 'Orégano seco', fonte: 'USDA', categoria: 'Miscelâneas', unidade: 'g', referencia: 'USDA FoodData Central 171328: Spices, oregano, dried (a TACO não tem orégano)', valores: v(265, 9, 68.9, 4.3, 42.5, 25, 1597, 36.8, 1260, 270, 2.7, 2.3, 85, 0) },
  { id: 'comp-frutas-vermelhas', nome: 'Frutas vermelhas congeladas (mix)', fonte: 'estimado', categoria: FRUTAS, unidade: 'g', referencia: 'Estimado: média de morango, mirtilo e framboesa congelados sem açúcar da USDA FoodData Central', valores: v(45, 0.8, 10.5, 0.4, 3.5, 1, 18, 0.6, 130, 14, 0.2, 25, 3, 0) },
  { id: 'comp-pizza-mucarela', nome: 'Pizza de muçarela', fonte: 'estimado', categoria: 'Alimentos preparados', unidade: 'g', referencia: 'Estimado a partir de pizzarias comuns (fatia de cerca de 100 g)', nota: 'Varia muito.', valores: v(270, 11, 30, 11, 1.8, 600, 200, 1.5) },
]
