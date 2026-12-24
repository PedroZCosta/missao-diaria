// Extrato da conta Nubank em CSV (spec bolso-e-metas, Adendo 3, RN367 a RN379). Regras puras: leitura do arquivo, identificador estável,
// classificação, descrição limpa, categoria sugerida, provável repetido, prévia e o plano do que gravar. O arquivo nunca é guardado.
// A fatura do cartão (fatia 6) ainda não é lida: o cabeçalho dela é reconhecido e o arquivo fica fora com uma mensagem própria.
import {
  ehFixo, juntarPeriodos, nomeSemAcento, provaveisRepetidos, LIMITES_EXTRAS,
  type Bolso, type DadosExtrato, type EntradaExtra, type MeDevem, type PeriodoExtrato, type TipoEntrada,
} from './bolso'
import { CATEGORIAS_GASTO, CONFIG } from './config'
import { diaCurto, ehDiaValido, mudarMes, somarDias } from './datas'
import { reais } from './dinheiro'
import { hmacSha256Hex } from './sha256'
import type { Expense } from './tipos'

export { juntarPeriodos }

export const LIMITES_EXTRATO = { arquivos: 12, bytes: 2 * 1024 * 1024, linhas: 3000, meses: 24, ignorados: 5000, nomeArquivo: 60 } as const

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const espacos = (s: string) => s.replace(/\s+/g, ' ').trim()
const cortar = (s: string, max: number) => [...s].slice(0, max).join('')

/** RN368: só o nome, sem pasta, cortado em 60 caracteres. Aparece só na prévia. */
export const nomeDoArquivo = (nome: string) => cortar((nome.split(/[\\/]/).pop() ?? '').trim(), LIMITES_EXTRATO.nomeArquivo)

// ---------- leitura (RN368, RN369) ----------

/** CSV pela RFC 4180: aspas duplas, aspas dentro do campo, LF ou CRLF. Cada registro leva o número da linha física em que começa. */
export function lerCsv(texto: string): { campos: string[]; numero: number }[] {
  const saida: { campos: string[]; numero: number }[] = []
  let campos: string[] = []
  let campo = ''
  let aspas = false
  let linha = 1
  let inicio = 1
  const fechar = () => {
    campos.push(campo)
    if (!(campos.length === 1 && campos[0].trim() === '')) saida.push({ campos, numero: inicio })
    campos = []
    campo = ''
  }
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') {
        campo += '"'
        i++
      } else if (c === '"') aspas = false
      else {
        if (c === '\n') linha++
        campo += c
      }
      continue
    }
    if (c === '"' && campo === '') aspas = true
    else if (c === ',') {
      campos.push(campo)
      campo = ''
    } else if (c === '\r' && texto[i + 1] === '\n') continue
    else if (c === '\n') {
      fechar()
      linha++
      inicio = linha
    } else campo += c
  }
  if (campo !== '' || campos.length) fechar()
  return saida
}

const VALOR = /^(-?)(\d{1,9})(?:\.(\d{1,2}))?$/
/** RN369: centavos inteiros a partir do texto, sem ponto flutuante; vírgula decimal ou separador de milhar tornam a linha inválida. */
export function centavosDoCsv(texto: string): number | null {
  const m = VALOR.exec(texto.trim())
  if (!m) return null
  const cents = +m[2] * 100 + +(m[3] ?? '0').padEnd(2, '0')
  return m[1] ? -cents : cents
}

/** Uma linha da conta: `cents` com sinal (negativo é saída). */
export interface LinhaConta { id: string; numero: number; dia: string; cents: number; saida: boolean; identificador: string; descricao: string }
export type ArquivoLido =
  | { ok: true; nome: string; linhas: LinhaConta[]; erros: number[]; periodo: PeriodoExtrato | null }
  | { ok: false; nome: string; erro: string }

const MESES_ARQ: Record<string, string> = { JAN: '01', FEV: '02', MAR: '03', ABR: '04', MAI: '05', JUN: '06', JUL: '07', AGO: '08', SET: '09', OUT: '10', NOV: '11', DEZ: '12' }
/** RN378: `NU_<n>_<DDMMMAAAA>_<DDMMMAAAA>.csv` dá o período; o número da conta não é lido para mais nada. */
export function periodoDoNome(nome: string): { de: string; ate: string } | null {
  const m = /^NU_\d+_(\d{2})([A-Z]{3})(\d{4})_(\d{2})([A-Z]{3})(\d{4})\.csv$/i.exec(nome)
  if (!m) return null
  const dia = (d: string, mes: string, ano: string) => (MESES_ARQ[mes.toUpperCase()] ? `${ano}-${MESES_ARQ[mes.toUpperCase()]}-${d}` : '')
  const de = dia(m[1], m[2], m[3])
  const ate = dia(m[4], m[5], m[6])
  return ehDiaValido(de) && ehDiaValido(ate) && de <= ate ? { de, ate } : null
}

const CAB_CONTA = 'data,valor,identificador,descricao'
const CABS_CARTAO = ['date,title,amount', 'date,category,title,amount']

/** Lê um arquivo escolhido. Os bytes são decodificados como UTF-8 estrito; nada do arquivo é guardado. */
export function lerArquivo(nomeCompleto: string, bytes: Uint8Array): ArquivoLido {
  const nome = nomeDoArquivo(nomeCompleto)
  const fora = (erro: string): ArquivoLido => ({ ok: false, nome, erro })
  if (bytes.length === 0) return fora(`${nome} está vazio.`)
  const grande = `${nome} passa de 2 MB ou de 3.000 linhas. Exporte um período menor.`
  if (bytes.length > LIMITES_EXTRATO.bytes) return fora(grande)
  let texto: string
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return fora(`Não consegui ler ${nome}. Exporte de novo pelo app do banco.`)
  }
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1)
  const registros = lerCsv(texto)
  if (!registros.length) return fora(`${nome} está vazio.`)
  const cab = registros[0].campos.map((c) => semAcento(c.trim())).join(',')
  if (CABS_CARTAO.includes(cab)) return fora(`${nome} é a fatura do cartão, que o app ainda não lê. Importe o extrato da conta.`)
  if (cab !== CAB_CONTA) return fora(`Não reconheci ${nome}. O app lê o extrato da conta e a fatura do cartão do Nubank, em CSV.`)
  const corpo = registros.slice(1)
  if (!corpo.length) return fora(`${nome} não tem lançamentos.`)
  if (corpo.length > LIMITES_EXTRATO.linhas) return fora(grande)

  const linhas: LinhaConta[] = []
  const erros: number[] = []
  const vistos = new Map<string, number>()
  for (const { campos, numero } of corpo) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((campos[0] ?? '').trim())
    const dia = m ? `${m[3]}-${m[2]}-${m[1]}` : ''
    const cents = centavosDoCsv(campos[1] ?? '')
    const identificador = (campos[2] ?? '').trim().toLowerCase()
    const descricao = campos.slice(3).join(',').trim()
    // "-45,90" sem aspas parte o valor em dois campos: os centavos caem no lugar do identificador
    const virgula = /^\d{1,2}$/.test(identificador) && !(campos[1] ?? '').includes('.')
    if (campos.length < 4 || !ehDiaValido(dia) || cents === null || !identificador || identificador.length > 64 || virgula) {
      erros.push(numero)
      continue
    }
    // RN370: o sinal faz parte do id (o Pix no crédito repete o identificador com sinais opostos); repetição no arquivo ganha :2, :3
    const saida = (campos[1] ?? '').trim().startsWith('-')
    const base = `extrato:nuconta:${identificador}:${saida ? 's' : 'e'}`
    const n = (vistos.get(base) ?? 0) + 1
    vistos.set(base, n)
    linhas.push({ id: n === 1 ? base : `${base}:${n}`, numero, dia, cents, saida, identificador, descricao })
  }
  const doNome = periodoDoNome(nome)
  const dias = linhas.map((l) => l.dia).sort()
  const periodo: PeriodoExtrato | null = doNome ? { fonte: 'conta', ...doNome } : dias.length ? { fonte: 'conta', de: dias[0], ate: dias[dias.length - 1] } : null
  return { ok: true, nome, linhas, erros, periodo }
}

// ---------- descrição limpa, contraparte e categoria (RN372, RN374) ----------

const PIX_OU_TRANSF = /^(transferencia|reembolso recebido pelo pix)/

/** RN374: descrição gravada, sem documento, agência ou conta; `nome` é a contraparte (para "Emprestei"); `impressao` a da RN372. */
export function limparDescricao(descricao: string, chave: string): { texto: string; nome: string | null; impressao: string | null; tipo: string } {
  const partes = descricao.split(' - ').map(espacos)
  const tipo = partes[0] ?? ''
  const t = semAcento(tipo)
  const nome = partes[1] || null
  let texto: string
  if (t.startsWith('transferencia enviada pelo pix')) texto = nome ? `Pix para ${nome}` : tipo
  else if (t.startsWith('transferencia recebida') || t.startsWith('reembolso recebido pelo pix')) texto = nome ? `Pix de ${nome}` : tipo
  else if (t.startsWith('compra no debito via nupay')) texto = nome ? `${nome} (NuPay)` : tipo
  else if (t.startsWith('compra no debito')) texto = nome ?? tipo
  else if (t.startsWith('pagamento de boleto efetuado')) texto = nome ? `Boleto ${nome}` : tipo
  else if (t.startsWith('pagamento de fatura')) texto = 'Fatura do cartão Nubank'
  else texto = nome ? `${tipo} ${nome}` : tipo
  const contraparte = PIX_OU_TRANSF.test(t) && nome ? espacos(semAcento(`${nome} ${partes[2] ?? ''}`)) : null
  return { texto: cortar(texto || 'Lançamento do extrato', LIMITES_EXTRAS.descricao), nome, impressao: contraparte ? impressaoDe(contraparte, chave) : null, tipo: t }
}

/**
 * RN372: 16 primeiros hexadecimais do HMAC-SHA-256 da contraparte normalizada, com a chave aleatória do Bolso (`extrato.chave`);
 * o nome não é guardado. Sem a chave, quem lê a configuração não consegue testar nomes conhecidos contra as impressões.
 */
export function impressaoDe(contraparte: string, chave: string): string {
  const bytes = new Uint8Array((chave.match(/../g) ?? []).map((h) => parseInt(h, 16)))
  return hmacSha256Hex(bytes, contraparte).slice(0, 16)
}

/** Chave nova das impressões: 32 bytes aleatórios em hexadecimal. Nasce na primeira importação e sincroniza com o Bolso. */
export function novaChaveExtrato(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** RN374 (2): palavras na descrição, testadas na ordem. */
const PALAVRAS: [string, string[]][] = [
  ['Mercado', ['mercado', 'supermerc', 'atacad', 'hortifruti', 'acougue', 'padaria']],
  ['Restaurante', ['ifood', 'restaurante', 'lanchonete', 'bar', 'pizzaria', 'hamburg', 'cafe']],
  ['Transporte', ['uber', '99', 'posto', 'combustivel', 'estacionamento', 'metro', 'onibus', 'recarga bilhete']],
  ['Saúde', ['farmacia', 'drogaria', 'clinica', 'laboratorio', 'dentista']],
  ['Assinaturas', ['netflix', 'spotify', 'prime', 'disney', 'youtube', 'icloud', 'google one']],
  ['Moradia', ['aluguel', 'condominio', 'energia', 'luz', 'agua', 'gas', 'internet', 'telefone']],
  ['Estudo', ['faculdade', 'curso', 'livraria', 'udemy', 'alura']],
  ['Lazer', ['cinema', 'ingresso', 'show', 'jogo', 'steam']],
]
// palavra inteira no começo (supermerc, hamburg e atacad são prefixos de propósito)
const PREFIXOS = new Set(['supermerc', 'atacad', 'hamburg'])

/** RN374: a do gasto mais recente com a mesma descrição limpa, senão a das palavras, senão Outros. */
export function categoriaSugerida(texto: string, anteriores: Map<string, string>): string {
  const igual = anteriores.get(nomeSemAcento(texto))
  if (igual) return igual
  const t = ` ${semAcento(texto).replace(/[^a-z0-9]+/g, ' ')} `
  for (const [categoria, palavras] of PALAVRAS) {
    if (palavras.some((p) => (PREFIXOS.has(p) ? t.includes(` ${p}`) : t.includes(` ${p} `)))) return categoria
  }
  return 'Outros'
}

/** Descrição limpa → categoria do gasto mais recente com ela, só quando está na lista (RN374, 1). */
export function categoriasAnteriores(expenses: Expense[]): Map<string, string> {
  const mapa = new Map<string, string>()
  const ordem = [...expenses].sort((a, b) => a.day.localeCompare(b.day) || a.updated_at.localeCompare(b.updated_at))
  for (const e of ordem) {
    if (e.note && (CATEGORIAS_GASTO as readonly string[]).includes(e.category)) mapa.set(nomeSemAcento(e.note), e.category)
  }
  return mapa
}

// ---------- prévia (RN371 a RN377) ----------

export type Destino = 'extra' | 'salario' | 'recebi' | 'ignorar'
export const DESTINOS: Record<Destino, string> = { extra: 'Entrada extra', salario: 'Salário', recebi: 'Recebi de quem me deve', ignorar: 'Ignorar' }
export type Aba = 'importar' | 'entradas' | 'fora' | 'ja'
export const ABAS_PREVIA: { aba: Aba; nome: string }[] = [
  { aba: 'importar', nome: 'A importar' }, { aba: 'entradas', nome: 'Entradas?' }, { aba: 'fora', nome: 'Fora' }, { aba: 'ja', nome: 'Já no app' },
]

/** Uma linha da prévia. Vive só na memória da tela (RN377); `nome` (contraparte) nunca é gravado, só serve ao "Emprestei". */
export interface LinhaPrevia {
  id: string
  numero: number
  arquivo: string
  dia: string
  cents: number // sempre positivo
  saida: boolean
  descricao: string
  nome: string | null
  impressao: string | null
  pix: boolean // tem "É conta minha"
  ja: boolean // aba "Já no app"
  nunca: string | null // motivo de nunca importável
  marcada: boolean // saídas
  motivo: string
  categoria: string
  sugerida: string
  trocada: boolean
  destino: Destino | null // entradas
  tipoEntrada: TipoEntrada
  meDevemId: string | null
  emprestei: boolean
  quem: string
  fatura: boolean
}

/** O que o usuário mudou numa linha; sobrevive a reclassificar a prévia ("É conta minha", "Salário"). */
export type AjusteLinha = Partial<Pick<LinhaPrevia, 'marcada' | 'categoria' | 'trocada' | 'destino' | 'tipoEntrada' | 'meDevemId' | 'emprestei' | 'quem'>>

export interface ContextoPrevia {
  expenses: Expense[]
  bolso: Bolso | null
  /** `id` deixados de fora antes (RN376), só deste aparelho. */
  ignorados: ReadonlySet<string>
  contasProprias: ReadonlySet<string>
  fontesSalario: ReadonlySet<string>
  /** Chave das impressões (RN372): a do Bolso ou, na primeira importação, uma nova que o plano grava. */
  chave: string
  hoje: string
  /** Nome do usuário na configuração; só conta com nome e sobrenome (um nome só confundiria com outras pessoas). */
  nomeUsuario?: string
}

/** Pix ou transferência enviada a partir deste percentual da renda mensal vem desmarcada. */
const PCT_PIX_ALTO = 30
/** Entrada entre estes percentuais da renda mensal (inclusive) parece o salário. */
const PCT_SALARIO = [90, 110] as const

/** Nome completo comparável: sem acento, minúsculo, espaços simples; nulo com menos de duas palavras. */
function nomeCompleto(nome: string | null | undefined): string | null {
  const n = espacos(nomeSemAcento(nome ?? ''))
  return n.split(' ').length >= 2 ? n : null
}

export function abaDe(l: LinhaPrevia): Aba {
  if (l.ja) return 'ja'
  if (l.nunca) return 'fora'
  if (l.saida) return l.marcada || l.emprestei ? 'importar' : 'fora'
  if (l.destino === null) return 'entradas'
  return l.destino === 'extra' || (l.destino === 'recebi' && l.meDevemId) ? 'importar' : 'fora'
}

/** Junta as linhas dos arquivos (o mesmo arquivo duas vezes conta uma, RN367) e classifica cada uma (RN371 a RN376). */
export function montarPrevia(arquivos: Extract<ArquivoLido, { ok: true }>[], ctx: ContextoPrevia): { linhas: LinhaPrevia[]; avisoFatura: boolean } {
  const vistas = new Set<string>()
  const brutas: (LinhaConta & { arquivo: string })[] = []
  for (const a of arquivos) {
    for (const l of a.linhas) {
      if (vistas.has(l.id)) continue
      vistas.add(l.id)
      brutas.push({ ...l, arquivo: a.nome })
    }
  }
  // Pix no crédito: o "Valor adicionado..." de entrada tem o mesmo identificador da saída do Pix
  const pixNoCredito = new Set(brutas.filter((l) => semAcento(l.descricao).startsWith('valor adicionado na conta por cartao de credito')).map((l) => l.identificador))
  const existentes = new Set([...ctx.expenses.map((e) => e.id), ...(ctx.bolso?.entradas_extras ?? []).map((e) => e.id)])
  const anteriores = categoriasAnteriores(ctx.expenses)
  const minimo = mudarMes(ctx.hoje, -LIMITES_EXTRATO.meses)
  // sem orçamento (ou com renda zero) as regras que dependem da renda não valem
  const renda = ctx.bolso?.renda_mensal_cents ?? 0
  const eu = nomeCompleto(ctx.nomeUsuario)
  let avisoFatura = false

  const linhas = brutas.map((b): LinhaPrevia => {
    const limpa = limparDescricao(b.descricao, ctx.chave)
    const d = semAcento(b.descricao)
    const saida = b.saida
    const cents = Math.abs(b.cents)
    const sugerida = categoriaSugerida(limpa.texto, anteriores)
    const l: LinhaPrevia = {
      id: b.id, numero: b.numero, arquivo: b.arquivo, dia: b.dia, cents, saida, descricao: limpa.texto, nome: limpa.nome, impressao: limpa.impressao,
      pix: limpa.impressao !== null, ja: existentes.has(b.id), nunca: null, marcada: saida, motivo: '', categoria: sugerida, sugerida, trocada: false,
      destino: null, tipoEntrada: limpa.tipo.startsWith('reembolso') ? 'reembolso' : limpa.tipo.includes('pix') ? 'pix' : 'outra',
      meDevemId: null, emprestei: false, quem: cortar(limpa.nome ?? '', LIMITES_EXTRAS.quem), fatura: false,
    }
    const desmarcar = (motivo: string) => {
      if (saida) l.marcada = false
      else l.destino = 'ignorar'
      l.motivo = motivo
    }
    if (d.startsWith('valor adicionado na conta por cartao de credito')) l.nunca = 'parte de um Pix no crédito'
    else if (d.startsWith('aplicacao rdb') || (saida && d.includes('caixinha'))) desmarcar('aplicação na caixinha')
    else if (d.startsWith('resgate rdb') || d.includes('caixinha')) desmarcar('resgate da caixinha')
    else if (d.startsWith('pagamento de fatura') && saida) {
      // DC2: sem o CSV do cartão, o pagamento da fatura seria um gasto só, em Outros. Vem desmarcado: quem lança as compras do
      // cartão à mão contaria tudo duas vezes; marcar é uma decisão explícita
      l.categoria = l.sugerida = 'Outros'
      l.fatura = true
      avisoFatura = true
      desmarcar('fatura do cartão: marque só se você não lançou as compras')
    } else if (d.startsWith('estorno')) desmarcar('estorno: desmarque também a compra, se ela estiver aqui')
    else if (saida && pixNoCredito.has(b.identificador)) { /* Pix no crédito sem a fatura do cartão: gasto comum */ }
    else if (l.impressao && ctx.contasProprias.has(l.impressao)) desmarcar('entre suas contas')
    else if (!saida && l.impressao && ctx.fontesSalario.has(l.impressao)) {
      l.destino = 'salario'
      l.motivo = 'salário: já está na renda'
    } else if (!saida && renda > 0 && cents * 100 >= renda * PCT_SALARIO[0] && cents * 100 <= renda * PCT_SALARIO[1]) {
      // entrada perto da renda mensal (90% a 110%) sem fonte conhecida: sugere Salário, que não soma por cima da renda.
      // Só a escolha feita pelo usuário grava a fonte em `fontes_salario`
      l.destino = 'salario'
      l.motivo = 'parece o seu salário: já está na renda'
    }
    // Pix ou transferência enviada que pode não ser gasto: vem desmarcada e pede decisão (marcar, "É conta minha" ou "Emprestei")
    if (saida && l.marcada && limpa.tipo.startsWith('transferencia')) {
      if (eu && nomeCompleto(limpa.nome) === eu) desmarcar('parece uma conta sua: marque só se for gasto')
      else if (renda > 0 && cents * 100 >= renda * PCT_PIX_ALTO) desmarcar('valor alto: confirme se é gasto')
    }
    if (!saida && !ctx.bolso && !l.nunca) l.nunca = 'entradas extras precisam do orçamento importado'
    // travas: sempre desmarcam e nunca deixam importar
    if (cents === 0) l.nunca = 'valor zero'
    else if (b.dia > ctx.hoje) l.nunca = 'data futura'
    else if (b.dia < minimo) l.nunca = 'mais de 2 anos'
    else if (cents > CONFIG.expenseMaxCents) l.nunca = 'valor acima do máximo'
    if (l.nunca) {
      l.marcada = false
      l.motivo = l.nunca
    }
    return l
  })

  marcarRepetidos(linhas, ctx)
  for (const l of linhas) {
    if (!l.ja && !l.nunca && ctx.ignorados.has(l.id) && (l.saida ? l.marcada : l.destino !== 'salario')) {
      if (l.saida) l.marcada = false
      else l.destino = 'ignorar'
      l.motivo = 'você deixou de fora antes'
    }
  }
  return { linhas, avisoFatura }
}

const motivoRepetido = (nome: string, dia: string, cents: number) => `parece o gasto "${nome}" de ${diaCurto(dia)} (${reais(cents)})`

/**
 * RN375: (c) gasto gravado à mão (sem `fixo:` nem `extrato:`) com o mesmo valor e a linha no mesmo dia, no dia anterior ou no seguinte
 * (o banco pode lançar antes ou depois do dia anotado); ou o par com um fixo pelos critérios da RN360. Cada gasto gravado pareia com uma
 * linha só e cada linha com um gasto só: dois gastos iguais no mesmo dia casam com duas linhas. A preferida é a do mesmo dia; senão,
 * a primeira do arquivo.
 */
function marcarRepetidos(linhas: LinhaPrevia[], ctx: ContextoPrevia) {
  const candidata = (l: LinhaPrevia) => l.saida && l.marcada && !l.ja && !l.nunca
  const usadas = new Set<string>()
  const manuais = ctx.expenses.filter((e) => !ehFixo(e) && !e.id.startsWith('extrato:'))
  for (const g of manuais) {
    const opcoes = linhas.filter((l) => candidata(l) && !usadas.has(l.id) && l.cents === g.amount_cents
      && (l.dia === g.day || l.dia === somarDias(g.day, 1) || l.dia === somarDias(g.day, -1)))
    const l = opcoes.find((x) => x.dia === g.day) ?? opcoes[0]
    if (!l) continue
    usadas.add(l.id)
    l.marcada = false
    l.motivo = motivoRepetido(g.note ?? g.category, g.day, g.amount_cents)
  }
  const meses = [...new Set(linhas.filter((l) => candidata(l)).map((l) => l.dia.slice(0, 7)))]
  for (const mes of meses) {
    const fixos = ctx.expenses.filter((e) => ehFixo(e) && e.day.startsWith(mes))
    if (!fixos.length) continue
    const pseudo: Expense[] = linhas.filter((l) => candidata(l) && l.dia.startsWith(mes))
      .map((l) => ({ id: l.id, day: l.dia, category: l.categoria, amount_cents: l.cents, note: l.descricao, checkin_id: null, updated_at: '' }))
    for (const p of provaveisRepetidos([...fixos, ...pseudo], ctx.bolso, mes)) {
      const l = linhas.find((x) => x.id === p.manual.id)
      if (!l) continue
      l.marcada = false
      l.motivo = motivoRepetido(p.nome, p.fixo.day, p.fixo.amount_cents)
    }
  }
}

/** Aplica o que o usuário mudou por linha sobre a classificação. */
export const comAjustes = (linhas: LinhaPrevia[], ajustes: Readonly<Record<string, AjusteLinha>>): LinhaPrevia[] =>
  linhas.map((l) => (ajustes[l.id] && !l.ja && !l.nunca ? { ...l, ...ajustes[l.id] } : l))

/**
 * RN374: trocar a categoria de uma linha troca a das outras linhas marcadas com a mesma descrição limpa e a mesma sugestão que o usuário
 * ainda não trocou. Devolve os ajustes novos e quantas outras mudaram.
 */
export function trocarCategoria(linhas: LinhaPrevia[], ajustes: Readonly<Record<string, AjusteLinha>>, id: string, categoria: string): { ajustes: Record<string, AjusteLinha>; outras: number; descricao: string } {
  const alvo = linhas.find((l) => l.id === id)
  const novos: Record<string, AjusteLinha> = { ...ajustes, [id]: { ...ajustes[id], categoria, trocada: true } }
  if (!alvo) return { ajustes: novos, outras: 0, descricao: '' }
  const chave = nomeSemAcento(alvo.descricao)
  const outras = linhas.filter((l) => l.id !== id && l.saida && l.marcada && !l.ja && !l.nunca && !l.trocada && l.sugerida === alvo.sugerida
    && l.categoria === l.sugerida && nomeSemAcento(l.descricao) === chave)
  for (const l of outras) novos[l.id] = { ...ajustes[l.id], categoria }
  return { ajustes: novos, outras: outras.length, descricao: alvo.descricao }
}

export const textoCategoriaEmLote = (n: number, descricao: string) =>
  n === 1 ? `Mudei também a outra linha de ${descricao}.` : `Mudei também as outras ${n} linhas de ${descricao}.`

/** Totais do rodapé (RN377). */
export function totaisDaPrevia(linhas: LinhaPrevia[]) {
  const aImportar = linhas.filter((l) => abaDe(l) === 'importar')
  const gastos = aImportar.filter((l) => l.saida && !l.emprestei)
  const entradas = aImportar.filter((l) => !l.saida)
  return {
    gastos: gastos.length, entradas: entradas.length, emprestimos: aImportar.filter((l) => l.emprestei).length,
    saem: gastos.reduce((s, l) => s + l.cents, 0), entram: entradas.reduce((s, l) => s + l.cents, 0),
    semDestino: linhas.filter((l) => abaDe(l) === 'entradas').length,
  }
}

export interface ResumoDoMesImportado {
  mes: string // AAAA-MM
  /** Gastos que vão entrar e os do mês já no app (todos, como o total de "Gastos do mês"). */
  somaGastos: number
  gastosHoje: number
  somaEntradas: number
  depois: number
  /** Os gastos do mês depois da importação passam da renda mensal (só com renda maior que zero). */
  passaDaRenda: boolean
}

/**
 * Resumo antes de importar, por mês afetado: quanto soma aos gastos do mês, quanto eles são hoje e as entradas. `renda` é a renda
 * mensal do orçamento (nula ou zero: sem alerta). Os meses vêm do mais antigo para o mais novo.
 */
export function resumoDaImportacao(linhas: LinhaPrevia[], expenses: Pick<Expense, 'day' | 'amount_cents'>[], renda: number | null): ResumoDoMesImportado[] {
  const aImportar = linhas.filter((l) => abaDe(l) === 'importar')
  const meses = [...new Set(aImportar.map((l) => l.dia.slice(0, 7)))].sort()
  return meses.map((mes) => {
    const doMes = aImportar.filter((l) => l.dia.startsWith(mes))
    const somaGastos = doMes.filter((l) => l.saida && !l.emprestei).reduce((s, l) => s + l.cents, 0)
    const somaEntradas = doMes.filter((l) => !l.saida).reduce((s, l) => s + l.cents, 0)
    const gastosHoje = expenses.filter((e) => e.day.startsWith(mes)).reduce((s, e) => s + e.amount_cents, 0)
    const depois = gastosHoje + somaGastos
    return { mes, somaGastos, gastosHoje, somaEntradas, depois, passaDaRenda: !!renda && renda > 0 && somaGastos > 0 && depois > renda }
  }).filter((m) => m.somaGastos > 0 || m.somaEntradas > 0)
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
/** "Importar 120 gastos e 6 entradas"; sem nada marcado, "Nada para importar". */
export function textoDoBotao(t: ReturnType<typeof totaisDaPrevia>): string {
  const partes = [t.gastos ? plural(t.gastos, 'gasto', 'gastos') : '', t.entradas ? plural(t.entradas, 'entrada', 'entradas') : '', t.emprestimos ? plural(t.emprestimos, 'empréstimo', 'empréstimos') : ''].filter(Boolean)
  return partes.length ? `Importar ${listaE(partes)}` : 'Nada para importar'
}
const listaE = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`)

/** RN378: "Importei 120 gastos e 6 entradas extras." (partes zeradas somem). */
export function mensagemDaImportacao(gastos: number, entradas: number, emprestimos = 0): string {
  const partes = [gastos ? plural(gastos, 'gasto', 'gastos') : '', entradas ? plural(entradas, 'entrada extra', 'entradas extras') : '',
    emprestimos ? `${plural(emprestimos, 'valor', 'valores')} em Me devem` : ''].filter(Boolean)
  return partes.length ? `Importei ${listaE(partes)}.` : 'Nada foi importado.'
}

/** RN372: até 20 impressões; a 21ª tira a mais antiga. */
const ate20 = (l: string[]) => [...new Set(l)].slice(-LIMITES_EXTRAS.impressoes)

export interface PlanoImportacao {
  gastos: Omit<Expense, 'updated_at'>[]
  entradas: EntradaExtra[]
  meDevem: MeDevem[]
  /** `id` que passam a "deixados de fora" (desmarcados importáveis e os de "Emprestei"). */
  ignorar: string[]
  /** `id` que voltaram a ser importados e saem da lista. */
  reativar: string[]
  extrato: DadosExtrato
}

/** RN378: o que gravar a partir da prévia, sem tocar no banco. `novoId` vem de quem grava (o domínio é puro). */
export function planoDaPrevia(linhas: LinhaPrevia[], arquivos: Extract<ArquivoLido, { ok: true }>[], ctx: {
  bolso: Bolso | null; ignorados: ReadonlySet<string>; contasProprias: ReadonlySet<string>; fontesSalario: ReadonlySet<string>; chave: string; agoraIso: string; novoId: () => string
}): PlanoImportacao {
  const plano: PlanoImportacao = { gastos: [], entradas: [], meDevem: [], ignorar: [], reativar: [], extrato: { contas_proprias: [], fontes_salario: [], periodos: [] } }
  const devedores = ctx.bolso?.me_devem ?? []
  for (const l of linhas) {
    if (l.ja || l.nunca) continue
    const aba = abaDe(l)
    if (aba === 'importar') {
      if (ctx.ignorados.has(l.id) && !l.emprestei) plano.reativar.push(l.id)
      if (l.saida && l.emprestei && ctx.bolso) {
        plano.meDevem.push({ id: ctx.novoId(), quem: espacos(l.quem).slice(0, LIMITES_EXTRAS.quem) || 'Alguém', valor_cents: l.cents, desde: l.dia, nota: null, atualizado_em: ctx.agoraIso })
        plano.ignorar.push(l.id)
      } else if (l.saida) {
        plano.gastos.push({ id: l.id, day: l.dia, category: l.categoria, amount_cents: l.cents, note: l.descricao, checkin_id: null })
      } else if (l.destino === 'recebi') {
        const m = devedores.find((x) => x.id === l.meDevemId)
        if (!m) continue
        plano.entradas.push({ id: l.id, dia: l.dia, valor_cents: l.cents, descricao: cortar(`${m.quem} (me devia)`, LIMITES_EXTRAS.descricao), tipo: 'me_devem', me_devem_id: m.id, paga: [], atualizado_em: ctx.agoraIso })
      } else {
        plano.entradas.push({ id: l.id, dia: l.dia, valor_cents: l.cents, descricao: l.descricao, tipo: l.tipoEntrada, me_devem_id: null, paga: [], atualizado_em: ctx.agoraIso })
      }
    } else if (l.saida ? !l.marcada : l.destino === 'ignorar') plano.ignorar.push(l.id)
  }
  const atual = ctx.bolso?.extrato
  plano.extrato = {
    contas_proprias: ate20([...ctx.contasProprias]),
    fontes_salario: ate20([...ctx.fontesSalario]),
    periodos: juntarPeriodos([...(atual?.periodos ?? []), ...arquivos.flatMap((a) => (a.periodo ? [a.periodo] : []))]),
    chave: ctx.chave,
    atualizado_em: ctx.agoraIso,
  }
  return plano
}

/** RN376: lista local de deixados de fora, até 5.000 (os mais antigos saem). */
export function juntarIgnorados(atual: string[], ignorar: string[], reativar: string[]): string[] {
  const fora = new Set(reativar)
  return [...new Set([...atual.filter((id) => !fora.has(id)), ...ignorar])].slice(-LIMITES_EXTRATO.ignorados)
}

/** RN379: aviso do mês coberto só em parte pelos períodos da conta; nulo quando o mês está inteiro ou não tem período. */
export function avisoDoMes(periodos: PeriodoExtrato[], mes: string, hoje: string): string | null {
  const inicio = `${mes}-01`
  const fimDoMes = somarDias(`${mudarMes(inicio, 1).slice(0, 7)}-01`, -1)
  const fim = fimDoMes < hoje ? fimDoMes : hoje
  const doMes = juntarPeriodos(periodos.filter((p) => p.fonte === 'conta')).filter((p) => p.fonte === 'conta' && p.de <= fimDoMes && p.ate >= inicio)
  if (!doMes.length) return null
  const de = doMes[0].de
  const ate = doMes[doMes.length - 1].ate
  if (de > inicio) return `Extrato importado a partir de ${diaCurto(de)}. O que veio antes não está aqui.`
  if (ate < fim) return `Extrato importado até ${diaCurto(ate)}. O que veio depois não está aqui.`
  return null
}
