import { describe, expect, it } from 'vitest'
import type { Bolso } from './bolso'
import {
  abaDe, avisoDoMes, centavosDoCsv, comAjustes, juntarIgnorados, juntarPeriodos, lerArquivo, lerCsv, limparDescricao, mensagemDaImportacao, montarPrevia, novaChaveExtrato,
  periodoDoNome, planoDaPrevia, resumoDaImportacao, textoDoBotao, totaisDaPrevia, trocarCategoria, type ArquivoLido, type ContextoPrevia,
} from './extrato'
import { hmacSha256Hex, sha256Hex } from './sha256'
import type { Expense } from './tipos'

// Adendo 3: todos os dados são inventados (nomes, valores e identificadores); nenhum extrato real foi copiado.
const HOJE = '2026-12-09'
const CHAVE = '0f'.repeat(32)
const CAB = 'Data,Valor,Identificador,Descrição'
const bytes = (s: string) => new TextEncoder().encode(s)
const id = (n: number) => `aaaaaaaa-0000-0000-0000-${String(n).padStart(12, '0')}`
const csv = (...linhas: string[]) => [CAB, ...linhas].join('\n')
const ler = (texto: string, nome = 'extrato.csv') => lerArquivo(nome, bytes(texto))
const ok = (a: ArquivoLido) => {
  if (!a.ok) throw new Error(a.erro)
  return a
}
const bolso: Bolso = {
  renda_mensal_cents: 300000,
  itens: [{ id: 'aluguel', nome: 'Aluguel', categoria: 'moradia', pago_por: 'eu', ativo: true, lancamento: 'automatico', dia: 5, calculo: { tipo: 'fixo', valor_cents: 100000, quantidade_mes: 1 } }],
  metas: [],
}
const ctx = (extra: Partial<ContextoPrevia> = {}): ContextoPrevia =>
  ({ expenses: [], bolso, ignorados: new Set(), contasProprias: new Set(), fontesSalario: new Set(), chave: CHAVE, hoje: HOJE, ...extra })
const gasto = (id_: string, day: string, category: string, amount_cents: number, note: string | null): Expense =>
  ({ id: id_, day, category, amount_cents, note, checkin_id: null, updated_at: `${day}T12:00:00.000Z` })
const previa = (texto: string, c = ctx()) => montarPrevia([ok(ler(texto))], c).linhas

describe('SHA-256 próprio', () => {
  it('bate com vetores conhecidos', () => {
    // vetores conferidos com o `sha256` do Node
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex('fulano de tal •••.000.000-••')).toBe('141f0e0c3b061c7b9e65436a4c615d9e4b6f32bc38aac6dc4b0ff8edcf71a50e')
    expect(sha256Hex('x'.repeat(200))).toBe('aa20c23e3201834050679e1d88941b9a6fed0557c9a705cb2c315e2e63fd486d')
  })
  it('HMAC-SHA-256 bate com a RFC 4231', () => {
    const t = new TextEncoder()
    expect(hmacSha256Hex(t.encode('Jefe'), 'what do ya want for nothing?')).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843')
    expect(hmacSha256Hex(new Uint8Array(20).fill(0x0b), 'Hi There')).toBe('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7')
    // chave maior que o bloco (131 bytes) passa pelo SHA-256 antes
    expect(hmacSha256Hex(new Uint8Array(131).fill(0xaa), 'Test Using Larger Than Block-Size Key - Hash Key First'))
      .toBe('60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54')
  })
})

describe('leitura do arquivo (RN368, RN369, CA398, CA399)', () => {
  it('CSV pela RFC 4180, com aspas e CRLF', () => {
    expect(lerCsv('a,"b,c","d ""e"""\r\n\r\n1,2,3\n').map((r) => [r.campos, r.numero])).toEqual([[['a', 'b,c', 'd "e"'], 1], [['1', '2', '3'], 3]])
  })
  it('centavos inteiros sem ponto flutuante; vírgula decimal é inválida', () => {
    expect(centavosDoCsv('-45.90')).toBe(-4590)
    expect(centavosDoCsv('1250.00')).toBe(125000)
    expect(centavosDoCsv('0.1')).toBe(10)
    expect(centavosDoCsv('-45,90')).toBeNull()
    expect(centavosDoCsv('1,250.00')).toBeNull()
  })
  it('cabeçalho com BOM e CRLF é lido como conta', () => {
    const a = ler(`\uFEFF${CAB}\r\n05/12/2026,-45.90,${id(1)},Compra no débito - Mercado Exemplo\r\n`)
    expect(a.ok && a.linhas).toHaveLength(1)
  })
  it('fatura do cartão é reconhecida, mas ainda fica fora (fatia 6)', () => {
    const a = ler('date,title,amount\n2026-11-02,Padaria Exemplo,12.50')
    expect(a.ok).toBe(false)
    expect(!a.ok && a.erro).toContain('fatura do cartão')
  })
  it('outro banco, vazio, só cabeçalho e UTF-8 inválido', () => {
    expect(ler('Data;Histórico;Valor\n01/12/2026;x;1')).toEqual({ ok: false, nome: 'extrato.csv', erro: 'Não reconheci extrato.csv. O app lê o extrato da conta e a fatura do cartão do Nubank, em CSV.' })
    expect(lerArquivo('extrato.csv', new Uint8Array())).toMatchObject({ erro: 'extrato.csv está vazio.' })
    expect(ler(CAB)).toMatchObject({ erro: 'extrato.csv não tem lançamentos.' })
    expect(lerArquivo('extrato.csv', new Uint8Array([0x44, 0xff, 0xfe]))).toMatchObject({ erro: 'Não consegui ler extrato.csv. Exporte de novo pelo app do banco.' })
  })
  it('a descrição pode ter vírgula; data inexistente e vírgula decimal viram "linha N com erro"', () => {
    const a = ok(ler(csv(
      `05/12/2026,-45.90,${id(1)},Compra no débito - Mercado Exemplo, Loja 2`,
      `05/12/2026,-45,90,${id(2)},Compra no débito - Outro`,
      `31/02/2026,-10.00,${id(3)},Compra no débito - Outro`,
    )))
    expect(a.linhas[0]).toMatchObject({ dia: '2026-12-05', cents: -4590, descricao: 'Compra no débito - Mercado Exemplo, Loja 2' })
    expect(a.erros).toEqual([3, 4])
    expect(limparDescricao(a.linhas[0].descricao, CHAVE).texto).toBe('Mercado Exemplo, Loja 2')
  })
  it('nome no padrão do banco dá o período; o número da conta não fica em lugar nenhum (CA416)', () => {
    expect(periodoDoNome('NU_000000000_01JUL2026_19JUL2026.csv')).toEqual({ de: '2026-07-01', ate: '2026-07-19' })
    const a = ok(ler(csv(`03/07/2026,-10.00,${id(1)},Compra no débito - Padaria Exemplo`), '/pasta/NU_987654321_01JUL2026_19JUL2026.csv'))
    expect(a.periodo).toEqual({ fonte: 'conta', de: '2026-07-01', ate: '2026-07-19' })
    const plano = planoDaPrevia(montarPrevia([a], ctx({ hoje: '2026-07-20' })).linhas, [a],
      { bolso, ignorados: new Set(), contasProprias: new Set(), fontesSalario: new Set(), chave: CHAVE, agoraIso: '2026-07-20T12:00:00.000Z', novoId: () => 'x' })
    expect(plano.extrato.periodos).toEqual([{ fonte: 'conta', de: '2026-07-01', ate: '2026-07-19' }])
    expect(JSON.stringify(plano)).not.toContain('987654321')
  })
})

describe('identificador estável (RN370, CA400)', () => {
  it('Pix no crédito repete o identificador com sinais opostos: o sinal entra no id', () => {
    const a = ok(ler(csv(
      `06/12/2026,80.00,${id(1).toUpperCase()},Valor adicionado na conta por cartão de crédito`,
      `06/12/2026,-80.00,${id(1)},Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-•• - BANCO EXEMPLO (0000) Agência: 1 Conta: 0000-0`,
      `06/12/2026,-80.00,${id(1)},Transferência enviada pelo Pix - Fulano de Tal`,
    )))
    expect(a.linhas.map((l) => l.id)).toEqual([`extrato:nuconta:${id(1)}:e`, `extrato:nuconta:${id(1)}:s`, `extrato:nuconta:${id(1)}:s:2`])
    expect(ok(ler(csv(`06/12/2026,80.00,${id(1)},Valor adicionado na conta por cartão de crédito`))).linhas[0].id).toBe(a.linhas[0].id)
  })
})

describe('classificação (RN371, CA401, CA406)', () => {
  const linhas = previa(csv(
    `01/12/2026,80.00,${id(1)},Valor adicionado na conta por cartão de crédito`,
    `01/12/2026,-80.00,${id(1)},Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-•• - BANCO EXEMPLO (0000) Agência: 1 Conta: 0000-0`,
    `02/12/2026,-500.00,${id(2)},Aplicação RDB`,
    `02/12/2026,500.00,${id(3)},Resgate RDB`,
    `03/12/2026,-850.00,${id(4)},Pagamento de fatura`,
    `03/12/2026,30.00,${id(5)},Estorno - Loja Exemplo`,
    `04/12/2026,150.00,${id(6)},Reembolso recebido pelo Pix - Fulano de Tal - •••.000.000-••`,
    `05/12/2026,-45.90,${id(7)},Compra no débito - Mercado Exemplo`,
    `05/12/2026,-0.00,${id(8)},Compra no débito - Nada`,
    `10/12/2026,-9.00,${id(9)},Compra no débito - Amanhã`,
    `06/12/2026,-120.00,${id(10)},Pagamento de boleto efetuado - Escola Exemplo`,
    `06/12/2026,-32.00,${id(11)},Compra no débito via NuPay - Uber Exemplo`,
  ))
  const de = (n: number, s: 's' | 'e') => linhas.find((l) => l.id === `extrato:nuconta:${id(n)}:${s}`)!
  it('cada tipo com o estado e o motivo da tabela', () => {
    expect(de(1, 'e')).toMatchObject({ nunca: 'parte de um Pix no crédito' })
    expect(abaDe(de(1, 'e'))).toBe('fora')
    expect(de(1, 's')).toMatchObject({ marcada: true, descricao: 'Pix para Fulano de Tal', pix: true })
    expect(de(2, 's')).toMatchObject({ marcada: false, motivo: 'aplicação na caixinha' })
    expect(de(3, 'e')).toMatchObject({ destino: 'ignorar', motivo: 'resgate da caixinha' })
    expect(de(4, 's')).toMatchObject({ marcada: false, categoria: 'Outros', descricao: 'Fatura do cartão Nubank', fatura: true, motivo: 'fatura do cartão: marque só se você não lançou as compras' })
    expect(de(5, 'e')).toMatchObject({ destino: 'ignorar', motivo: 'estorno: desmarque também a compra, se ela estiver aqui' })
    expect(de(6, 'e')).toMatchObject({ destino: null, tipoEntrada: 'reembolso', descricao: 'Pix de Fulano de Tal' })
    expect(abaDe(de(6, 'e'))).toBe('entradas')
    expect(de(7, 's')).toMatchObject({ marcada: true, categoria: 'Mercado', descricao: 'Mercado Exemplo' })
    expect(de(8, 's')).toMatchObject({ nunca: 'valor zero', marcada: false })
    expect(de(9, 's')).toMatchObject({ nunca: 'data futura' })
    expect(de(10, 's')).toMatchObject({ descricao: 'Boleto Escola Exemplo' })
    expect(de(11, 's')).toMatchObject({ descricao: 'Uber Exemplo (NuPay)', categoria: 'Transporte' })
  })
  it('sem a fatura do cartão, o aviso aparece', () => {
    expect(montarPrevia([ok(ler(csv(`03/12/2026,-850.00,${id(4)},Pagamento de fatura`)))], ctx()).avisoFatura).toBe(true)
  })
  it('sem orçamento, as entradas ficam fora com o motivo (CA436)', () => {
    const l = previa(csv(`04/12/2026,150.00,${id(6)},Transferência recebida pelo Pix - Fulano de Tal`), ctx({ bolso: null }))[0]
    expect(l).toMatchObject({ nunca: 'entradas extras precisam do orçamento importado' })
  })
})

describe('descrição limpa, contraparte e categoria (RN372, RN374, CA402, CA407, CA408)', () => {
  it('tira documento, agência e conta; a impressão é de 16 hexadecimais', () => {
    const r = limparDescricao('Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-•• - BANCO EXEMPLO (0000) Agência: 1 Conta: 0000-0', CHAVE)
    expect(r.texto).toBe('Pix para Fulano de Tal')
    expect(r.impressao).toMatch(/^[0-9a-f]{16}$/)
    expect(r.texto).not.toContain('Agência')
  })
  it('a impressão é HMAC com a chave do Bolso: outra chave dá outra impressão, e não é o SHA-256 sem sal do nome', () => {
    const desc = 'Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-••'
    const a = limparDescricao(desc, CHAVE).impressao!
    expect(limparDescricao(desc, CHAVE).impressao).toBe(a)
    expect(limparDescricao(desc, '1e'.repeat(32)).impressao).not.toBe(a)
    expect(a).not.toBe(sha256Hex('fulano de tal •••.000.000-••').slice(0, 16))
    expect(novaChaveExtrato()).toMatch(/^[0-9a-f]{64}$/)
    expect(novaChaveExtrato()).not.toBe(novaChaveExtrato())
  })
  it('o plano grava a chave junto das impressões', () => {
    const texto = csv(`01/12/2026,-10.00,${id(1)},Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-••`)
    const linhas = previa(texto)
    const plano = planoDaPrevia(linhas, [], { bolso, ignorados: new Set(), contasProprias: new Set([linhas[0].impressao!]), fontesSalario: new Set(), chave: CHAVE, agoraIso: '2026-12-09T12:00:00.000Z', novoId: () => 'x' })
    expect(plano.extrato).toMatchObject({ contas_proprias: [linhas[0].impressao], chave: CHAVE, atualizado_em: '2026-12-09T12:00:00.000Z' })
  })
  it('categoria pelas palavras e pelo gasto anterior com a mesma descrição', () => {
    expect(previa(csv(`05/12/2026,-20.00,${id(1)},Compra no débito - Uber Exemplo`))[0].categoria).toBe('Transporte')
    const antes = gasto('g1', '2026-11-05', 'Lazer', 1000, 'Pix para Fulano de Tal')
    expect(previa(csv(`05/12/2026,-20.00,${id(1)},Transferência enviada pelo Pix - Fulano de Tal`), ctx({ expenses: [antes] }))[0].categoria).toBe('Lazer')
  })
  it('"É conta minha": as linhas da mesma contraparte vão para "entre suas contas"', () => {
    const texto = csv(...[1, 2, 3].map((n) => `0${n}/12/2026,-10.00,${id(n)},Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-••`))
    const imp = previa(texto)[0].impressao!
    const depois = previa(texto, ctx({ contasProprias: new Set([imp]) }))
    expect(depois.every((l) => !l.marcada && l.motivo === 'entre suas contas')).toBe(true)
  })
  it('trocar a categoria de uma muda as outras iguais, menos a que o usuário já trocou', () => {
    const texto = csv(...[1, 2, 3, 4, 5, 6].map((n) => `0${n}/12/2026,-${n}0.00,${id(n)},Transferência enviada pelo Pix - Fulano de Tal`))
    const base = previa(texto)
    const antes = { [base[5].id]: { categoria: 'Saúde', trocada: true } }
    const r = trocarCategoria(comAjustes(base, antes), antes, base[0].id, 'Lazer')
    const ajustes = r.ajustes
    expect(r.outras).toBe(4)
    expect(comAjustes(base, ajustes).map((l) => l.categoria)).toEqual(['Lazer', 'Lazer', 'Lazer', 'Lazer', 'Lazer', 'Saúde'])
  })
})

describe('repetidos e já no app (RN375, RN376, CA409, CA410, CA411)', () => {
  const mao = gasto('mao-1', '2026-12-05', 'Mercado', 4590, 'Mercado')
  const linha = (d: string) => previa(csv(`${d}/12/2026,-45.90,${id(1)},Compra no débito - Mercado Exemplo`), ctx({ expenses: [mao] }))[0]
  it('mesmo valor no dia anterior, no mesmo dia ou no dia seguinte: desmarcada', () => {
    expect(linha('05')).toMatchObject({ marcada: false, motivo: 'parece o gasto "Mercado" de 05/12 (R$ 45,90)' })
    expect(linha('04')).toMatchObject({ marcada: false, motivo: 'parece o gasto "Mercado" de 05/12 (R$ 45,90)' })
    expect(linha('06').marcada).toBe(false)
    expect(linha('07').marcada).toBe(true)
    expect(linha('03').marcada).toBe(true)
  })
  it('cada gasto à mão consome uma linha só: dois iguais no mesmo dia casam com duas linhas, a terceira fica marcada', () => {
    const outro = gasto('mao-2', '2026-12-05', 'Mercado', 4590, 'Mercado')
    const texto = csv(...[1, 2, 3].map((n) => `05/12/2026,-45.90,${id(n)},Compra no débito - Mercado Exemplo`))
    expect(previa(texto, ctx({ expenses: [mao, outro] })).map((l) => l.marcada)).toEqual([false, false, true])
    expect(previa(texto, ctx({ expenses: [mao] })).map((l) => l.marcada)).toEqual([false, true, true])
  })
  it('boleto do mesmo valor do fixo, na mesma categoria: desmarcado', () => {
    const fixo = gasto('fixo:2026-12:aluguel', '2026-12-05', 'Moradia', 100000, 'Aluguel')
    const l = previa(csv(`05/12/2026,-1000.00,${id(2)},Pagamento de boleto efetuado - Aluguel Imobiliária Exemplo`), ctx({ expenses: [fixo] }))[0]
    expect(l.categoria).toBe('Moradia')
    expect(l).toMatchObject({ marcada: false, motivo: 'parece o gasto "Aluguel" de 05/12 (R$ 1.000,00)' })
  })
  it('reimportar: tudo em "Já no app" e nada novo para gravar', () => {
    const texto = csv(`05/12/2026,-45.90,${id(1)},Compra no débito - Mercado Exemplo`)
    const ja = gasto(`extrato:nuconta:${id(1)}:s`, '2026-12-05', 'Lazer', 4590, 'Mercado Exemplo')
    const l = previa(texto, ctx({ expenses: [ja] }))
    expect(l.map(abaDe)).toEqual(['ja'])
    expect(textoDoBotao(totaisDaPrevia(l))).toBe('Nada para importar')
  })
  it('deixada de fora antes: vem desmarcada; marcar de novo tira da lista', () => {
    const texto = csv(`05/12/2026,-45.90,${id(1)},Compra no débito - Mercado Exemplo`)
    const ig = new Set([`extrato:nuconta:${id(1)}:s`])
    const l = previa(texto, ctx({ ignorados: ig }))
    expect(l[0]).toMatchObject({ marcada: false, motivo: 'você deixou de fora antes' })
    const marcadas = comAjustes(l, { [l[0].id]: { marcada: true } })
    const plano = planoDaPrevia(marcadas, [], { bolso, ignorados: ig, contasProprias: new Set(), fontesSalario: new Set(), chave: CHAVE, agoraIso: '', novoId: () => 'x' })
    expect(plano.reativar).toEqual([l[0].id])
    expect(juntarIgnorados([...ig], plano.ignorar, plano.reativar)).toEqual([])
  })
})

describe('plano e textos (RN377, RN378, RN392, CA413, CA432)', () => {
  const texto = csv(
    `05/12/2026,-45.90,${id(1)},Compra no débito - Mercado Exemplo`,
    `06/12/2026,-200.00,${id(2)},Transferência enviada pelo Pix - Fulano de Tal - •••.000.000-••`,
    `07/12/2026,4000.00,${id(3)},Transferência Recebida - Empresa Exemplo - 00.000.000/0001-00`,
    `07/12/2026,150.00,${id(4)},Reembolso recebido pelo Pix - Ciclano Exemplo`,
    `08/12/2026,-500.00,${id(5)},Aplicação RDB`,
  )
  const a = ok(ler(texto))
  const base = montarPrevia([a], ctx()).linhas
  const ajustes = {
    [base[1].id]: { emprestei: true, quem: 'Irmão' },
    [base[3].id]: { destino: 'extra' as const },
  }
  const linhas = comAjustes(base, ajustes)
  it('rodapé com totais e entradas sem destino', () => {
    const t = totaisDaPrevia(linhas)
    expect(t).toMatchObject({ gastos: 1, entradas: 1, emprestimos: 1, saem: 4590, entram: 15000, semDestino: 1 })
    expect(textoDoBotao(t)).toBe('Importar 1 gasto, 1 entrada e 1 empréstimo')
  })
  it('"Emprestei" vira me devem e o id vai para os deixados de fora; a entrada vira entrada extra', () => {
    let n = 0
    const plano = planoDaPrevia(linhas, [a], { bolso, ignorados: new Set(), contasProprias: new Set(), fontesSalario: new Set(), chave: CHAVE, agoraIso: '2026-12-09T12:00:00.000Z', novoId: () => `id-${++n}` })
    expect(plano.gastos.map((g) => [g.id, g.category, g.note, g.checkin_id])).toEqual([[base[0].id, 'Mercado', 'Mercado Exemplo', null]])
    expect(plano.meDevem).toEqual([{ id: 'id-1', quem: 'Irmão', valor_cents: 20000, desde: '2026-12-06', nota: null, atualizado_em: '2026-12-09T12:00:00.000Z' }])
    expect(plano.entradas.map((e) => [e.id, e.tipo, e.valor_cents, e.descricao])).toEqual([[base[3].id, 'reembolso', 15000, 'Pix de Ciclano Exemplo']])
    expect(plano.ignorar).toEqual([base[1].id, base[4].id])
    // nada do documento da contraparte é gravado
    expect(JSON.stringify(plano)).not.toMatch(/\/0001|•|Agência/)
  })
  it('mensagem com as partes zeradas fora', () => {
    expect(mensagemDaImportacao(120, 6)).toBe('Importei 120 gastos e 6 entradas extras.')
    expect(mensagemDaImportacao(3, 0)).toBe('Importei 3 gastos.')
  })
})

describe('períodos e mês parcial (RN378, RN379)', () => {
  it('períodos que se tocam viram um só', () => {
    expect(juntarPeriodos([
      { fonte: 'conta', de: '2026-07-01', ate: '2026-07-19' }, { fonte: 'conta', de: '2026-06-01', ate: '2026-06-30' }, { fonte: 'conta', de: '2026-03-01', ate: '2026-03-31' },
    ])).toEqual([{ fonte: 'conta', de: '2026-03-01', ate: '2026-03-31' }, { fonte: 'conta', de: '2026-06-01', ate: '2026-07-19' }])
  })
  it('mês coberto em parte', () => {
    const p = [{ fonte: 'conta' as const, de: '2026-07-01', ate: '2026-07-19' }]
    expect(avisoDoMes(p, '2026-07', HOJE)).toBe('Extrato importado até 19/07. O que veio depois não está aqui.')
    expect(avisoDoMes([{ fonte: 'conta', de: '2026-03-05', ate: '2026-03-31' }], '2026-03', HOJE)).toBe('Extrato importado a partir de 05/03. O que veio antes não está aqui.')
    expect(avisoDoMes([{ fonte: 'conta', de: '2026-11-01', ate: '2026-11-30' }], '2026-11', HOJE)).toBeNull()
    expect(avisoDoMes(p, '2026-05', HOJE)).toBeNull()
  })
})

describe('decisões explícitas: fatura, Pix alto, conta pelo nome e salário sugerido (RN371)', () => {
  const pix = (n: number, valor: string, nome = 'Fulano de Tal') => `05/12/2026,-${valor},${id(n)},Transferência enviada pelo Pix - ${nome} - •••.000.000-••`
  const entrada = (n: number, valor: string) => `07/12/2026,${valor},${id(n)},Transferência Recebida - Empresa Exemplo - 00.000.000/0001-00`
  it('Pix de 30% da renda ou mais vem desmarcado, com "É conta minha" e "Emprestei"; o menor vem marcado', () => {
    const [alto, menor] = previa(csv(pix(1, '900.00'), pix(2, '899.99')))
    expect(alto).toMatchObject({ marcada: false, motivo: 'valor alto: confirme se é gasto', pix: true })
    expect(abaDe(alto)).toBe('fora')
    expect(menor).toMatchObject({ marcada: true, motivo: '' })
  })
  it('sem orçamento ou com renda zero: Pix alto e salário não se aplicam e nada quebra; a fatura continua desmarcada', () => {
    const texto = csv(pix(1, '2800.00'), entrada(2, '3000.00'), `03/12/2026,-650.00,${id(3)},Pagamento de fatura`)
    for (const b of [null, { ...bolso, renda_mensal_cents: 0 }]) {
      const [p, e, f] = previa(texto, ctx({ bolso: b }))
      expect(p.marcada).toBe(true)
      expect(e.destino === 'salario').toBe(false)
      expect(f).toMatchObject({ marcada: false, fatura: true })
    }
  })
  it('Pix para alguém com o nome completo do usuário vem desmarcado; com um nome só, não', () => {
    const texto = csv(pix(1, '50.00', 'Ána Exemplo'))
    expect(previa(texto, ctx({ nomeUsuario: 'Ana  Exemplo' }))[0]).toMatchObject({ marcada: false, motivo: 'parece uma conta sua: marque só se for gasto' })
    expect(previa(texto, ctx({ nomeUsuario: 'Ana' }))[0].marcada).toBe(true)
    expect(previa(texto, ctx())[0].marcada).toBe(true)
  })
  it('entrada entre 90% e 110% da renda (inclusive) vem como Salário sugerido; fora da faixa, sem destino', () => {
    const l = previa(csv(entrada(1, '2700.00'), entrada(2, '3300.00'), entrada(3, '2699.99'), entrada(4, '3300.01')))
    expect(l.map((x) => x.destino)).toEqual(['salario', 'salario', null, null])
    expect(l[0]).toMatchObject({ motivo: 'parece o seu salário: já está na renda' })
    expect(abaDe(l[0])).toBe('fora')
    // a sugestão não grava a fonte: só a escolha feita na tela grava
    const plano = planoDaPrevia(l, [], { bolso, ignorados: new Set(), contasProprias: new Set(), fontesSalario: new Set(), chave: CHAVE, agoraIso: '', novoId: () => 'x' })
    expect(plano.extrato.fontes_salario).toEqual([])
    expect(plano.ignorar).toEqual([])
  })
})

describe('resumo antes de importar', () => {
  const texto = csv(
    `03/12/2026,-200.00,${id(1)},Compra no débito - Loja Exemplo`,
    `20/11/2026,-50.00,${id(2)},Compra no débito - Padaria Exemplo`,
    `04/12/2026,100.00,${id(3)},Reembolso recebido pelo Pix - Ciclano Exemplo`,
    `04/12/2026,-500.00,${id(4)},Aplicação RDB`,
  )
  const base = previa(texto)
  const linhas = comAjustes(base, { [base[2].id]: { destino: 'extra' } })
  it('por mês afetado: o que soma aos gastos, o total de hoje e as entradas', () => {
    const hoje = [gasto('g1', '2026-12-01', 'Mercado', 100000, 'Mercado'), gasto('g2', '2026-10-01', 'Mercado', 7000, null)]
    expect(resumoDaImportacao(linhas, hoje, 300000)).toEqual([
      { mes: '2026-11', somaGastos: 5000, gastosHoje: 0, somaEntradas: 0, depois: 5000, passaDaRenda: false },
      { mes: '2026-12', somaGastos: 20000, gastosHoje: 100000, somaEntradas: 10000, depois: 120000, passaDaRenda: false },
    ])
  })
  it('alerta quando os gastos do mês depois da importação passam da renda; sem renda, nunca', () => {
    const hoje = [gasto('g1', '2026-12-01', 'Mercado', 290000, 'Mercado')]
    expect(resumoDaImportacao(linhas, hoje, 300000).find((m) => m.mes === '2026-12')).toMatchObject({ depois: 310000, passaDaRenda: true })
    expect(resumoDaImportacao(linhas, hoje, 310000).find((m) => m.mes === '2026-12')?.passaDaRenda).toBe(false)
    expect(resumoDaImportacao(linhas, hoje, null).some((m) => m.passaDaRenda)).toBe(false)
    expect(resumoDaImportacao(linhas, hoje, 0).some((m) => m.passaDaRenda)).toBe(false)
  })
})
