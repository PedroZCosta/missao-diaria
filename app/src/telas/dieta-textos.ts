import {
  gramasPorMedida, medidaPadrao, nutrientesDe, opcaoEfetiva, responderDuvida,
  type Alimento, type ContextoDieta, type Duvida, type FonteAlimento, type OpcaoPlano, type PlanoAlimentar, type RefeicaoPlano, type RegistroRefeicao, type ValorResposta,
} from '../dominio/dieta'

// Textos e contas pequenas das telas da Dieta (parte A). Tudo puro, para testar sem banco.

/** Número em pt-BR: inteiro por padrão, ou com casas. */
export const num = (n: number, casas = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
/** Gramas com uma casa só quando pequeno (orégano: 0,5 g). */
export const gramasTxt = (g: number) => num(g, g < 10 && !Number.isInteger(g) ? 1 : 0)

/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
export const dataBr = (dia: string | null) => (dia ? `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}` : 'sem data')

/** "Desjejum / Pós-treino" → "Desjejum". */
export const nomeCurto = (nome: string) => nome.split('/')[0].trim()

const PLURAIS: Record<string, string> = {
  fatia: 'fatias', unidade: 'unidades', folha: 'folhas', 'colher de chá': 'colheres de chá', 'colher de sopa': 'colheres de sopa',
  'fatia grande': 'fatias grandes', 'xícara': 'xícaras', lata: 'latas', concha: 'conchas', pote: 'potes', copo: 'copos',
}
/** Nome da medida no singular ou no plural. */
export const medidaNome = (medida: string, quantidade: number) => (quantidade > 1 ? PLURAIS[medida] ?? `${medida}s` : medida)

/** "90 g" para gramas diretas; "2 fatias, 50 g" para medida caseira. */
export function quantidadeCurta(op: Pick<OpcaoPlano, 'quantidade' | 'medida'>, gramas: number | null): string {
  if (op.medida === 'g' || op.medida === 'ml') return `${num(op.quantidade)} ${op.medida}`
  return `${num(op.quantidade, Number.isInteger(op.quantidade) ? 0 : 1)} ${medidaNome(op.medida, op.quantidade)}${gramas !== null ? `, ${gramasTxt(gramas)} g` : ''}`
}

/** Trocas de uma refeição: "sem troca", "1 troca", "2 trocas". */
export function textoTrocas(r: RefeicaoPlano): string {
  const n = r.variantes.length - 1
  return n <= 0 ? 'sem troca' : n === 1 ? '1 troca' : `${n} trocas`
}

/** Itens lidos no plano (todas as variantes). */
export const contarItens = (p: PlanoAlimentar) => p.refeicoes.reduce((s, r) => s + r.variantes.reduce((a, v) => a + v.itens.length, 0), 0)

const minutos = (h: string) => +h.slice(0, 2) * 60 + +h.slice(3, 5)

export interface Pendente {
  refeicao: RefeicaoPlano
  /** O horário já passou: "ainda não marcado"; senão é "a próxima". */
  atrasada: boolean
  /** Outras refeições cujo horário passou e que estão sem registro. */
  outrasAtrasadas: RefeicaoPlano[]
}

/**
 * Refeição que o cartão do Hoje oferece para marcar: a mais recente cujo horário passou e está sem registro;
 * sem nenhuma, a próxima sem registro. `agoraMin` em minutos do dia (pode passar de 24 h depois da meia-noite).
 */
export function refeicaoPendente(plano: PlanoAlimentar, registrosDoDia: readonly RegistroRefeicao[], agoraMin: number): Pendente | null {
  const feitas = new Set(registrosDoDia.filter((r) => r.estado !== null).map((r) => r.refeicaoId))
  const abertas = plano.refeicoes.filter((r) => !feitas.has(r.id))
  if (!abertas.length) return null
  const passadas = abertas.filter((r) => minutos(r.hora) <= agoraMin)
  const refeicao = passadas.length ? passadas[passadas.length - 1] : abertas[0]
  return { refeicao, atrasada: passadas.length > 0, outrasAtrasadas: passadas.filter((r) => r !== refeicao) }
}

/** "Desjejum", "Desjejum e Almoço", "Desjejum, Almoço e Lanche". */
export function juntarNomes(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes.join('')
  return `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`
}

/** Opção do plano em que a dúvida aparece primeiro (para mostrar o efeito de uma resposta). */
export function primeiraOpcao(plano: PlanoAlimentar, d: Duvida): OpcaoPlano | null {
  const o = d.ocorrencias[0]
  if (!o) return null
  return plano.refeicoes.find((r) => r.id === o.refeicaoId)?.variantes[o.variante]?.itens[o.item]?.opcoes[o.opcao] ?? null
}

/** Gramas e kcal da primeira ocorrência se a resposta fosse `valor` (sem gravar nada). */
export function efeitoDaResposta(plano: PlanoAlimentar, d: Duvida, valor: ValorResposta, ctx: ContextoDieta): { gramas: number | null; kcal: number | null; op: OpcaoPlano } | null {
  const op = primeiraOpcao(plano, d)
  if (!op) return null
  let ajustes = ctx.ajustes
  try { ajustes = responderDuvida(ctx.ajustes, d, valor) } catch { /* valor fora do tipo: mostra o atual */ }
  const ef = opcaoEfetiva(op, { tabela: ctx.tabela, ajustes })
  return { gramas: ef.gramas, kcal: nutrientesDe(ef.alimento, ef.gramas).kcal, op }
}

/** Linha de efeito de uma opção: "2 fatias grandes = 60 g, 9 kcal" ou "50 g, 10 kcal". */
export function textoEfeito(e: ReturnType<typeof efeitoDaResposta>): string {
  if (!e) return ''
  const kcal = e.kcal === null ? 'sem kcal' : `${num(e.kcal)} kcal`
  if (e.gramas === null) return 'sem peso, fica fora da conta'
  if (e.op.medida === 'g' || e.op.medida === 'ml') return `${gramasTxt(e.gramas)} ${e.op.medida}, ${kcal}`
  return `${num(e.op.quantidade)} ${medidaNome(e.op.medida, e.op.quantidade)} = ${gramasTxt(e.gramas)} g, ${kcal}`
}

/** Peso valendo para uma dúvida de peso, em gramas por medida (resposta, senão o padrão), ou null. */
export const pesoAtual = (d: Duvida, ctx: ContextoDieta) => (d.alimentoId && d.medida ? gramasPorMedida(d.alimentoId, d.medida, ctx.ajustes).gramas : null)

/** Como chamar a medida da dúvida de peso: "fatia", "pão", "ovo, sem a casca". */
export const rotuloMedida = (d: Duvida) => (d.alimentoId && d.medida ? medidaPadrao(d.alimentoId, d.medida)?.rotulo ?? d.medida : d.medida ?? '')

/** Resposta curta para o cartão já respondido: "Cozida", "30 g no total", "como eu supus". */
export function textoResposta(d: Duvida, ctx: ContextoDieta): string {
  if (d.tipo === 'peso') {
    const g = pesoAtual(d, ctx)
    return g === null ? 'sem peso' : `${gramasTxt(g)} g por ${rotuloMedida(d)}`
  }
  const v = d.respostaAtual
  const op = d.opcoes.find((o) => o.valor === v)
  if (op && op.valor !== 'aceitar') return op.rotulo
  if (v === 'aceitar' || v === null) return 'como eu supus'
  return (typeof v === 'string' && ctx.tabela.get(v)?.nome) || 'outro alimento'
}

/** Título do cartão da dúvida: o tomate mostra a medida escrita no plano. */
export function tituloDuvida(d: Duvida, plano: PlanoAlimentar): string {
  if (d.tipo !== 'medida-total') return d.nome
  const op = primeiraOpcao(plano, d)
  return op?.gramasNaMedida != null ? `${d.nome}, "${op.medida} (${num(op.gramasNaMedida)}g)"` : d.nome
}

/** De onde vêm os valores, em palavras comuns (só no detalhe do alimento). */
export const FONTE_EM_PALAVRAS: Record<FonteAlimento, string> = {
  TACO: 'tabela brasileira de alimentos (TACO, Unicamp)',
  USDA: 'tabela americana de alimentos (USDA)',
  'rótulo típico': 'rótulo típico de marcas comuns',
  estimado: 'estimativa, porque não encontrei nas tabelas',
  'rótulo': 'rótulo do produto, cadastrado por você',
  'estimado por IA': 'estimativa da IA, conferida e salva por você',
}

/** Fonte em palavras para um alimento: "rótulo" só é "cadastrado por você" nos próprios; nos pratos prontos é o rótulo do fabricante. */
export const fonteEmPalavras = (a: Pick<Alimento, 'id' | 'fonte'>): string =>
  a.fonte === 'rótulo' && !a.id.startsWith('proprio-') ? 'rótulo do fabricante' : FONTE_EM_PALAVRAS[a.fonte] ?? 'cadastro seu'

/**
 * Falha ao ler o PDF: 'rede' quando o leitor de PDF não baixou (primeira vez sem internet) e 'arquivo' quando o
 * próprio arquivo não é um PDF legível. O pdf.js lança erros com nome próprio (InvalidPDFException...).
 */
export function tipoDeFalhaLeitura(e: unknown, online: boolean): 'rede' | 'arquivo' {
  const nome = e instanceof Error ? e.name : ''
  const msg = e instanceof Error ? e.message : String(e)
  if (/PDF|Password|Exception/i.test(nome)) return 'arquivo'
  if (!online || /fetch|import|module|network|carregar|load/i.test(msg)) return 'rede'
  return 'arquivo'
}

/** O arquivo escolhido parece PDF? (tipo ou extensão; o conteúdo é conferido na leitura). */
export const parecePdf = (f: { name: string; type: string }) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

/** Texto fixo da tela Sobre e do rodapé da tabela. */
export const AVISO_ESTIMATIVA = 'Estimativa para acompanhamento pessoal. Não é orientação nutricional; ajustes na dieta são com o seu nutricionista.'
