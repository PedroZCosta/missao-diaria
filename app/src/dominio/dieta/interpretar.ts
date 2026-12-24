import { palavras, semAcento } from './texto'
import type { ItemPlano, OpcaoPlano, PlanoAlimentar, RefeicaoPlano, VariantePlano } from './tipos'

// Interpreta o texto de um plano alimentar exportado do Dietbox (PDF com texto selecionável).
// Entrada: linhas separadas por \n e páginas por \f (ver `juntarPaginas`).
// Reconhece: refeições com horário ("06:40 - Desjejum / Pós-treino"), itens com marcador ("• Nome (Unidade: 10)"),
// alternativas ligadas por "OU", blocos "Substituição N" e observações "Obs:". O cabeçalho do nutricionista, o nome
// do paciente, contatos, a URL, a paginação e o aviso de confidencialidade são descartados: do cabeçalho só ficam a
// data, o título do plano e a frequência ("Todos os dias").

export interface ResultadoInterpretacao {
  plano: PlanoAlimentar
  /** Trechos que não deu para entender, em palavras comuns. Vazio quando tudo foi lido. */
  avisos: string[]
}

const RE_REFEICAO = /^(\d{1,2})[:h](\d{2})\s*[-–]\s*(.+)$/
const RE_SUBSTITUICAO = /^substitui[cç][aã]o\s*(\d+)\s*:?$/i
const RE_OBS = /^obs\.?\s*:\s*(.*)$/i
const RE_ITEM = /^[•·▪●]\s*(.*)$/
const RE_DATA = /^data\s*:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i
const RE_TITULO = /^plano alimentar\b(.*)$/i
const RE_FREQUENCIA = /^(todos os dias|dias? de .+|fins? de semana|(segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)\b.*)$/i
const RE_CONFIDENCIAL = /^este documento [eé] de uso exclusivo/i
// cabeçalho e rodapé que o navegador põe ao imprimir: data e hora, URL com a paginação
const IGNORAR = [/^https?:\/\//i, /dietbox\.me/i, /^\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}/, /^p[aá]gina\s+\d+/i, /^\d+\s*\/\s*\d+$/]

const UNIDADES_DIRETAS: Record<string, 'g' | 'ml'> = { g: 'g', grama: 'g', gramas: 'g', ml: 'ml', mililitro: 'ml', mililitros: 'ml' }
const ACENTOS: Record<string, string> = { cha: 'chá', xicara: 'xícara', xicaras: 'xícara', pedaco: 'pedaço', pedacos: 'pedaço', porcao: 'porção', porcoes: 'porção', fatias: 'fatia', unidades: 'unidade', folhas: 'folha', colheres: 'colher', conchas: 'concha', copos: 'copo' }

/** "Colher De Cha" vira "colher de chá"; "Grama" vira "g"; "Mililitro" vira "ml". */
export function normalizarMedida(bruta: string): string {
  const base = semAcento(bruta.trim().toLowerCase()).replace(/\s+/g, ' ')
  if (UNIDADES_DIRETAS[base]) return UNIDADES_DIRETAS[base]
  return base.split(' ').map((p) => ACENTOS[p] ?? p).join(' ')
}

const num = (s: string) => Number(s.replace(',', '.'))

/** Divide pelos "OU" que estão fora de parênteses e colchetes ("[Sugestão: A OU B]" fica inteiro). */
export function dividirAlternativas(s: string): string[] {
  const partes: string[] = []
  let prof = 0
  let ini = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '(' || c === '[') prof++
    else if (c === ')' || c === ']') prof = Math.max(0, prof - 1)
    else if (prof === 0 && s.startsWith(' OU ', i)) {
      partes.push(s.slice(ini, i))
      ini = i + 4
      i += 3
    }
  }
  partes.push(s.slice(ini))
  return partes.map((p) => p.trim()).filter(Boolean)
}

type OpcaoLida = Omit<OpcaoPlano, 'quantidade' | 'medida'> & { quantidade: number | null; medida: string | null }

/** Lê uma alternativa: "Nome [descrição] (Unidade (30g): 2 [descrição])". A quantidade pode faltar (vem da vizinha). */
export function lerOpcao(texto: string): OpcaoLida {
  let nome = texto.trim()
  let quantidade: number | null = null
  let medida: string | null = null
  let gramasNaMedida: number | null = null
  let descricao: string | null = null
  if (nome.endsWith(')')) {
    // acha o parêntese que abre o último grupo, respeitando parênteses internos como "Fatia grande (30g)"
    let prof = 0
    let j = nome.length - 1
    for (; j >= 0; j--) {
      if (nome[j] === ')') prof++
      else if (nome[j] === '(' && --prof === 0) break
    }
    const m = j > 0 ? nome.slice(j + 1, -1).match(/^(.+?)\s*:\s*(\d+(?:[.,]\d+)?)\s*(?:\[([^\]]*)\])?\s*$/s) : null
    if (m) {
      let unidade = m[1]
      const pm = unidade.match(/^(.*?)\s*\((\d+(?:[.,]\d+)?)\s*g\)\s*$/i)
      if (pm) { unidade = pm[1]; gramasNaMedida = num(pm[2]) }
      quantidade = num(m[2])
      medida = normalizarMedida(unidade)
      descricao = m[3]?.trim() || null
      nome = nome.slice(0, j).trim()
    }
  }
  const colchete = nome.match(/\[([^\]]*)\]/)
  if (colchete) {
    descricao ??= colchete[1].trim()
    nome = nome.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim()
  }
  return { texto: texto.trim(), nome, quantidade, medida, gramasNaMedida, descricao, quantidadeCompartilhada: false, alimentoId: null, confianca: 0, notaLigacao: null }
}

/** Lê um item inteiro (todas as alternativas) e resolve a quantidade compartilhada. Devolve null se nenhuma tem quantidade. */
export function lerItem(texto: string): ItemPlano | null {
  const lidas = dividirAlternativas(texto.replace(/\s+/g, ' ')).map(lerOpcao)
  if (!lidas.some((o) => o.quantidade !== null)) return null
  const opcoes: OpcaoPlano[] = lidas.map((o, i) => {
    let r = o
    if (o.quantidade === null) {
      // "Chia OU farinha de chia (Grama: 10)": a quantidade escrita depois vale também para a opção sem quantidade
      const viz = lidas.slice(i + 1).find((x) => x.quantidade !== null) ?? lidas.slice(0, i).reverse().find((x) => x.quantidade !== null)!
      r = { ...o, quantidade: viz.quantidade, medida: viz.medida, gramasNaMedida: viz.gramasNaMedida, quantidadeCompartilhada: true }
    }
    // "Iogurte desnatado Natural OU com sabor [...]": a segunda opção herda a primeira palavra da anterior
    const anterior = lidas[i - 1]
    if (anterior && /^(com|sem)\b/i.test(r.nome)) r = { ...r, nome: `${anterior.nome.split(' ')[0]} ${r.nome}` }
    return r as OpcaoPlano
  })
  return { opcoes, grupo: null, carboidrato: false }
}

function idsDasRefeicoes(refeicoes: RefeicaoPlano[]) {
  const usados = new Map<string, number>()
  for (const r of refeicoes) {
    const base = palavras(r.nome)[0] ?? 'refeicao'
    const n = (usados.get(base) ?? 0) + 1
    usados.set(base, n)
    r.id = n === 1 ? base : `${base}-${n}`
  }
}

export function interpretarTextoDietbox(texto: string): ResultadoInterpretacao {
  const avisos: string[] = []
  let data: string | null = null
  let titulo: string | null = null
  let frequencia: string | null = null
  const refeicoes: RefeicaoPlano[] = []
  let refeicao: RefeicaoPlano | null = null
  let variante: VariantePlano | null = null
  let modo: 'nada' | 'item' | 'obs' = 'nada'
  let item: string | null = null
  // de que parte da refeição veio cada observação (a regra do assado vale para a parte em que aparece)
  const origemObs: { refeicao: RefeicaoPlano; variante: VariantePlano; indice: number }[] = []
  const novaObs = (r: RefeicaoPlano, v: VariantePlano, texto: string) => {
    r.observacoes.push(texto)
    origemObs.push({ refeicao: r, variante: v, indice: r.observacoes.length - 1 })
  }

  const fecharItem = () => {
    if (item !== null && variante) {
      const lido = lerItem(item)
      if (lido) variante.itens.push(lido)
      else avisos.push(`Não achei a quantidade em "${item}".`)
    }
    item = null
  }

  for (const pagina of texto.split('\f')) {
    let confidencial = false
    for (const bruta of pagina.split('\n')) {
      const linha = bruta.replace(/\s+/g, ' ').trim()
      if (!linha || confidencial || IGNORAR.some((re) => re.test(linha))) continue
      if (RE_CONFIDENCIAL.test(linha)) { fecharItem(); modo = 'nada'; confidencial = true; continue }

      const mRef = linha.match(RE_REFEICAO)
      if (mRef) {
        fecharItem()
        variante = { nome: 'Plano', itens: [], regraAssado: false }
        refeicao = { id: '', hora: `${mRef[1].padStart(2, '0')}:${mRef[2]}`, nome: mRef[3].trim(), observacoes: [], variantes: [variante] }
        refeicoes.push(refeicao)
        modo = 'nada'
        continue
      }
      if (!refeicao) {
        // cabeçalho: só data, título e frequência; o resto (nutricionista, paciente, contatos) é descartado
        const mData = linha.match(RE_DATA)
        const mTit = linha.match(RE_TITULO)
        if (mData) data = `${mData[3]}-${mData[2].padStart(2, '0')}-${mData[1].padStart(2, '0')}`
        else if (mTit) {
          const resto = mTit[1]
          const sep = resto.lastIndexOf(' - ')
          if (sep >= 0) titulo = `Plano alimentar, ${resto.slice(sep + 3).trim()}`
          else titulo ??= 'Plano alimentar'
        } else if (RE_FREQUENCIA.test(linha)) frequencia ??= linha
        continue
      }
      const mSub = linha.match(RE_SUBSTITUICAO)
      if (mSub) {
        fecharItem()
        variante = { nome: `Substituição ${mSub[1]}`, itens: [], regraAssado: false }
        refeicao.variantes.push(variante)
        modo = 'nada'
        continue
      }
      const mObs = linha.match(RE_OBS)
      if (mObs) {
        fecharItem()
        if (variante) novaObs(refeicao, variante, mObs[1])
        modo = 'obs'
        continue
      }
      const mItem = linha.match(RE_ITEM)
      if (mItem) {
        fecharItem()
        item = mItem[1]
        modo = 'item'
        continue
      }
      // continuação da linha anterior (o PDF quebra itens longos, como a lista de frutas)
      if (modo === 'item' && item !== null) item += ` ${linha}`
      else if (modo === 'obs') {
        const obs = refeicao.observacoes
        const ultima = obs[obs.length - 1] ?? ''
        // frase terminada e linha começando com maiúscula: é outra observação
        if (/[.!?]$/.test(ultima) && /^[A-ZÀ-Ú]/.test(linha) && variante) novaObs(refeicao, variante, linha)
        else obs[obs.length - 1] = `${ultima} ${linha}`.trim()
      } else avisos.push(`Linha não reconhecida em ${refeicao.nome}: "${linha}".`)
    }
  }
  fecharItem()

  // no Dietbox a observação vem logo depois da parte da refeição a que se refere
  for (const o of origemObs) if (/assad/i.test(o.refeicao.observacoes[o.indice])) o.variante.regraAssado = true
  for (const r of refeicoes) r.observacoes = r.observacoes.map((o) => o.replace(/\s+/g, ' ').trim()).filter(Boolean)
  idsDasRefeicoes(refeicoes)
  if (!refeicoes.length) avisos.push('Não encontrei refeições com horário (ex.: "06:40 - Desjejum").')
  return { plano: { titulo: titulo ?? 'Plano alimentar', data, frequencia, refeicoes }, avisos }
}
