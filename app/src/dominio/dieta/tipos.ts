// Tipos da área Dieta. Tudo aqui é dado puro (serializável em JSON), sem Date nem Map, para caber no banco e no arquivo exportado.

/** Nutrientes guardados por alimento, sempre por 100 g (ou 100 ml). A ordem é a da tela de detalhe. */
export const CHAVES_NUTRIENTES = [
  'kcal', 'proteina', 'carboidrato', 'gordura', 'fibra',
  'sodio', 'calcio', 'ferro', 'potassio', 'magnesio', 'zinco', 'vitaminaC', 'vitaminaA', 'vitaminaB12',
  'colesterol', 'fosforo', 'manganes', 'cobre', 'tiamina', 'riboflavina', 'piridoxina', 'niacina',
] as const
export type ChaveNutriente = (typeof CHAVES_NUTRIENTES)[number]

/** Valor por chave; `null` quer dizer "sem dado" (a tabela não mediu), nunca zero. */
export type Nutrientes = Record<ChaveNutriente, number | null>

/**
 * De onde vêm os valores: TACO (tabela brasileira), USDA (FoodData Central), média de rótulos de marcas comuns,
 * estimativa (quando nenhuma tabela tem o alimento), rótulo de um produto cadastrado pelo próprio usuário ou
 * estimativa da IA que o usuário conferiu e salvou ('estimado por IA', também alimento próprio).
 */
export type FonteAlimento = 'TACO' | 'USDA' | 'rótulo típico' | 'estimado' | 'rótulo' | 'estimado por IA'
export const FONTES_ALIMENTO: readonly FonteAlimento[] = ['TACO', 'USDA', 'rótulo típico', 'estimado', 'rótulo', 'estimado por IA']

export interface Alimento {
  /** Estável entre versões: `taco-<n>` (número da TACO), `comp-<nome>` (complemento) ou `proprio-<uuid>`. */
  id: string
  nome: string
  fonte: FonteAlimento
  /** Referência legível da fonte, ex.: "TACO 3: Arroz, tipo 1, cozido". */
  referencia: string
  /** Grupo da TACO ("Frutas e derivados" etc.), quando houver. */
  categoria: string | null
  /** Unidade de referência dos valores: por 100 g ou por 100 ml. */
  unidade: 'g' | 'ml'
  por100: Nutrientes
  /** Observação curta sobre o valor (aproximação, varia por marca...). */
  nota?: string
}

/** Tabela pronta para as contas: alimento por id. Montada por `montarTabela`. */
export type TabelaAlimentos = ReadonlyMap<string, Alimento>

// ---------- plano alimentar ----------

/** Uma opção de um item do plano. Itens com "OU" têm várias. */
export interface OpcaoPlano {
  /** Trecho do PDF desta opção, ex.: "Banana (Grama: 85 [1 unidade média])". */
  texto: string
  /** Nome do alimento como o plano escreve, ex.: "Banana". */
  nome: string
  quantidade: number
  /** 'g', 'ml' ou medida caseira em minúsculas: 'fatia', 'unidade', 'folha', 'colher de chá', 'fatia grande'... */
  medida: string
  /** Peso de cada medida escrito no próprio plano, ex.: "Fatia grande (30g)" dá 30. */
  gramasNaMedida: number | null
  /** Texto entre colchetes: "1 unidade média", "Sugestão: Molico triplo zero...". */
  descricao: string | null
  /** A quantidade não estava nesta opção; veio da opção vizinha ("Chia OU farinha de chia (Grama: 10)"). */
  quantidadeCompartilhada: boolean
  /** Alimento da tabela ligado automaticamente (null: não encontrado). Ajustes do usuário têm prioridade. */
  alimentoId: string | null
  /** Confiança da ligação automática, de 0 a 1 (1: dicionário de apelidos). */
  confianca: number
  /** Nota sobre a ligação, ex.: "A TACO não tem farinha de aveia; usei a aveia em flocos." */
  notaLigacao: string | null
}

export interface ItemPlano {
  opcoes: OpcaoPlano[]
  /** 'frutas' quando todas as opções são frutas equivalentes (escolha uma). */
  grupo: 'frutas' | null
  /** Item da lista de carboidratos a que vale a regra do assado. */
  carboidrato: boolean
}

export interface VariantePlano {
  /** "Plano" para a refeição principal; "Substituição 1", "Substituição 2"... */
  nome: string
  itens: ItemPlano[]
  /** Esta parte da refeição traz a observação do assado (reduzir 30% do peso dos carboidratos). */
  regraAssado: boolean
}

export interface RefeicaoPlano {
  /** Curto e estável dentro do plano: 'desjejum', 'almoco', 'lanche', 'jantar'. */
  id: string
  /** 'HH:MM' */
  hora: string
  nome: string
  observacoes: string[]
  /** A primeira é sempre a refeição principal ("Plano"); as seguintes são as substituições. */
  variantes: VariantePlano[]
}

/** Plano interpretado do PDF. Não guarda nome do paciente nem dados do nutricionista. */
export interface PlanoAlimentar {
  titulo: string
  /** 'AAAA-MM-DD' (data escrita no plano) ou null. */
  data: string | null
  frequencia: string | null
  refeicoes: RefeicaoPlano[]
}

// ---------- ajustes do usuário ----------

/** Respostas da conferência e correções do usuário. Valem para todos os planos (o texto do plano é a chave). */
export interface AjustesDieta {
  /** Gramas por medida caseira, chave `alimentoId|medida`, ex.: 'taco-52|fatia' → 25. */
  pesosMedida: Record<string, number>
  /** Alimento escolhido para um nome do plano, chave = nome normalizado (`normalizarTexto`). */
  alimentoPorTexto: Record<string, string>
  /** Para medidas com peso no plano ("Fatia grande (30g)"): true se os gramas são do total, false se de cada uma. Chave `nome normalizado|medida`. */
  medidaNoTotal: Record<string, boolean>
  /** Dúvidas aceitas como estão (ids de `Duvida`). */
  confirmadas: string[]
  /** Peso meta em kg, para a projeção. */
  metaKg: number | null
  /** Gasto diário pela fórmula do nutricionista ou do usuário, para comparar com a balança. */
  gastoFormulaKcal: number | null
  /** Peso: contar a pesagem suspeita no ritmo. Opcional (ajustes antigos não têm); ausente vale false. */
  contarSuspeitos?: boolean
}

// ---------- escolhas e registros ----------

/** O que vale numa refeição num dia: qual parte (principal ou substituição), qual opção de cada "OU" e o que foi assado. */
export interface EscolhasRefeicao {
  /** Índice em `RefeicaoPlano.variantes` (0 = principal). */
  variante: number
  /** Índice do item na variante → índice da opção escolhida. Ausente = primeira opção. */
  opcoes: Record<number, number>
  /** Índice do item → preparado assado (só tem efeito em itens `carboidrato`). */
  assado: Record<number, boolean>
}

export type EstadoRefeicao = 'segui' | 'troquei' | 'sai'
export const ESTADOS_REFEICAO: readonly EstadoRefeicao[] = ['segui', 'troquei', 'sai']
export type MotivoDesvio = 'fome' | 'rua' | 'social' | 'esqueci' | 'outro'
export const MOTIVOS_DESVIO: readonly MotivoDesvio[] = ['fome', 'rua', 'social', 'esqueci', 'outro']

/** Algo comido fora do plano: um alimento da tabela com quantidade, ou texto livre com kcal estimadas. */
export type ItemExtra =
  | { tipo: 'alimento'; alimentoId: string; quantidade: number; medida: string }
  | { tipo: 'livre'; descricao: string; kcal: number }

export interface RegistroRefeicao {
  /** `dia:refeicaoId` (um registro por refeição por dia). */
  id: string
  dia: string
  refeicaoId: string
  /** Plano em uso quando o registro foi feito. */
  planoId: string
  /** null: só as escolhas do dia foram salvas, a refeição ainda não foi registrada. */
  estado: EstadoRefeicao | null
  escolhas: EscolhasRefeicao
  /** Índices dos itens da variante que NÃO foram comidos (troquei ou saí). Para "comi outra coisa no lugar", marque todos. */
  desmarcados: number[]
  extras: ItemExtra[]
  motivo: MotivoDesvio | null
  /** ISO 8601 */
  atualizadoEm: string
}
