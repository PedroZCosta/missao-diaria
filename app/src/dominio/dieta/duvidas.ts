import { opcaoEfetiva, type ContextoDieta } from './contas'
import { apelidoDe, LIMIAR_CONFIANCA, ligarNome } from './ligar'
import { chaveMedida, ehMedidaDireta, medidaPadrao } from './medidas'
import { nomeDeExibicao, normalizarTexto } from './texto'
import type { AjustesDieta, PlanoAlimentar } from './tipos'

// Dúvidas da conferência: o que o app precisou supor ao ler o plano. Uma dúvida por alimento (ou por alimento e
// medida): a resposta vale para todas as vezes em que ele aparece. Cada uma traz o motivo em palavras comuns, a
// suposição que está valendo e as opções. As respostas viram ajustes (AjustesDieta), que as contas já aplicam.

export type TipoDuvida = 'peso' | 'medida-total' | 'alimento' | 'confirmar'
export type EstadoDuvida = 'confira' | 'nao-encontrei' | 'respondida'

/** Valor de uma opção: gramas (peso), 'cada' ou 'total' (medida-total), id de alimento (alimento) ou 'aceitar' (confirmar). */
export type ValorResposta = number | string
export interface OpcaoDuvida { rotulo: string; valor: ValorResposta }
export interface OcorrenciaDuvida { refeicaoId: string; variante: number; item: number; opcao: number }

export interface Duvida {
  /** Estável entre leituras do mesmo plano: 'peso:taco-52|fatia', 'alimento:couve flor', 'estimado:comp-farinha-chia'... */
  id: string
  tipo: TipoDuvida
  /** Nome para a tela, como o plano escreve: "Pão integral". */
  nome: string
  pergunta: string
  /** Por que o app perguntou. */
  motivo: string
  /** O que está valendo enquanto não houver resposta (ou a resposta dada). */
  suposicao: string
  opcoes: OpcaoDuvida[]
  /** Índice da opção suposta; null quando não há suposição (o item fica fora da conta). */
  padrao: number | null
  /** Resposta salva nos ajustes, ou null. Pode ser um valor fora das opções (peso digitado, outro alimento). */
  respostaAtual: ValorResposta | null
  estado: EstadoDuvida
  alimentoId: string | null
  medida: string | null
  /** Nomes normalizados do plano a que a resposta se aplica. */
  textos: string[]
  ocorrencias: OcorrenciaDuvida[]
  /** Em quantas refeições (ou substituições) aparece. */
  vezes: number
}

const fmt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',')
/** "do almoço e do jantar": refeições onde a dúvida aparece, pelo primeiro trecho do nome ("Desjejum / Pós-treino" vira "desjejum"). */
function deRefeicoes(plano: PlanoAlimentar, ocorrencias: readonly OcorrenciaDuvida[]): string {
  const nomes = [...new Set(ocorrencias.map((o) => plano.refeicoes.find((r) => r.id === o.refeicaoId)?.nome.split('/')[0].trim().toLowerCase()).filter((n): n is string => !!n))]
  if (!nomes.length || nomes.length > 2) return ''
  return nomes.map((n) => `${/a$/.test(n) ? 'da' : 'do'} ${n}`).join(' e ')
}
const ORDEM: TipoDuvida[] = ['peso', 'medida-total', 'alimento', 'confirmar']
/** Abaixo disso, o peso escrito na medida ("Folha (6g)") é claramente de cada uma e não vira pergunta. */
export const GRAMAS_MEDIDA_AMBIGUA = 20

type Rascunho = Omit<Duvida, 'respostaAtual' | 'estado' | 'vezes'> & { pendenteEstado: 'confira' | 'nao-encontrei'; porRefeicao?: boolean }

export function gerarDuvidas(plano: PlanoAlimentar, ctx: ContextoDieta): Duvida[] {
  const grupos = new Map<string, Rascunho>()
  const ordem: string[] = []
  const anotar = (id: string, criar: () => Rascunho, oc: OcorrenciaDuvida, texto: string) => {
    let d = grupos.get(id)
    if (!d) { d = criar(); grupos.set(id, d); ordem.push(id) }
    d.ocorrencias.push(oc)
    if (!d.textos.includes(texto)) d.textos.push(texto)
  }

  for (const r of plano.refeicoes) r.variantes.forEach((v, vi) => v.itens.forEach((it, ii) => it.opcoes.forEach((op, oi) => {
    const oc = { refeicaoId: r.id, variante: vi, item: ii, opcao: oi }
    const texto = normalizarTexto(op.nome)
    const ef = opcaoEfetiva(op, ctx)
    const a = ef.alimento
    const nome = nomeDeExibicao(op.nome)
    const base = { nome, ocorrencias: [], textos: [], alimentoId: ef.alimentoId, medida: null as string | null }

    // peso de medida caseira que o plano não informa
    if (a && !ehMedidaDireta(op.medida) && op.gramasNaMedida === null) {
      const p = medidaPadrao(a.id, op.medida)
      const rot = p?.rotulo ?? op.medida
      anotar(`peso:${chaveMedida(a.id, op.medida)}`, () => ({
        ...base, id: `peso:${chaveMedida(a.id, op.medida)}`, tipo: 'peso', medida: op.medida,
        pergunta: `Quanto pesa cada ${rot}?`,
        motivo: 'O plano diz quantas, mas não quanto pesa cada uma.',
        suposicao: p ? `${fmt(p.gramas)} g por ${rot}.` : 'Sem peso: o item fica fora da conta até você responder.',
        opcoes: (p?.sugestoes ?? []).map((g) => ({ rotulo: `${fmt(g)} g`, valor: g })),
        padrao: p && p.sugestoes.includes(p.gramas) ? p.sugestoes.indexOf(p.gramas) : null,
        pendenteEstado: 'confira',
      }), oc, texto)
    }

    // peso escrito na medida ("Fatia grande (30g): 2"): pode ser de cada uma ou do total
    if (op.gramasNaMedida !== null && op.quantidade > 1 && op.gramasNaMedida >= GRAMAS_MEDIDA_AMBIGUA) {
      const g = op.gramasNaMedida
      const id = `medida:${texto}|${op.medida}`
      anotar(id, () => ({
        ...base, id, tipo: 'medida-total', medida: op.medida,
        pergunta: `Os ${fmt(g)} g são o peso de cada ${op.medida} ou do total?`,
        motivo: `O plano escreve "${op.medida} (${fmt(g)}g)" e não deixa claro.`,
        suposicao: `Cada ${op.medida} com ${fmt(g)} g (${fmt(g * op.quantidade)} g no total).`,
        opcoes: [{ rotulo: `Cada ${op.medida} pesa ${fmt(g)} g`, valor: 'cada' }, { rotulo: `${fmt(g)} g no total`, valor: 'total' }],
        padrao: 0,
        pendenteEstado: 'confira',
      }), oc, texto)
    }

    // alimento: nome ambíguo, ligação fraca ou nada encontrado
    const ap = apelidoDe(op.nome)
    if (ap?.ambiguo) {
      const amb = ap.ambiguo
      const padraoA = ctx.tabela.get(ap.alimentoId)
      anotar(`alimento:${texto}`, () => ({
        ...base, id: `alimento:${texto}`, tipo: 'alimento', nome: amb.titulo ?? base.nome, porRefeicao: amb.porRefeicao,
        pergunta: amb.pergunta,
        motivo: 'O nome do plano serve para mais de um alimento da tabela.',
        suposicao: `${amb.rotuloPadrao}${padraoA ? ` (${nomeDeExibicao(padraoA.nome)})` : ''}.`,
        opcoes: [{ rotulo: amb.rotuloPadrao, valor: ap.alimentoId }, ...amb.alternativas.map((x) => ({ rotulo: x.rotulo, valor: x.alimentoId }))],
        padrao: 0,
        pendenteEstado: 'confira',
      }), oc, texto)
    } else if (!ap && (op.alimentoId === null || op.confianca < LIMIAR_CONFIANCA)) {
      const lig = ligarNome(op.nome, ctx.tabela)
      const cand = [...(lig.alimentoId ? [{ alimentoId: lig.alimentoId, nome: ctx.tabela.get(lig.alimentoId)?.nome ?? '' }] : []), ...lig.candidatos].slice(0, 5)
      const achou = op.alimentoId !== null
      anotar(`alimento:${texto}`, () => ({
        ...base, id: `alimento:${texto}`, tipo: 'alimento',
        pergunta: achou ? `Qual destes é "${op.nome}"?` : `Não encontrei "${op.nome}" na tabela. Qual é o mais parecido?`,
        motivo: achou ? 'Não achei este nome exato na tabela; o mais parecido pode não ser o mesmo alimento.' : 'Nenhum alimento da tabela tem nome parecido. Até você escolher, o item fica fora da conta.',
        suposicao: achou && cand[0] ? `${nomeDeExibicao(cand[0].nome)}.` : 'Nenhum alimento: o item fica fora da conta.',
        opcoes: cand.map((c) => ({ rotulo: nomeDeExibicao(c.nome), valor: c.alimentoId })),
        padrao: achou && cand.length ? 0 : null,
        pendenteEstado: achou ? 'confira' : 'nao-encontrei',
      }), oc, texto)
    }

    if (!a) return
    // alimento que nenhuma tabela tem: valores estimados
    if (a.fonte === 'estimado') {
      anotar(`estimado:${a.id}`, () => ({
        ...base, id: `estimado:${a.id}`, tipo: 'confirmar',
        pergunta: `Não encontrei ${op.nome.toLowerCase()} nas tabelas.`,
        motivo: 'Nenhuma tabela nutricional traz este alimento; os valores são uma estimativa.',
        suposicao: `${a.por100.kcal !== null ? `${fmt(a.por100.kcal)} kcal a cada 100 g` : 'Valores estimados'}${op.quantidadeCompartilhada ? `, com os mesmos ${fmt(op.quantidade)} ${op.medida} da opção ao lado` : ''}. ${a.referencia}.`,
        opcoes: [{ rotulo: 'Usar assim', valor: 'aceitar' }],
        padrao: 0,
        pendenteEstado: 'nao-encontrei',
      }), oc, texto)
    } else if (a.por100.kcal === null) {
      anotar(`sem-dado:${a.id}`, () => ({
        ...base, id: `sem-dado:${a.id}`, tipo: 'confirmar',
        pergunta: `A tabela não tem a energia de ${op.nome.toLowerCase()}.`,
        motivo: `${a.referencia} não traz as calorias; o item fica sem kcal até você trocar o alimento.`,
        suposicao: 'Sem kcal para este item.',
        opcoes: [{ rotulo: 'Usar assim', valor: 'aceitar' }],
        padrao: 0,
        pendenteEstado: 'nao-encontrei',
      }), oc, texto)
    }
    // marcas citadas só como sugestão
    if (op.descricao && /^sugest/i.test(op.descricao)) {
      anotar(`marca:${a.id}`, () => ({
        ...base, id: `marca:${a.id}`, tipo: 'confirmar',
        pergunta: 'O plano cita marcas só como sugestão.',
        motivo: `Marcas sugeridas: ${op.descricao!.replace(/^sugest[ãa]o\s*:\s*/i, '')}.`,
        suposicao: `${nomeDeExibicao(a.nome)}, com valores de rótulo típico; muda pouco entre marcas.`,
        opcoes: [{ rotulo: 'Usar assim', valor: 'aceitar' }],
        padrao: 0,
        pendenteEstado: 'confira',
      }), oc, texto)
    }
  })))

  return ordem
    .map((id) => grupos.get(id)!)
    .sort((x, y) => ORDEM.indexOf(x.tipo) - ORDEM.indexOf(y.tipo))
    .map(({ pendenteEstado, porRefeicao, ...d }) => {
      const respostaAtual = respostaSalva(d, ctx.ajustes)
      const onde = porRefeicao ? deRefeicoes(plano, d.ocorrencias) : ''
      return { ...d, nome: onde ? `${d.nome} ${onde}` : d.nome, respostaAtual, estado: respostaAtual !== null ? 'respondida' : pendenteEstado, vezes: new Set(d.ocorrencias.map((o) => `${o.refeicaoId}.${o.variante}`)).size }
    })
}

function respostaSalva(d: Pick<Duvida, 'id' | 'tipo' | 'alimentoId' | 'medida' | 'textos'>, aj: AjustesDieta): ValorResposta | null {
  switch (d.tipo) {
    case 'peso': {
      const g = aj.pesosMedida[chaveMedida(d.alimentoId!, d.medida!)]
      return typeof g === 'number' ? g : null
    }
    case 'medida-total': {
      const v = aj.medidaNoTotal[`${d.textos[0]}|${d.medida}`]
      return v === undefined ? null : v ? 'total' : 'cada'
    }
    case 'alimento':
      return d.textos.every((t) => aj.alimentoPorTexto[t]) ? aj.alimentoPorTexto[d.textos[0]] : null
    case 'confirmar':
      return aj.confirmadas.includes(d.id) ? 'aceitar' : null
  }
}

/**
 * Grava a resposta de uma dúvida nos ajustes (devolve ajustes novos; não muda o recebido). Vale para todas as
 * ocorrências. Peso: número de gramas. Medida: 'cada' ou 'total'. Alimento: id. Confirmar: 'aceitar' ou o id de outro
 * alimento para usar no lugar.
 */
export function responderDuvida(ajustes: AjustesDieta, d: Duvida, valor: ValorResposta): AjustesDieta {
  const aj: AjustesDieta = { ...ajustes, pesosMedida: { ...ajustes.pesosMedida }, alimentoPorTexto: { ...ajustes.alimentoPorTexto }, medidaNoTotal: { ...ajustes.medidaNoTotal }, confirmadas: [...ajustes.confirmadas] }
  const trocarAlimento = (id: string) => { for (const t of d.textos) aj.alimentoPorTexto[t] = id }
  if (d.tipo === 'peso') {
    if (typeof valor !== 'number' || !(valor > 0)) throw new Error('peso inválido')
    aj.pesosMedida[chaveMedida(d.alimentoId!, d.medida!)] = valor
  } else if (d.tipo === 'medida-total') {
    if (valor !== 'cada' && valor !== 'total') throw new Error('resposta inválida')
    for (const t of d.textos) aj.medidaNoTotal[`${t}|${d.medida}`] = valor === 'total'
  } else if (d.tipo === 'alimento') {
    if (typeof valor !== 'string') throw new Error('alimento inválido')
    trocarAlimento(valor)
  } else {
    if (typeof valor !== 'string') throw new Error('resposta inválida')
    if (valor !== 'aceitar') trocarAlimento(valor)
    if (!aj.confirmadas.includes(d.id)) aj.confirmadas.push(d.id)
  }
  return aj
}

/** "Usar o plano assim": responde todas as pendentes com a suposição padrão. As sem suposição continuam pendentes. */
export function aceitarSuposicoes(ajustes: AjustesDieta, duvidas: readonly Duvida[]): AjustesDieta {
  return duvidas.reduce((aj, d) => (d.estado !== 'respondida' && d.padrao !== null && d.opcoes[d.padrao] ? responderDuvida(aj, d, d.opcoes[d.padrao].valor) : aj), ajustes)
}

export const duvidasPendentes = (duvidas: readonly Duvida[]) => duvidas.filter((d) => d.estado !== 'respondida')

/** Selo de um item do plano na conferência: 'nao-encontrei' vence 'confira', que vence 'certo'. */
export function estadoDoItem(duvidas: readonly Duvida[], refeicaoId: string, variante: number, item: number): 'certo' | 'confira' | 'nao-encontrei' {
  let e: 'certo' | 'confira' | 'nao-encontrei' = 'certo'
  for (const d of duvidas) {
    if (d.estado === 'respondida' || !d.ocorrencias.some((o) => o.refeicaoId === refeicaoId && o.variante === variante && o.item === item)) continue
    if (d.estado === 'nao-encontrei') return 'nao-encontrei'
    e = 'confira'
  }
  return e
}
