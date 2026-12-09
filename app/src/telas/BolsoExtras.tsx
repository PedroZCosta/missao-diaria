import { useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import {
  apagarEntrada, apagarMeDevem, desfazerEntrada, desfazerMeDevem, receberMeDevem, salvarEntrada, salvarMeDevem, vincularItem,
  type ResultadoEntrada, type ResultadoMeDevem,
} from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import {
  AVISO_ENTRADA_IGUAL, contribuicao, custoMensal, entradaIgual, entradasDe, entradasParaPagar, ERRO_LIMITE_ENTRADAS, ERRO_LIMITE_ME_DEVEM, estadoMeDevem, gastosParecidos,
  itemPagavel, itensQueVoltaram, janelaDeEntradas, LIMITES_EXTRAS, listaDeGastos, meDevemDe, TIPOS_DA_TELA, TIPOS_ENTRADA, validarEntrada, validarMeDevem, validarRecebi,
  vinculoDoItem, type Bolso, type CamposEntrada, type CamposMeDevem, type EntradaExtra, type ItemBolso, type MeDevem, type ResumoBolso, type TipoEntrada,
} from '../dominio/bolso'
import { dataCompleta, diaCurto, mudarMes, nomeMes, somarDias } from '../dominio/datas'
import { reais, reaisDeCampo } from '../dominio/dinheiro'

const ERRO_SALVAR = 'Não consegui salvar. Tente de novo.'
const MUDOU_ENTRADA = 'Esta entrada mudou em outro aparelho. Confira e salve de novo.'
const SEM_ORCAMENTO = 'Importe seu orçamento em Ajustes para usar.'

/** RN396: sem orçamento, as seções aparecem só com o convite. */
export function SemOrcamentoExtras({ titulo }: { titulo: string }) {
  return (
    <>
      <h2>{titulo}</h2>
      <section className="card"><p className="mut">{SEM_ORCAMENTO}</p></section>
    </>
  )
}

const listaE = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`)

/** Texto curto da linha da entrada: dia, tipo, "entra dia 20", "paga Tatuagem" e o que falta (RN382, RN386). */
function resumoDaEntrada(b: Bolso, e: EntradaExtra, ctx: Ctx): { detalhe: string; falta: number } {
  const c = contribuicao(b, e, ctx.dados.expenses, ctx.hoje)
  const partes = [diaCurto(e.dia), TIPOS_ENTRADA[e.tipo]]
  if (e.dia > ctx.hoje) partes.push(e.dia.slice(0, 7) === ctx.hoje.slice(0, 7) ? `entra dia ${+e.dia.slice(8)}` : `entra em ${diaCurto(e.dia)}`)
  if (c.vinculos.length) partes.push(`paga ${listaE(c.vinculos.map((v) => v.nome))}`)
  return { detalhe: partes.join(' · '), falta: Math.max(0, -c.livre) }
}

type FolhaEntrada =
  | { tipo: 'entrada'; entrada: EntradaExtra | null; aviso: string }
  | { tipo: 'pagar'; item: ItemBolso | null; entrada: EntradaExtra | null }

/** Seção "Entradas extras" do mês corrente (RN382): total, lista, próximas e "Nova entrada". */
export function SecaoEntradas({ ctx, bolso, r }: { ctx: Ctx; bolso: Bolso; r: ResumoBolso }) {
  const { hoje } = ctx
  const [folha, setFolha] = useState<FolhaEntrada | null>(null)
  const fechar = () => setFolha(null)
  const todas = entradasDe(bolso)
  const doMes = r.extras.contribuicoes.map((c) => c.entrada)
  const proximas = todas.filter((e) => e.dia.slice(0, 7) > hoje.slice(0, 7)).sort((a, b) => a.dia.localeCompare(b.dia))
  const total = doMes.reduce((s, e) => s + e.valor_cents, 0)
  const voltaram = itensQueVoltaram(bolso, hoje)
  const nova = () => (todas.length >= LIMITES_EXTRAS.entradas ? ctx.avisar(ERRO_LIMITE_ENTRADAS, 'erro') : setFolha({ tipo: 'entrada', entrada: null, aviso: '' }))

  const linha = (e: EntradaExtra) => {
    const { detalhe, falta } = resumoDaEntrada(bolso, e, ctx)
    return (
      <button key={e.id} type="button" className="leg" onClick={() => setFolha({ tipo: 'entrada', entrada: e, aviso: '' })}
        aria-label={`${e.descricao}, ${detalhe}, ${reais(e.valor_cents)}${falta ? `, não cobre tudo, faltam ${reais(falta)}` : ''}. Editar`}>
        <span className="nm">{e.descricao}<br /><small className="mut">{detalhe}</small>
          {falta > 0 && <><br /><small className="over">{e.descricao} não cobre tudo: faltam {reais(falta)}.</small></>}</span>
        <b className="num">+ {reais(e.valor_cents)}</b>
      </button>
    )
  }

  return (
    <>
      <div className="h2lin">
        <h2>Entradas extras</h2>
        <button type="button" className="ghost nova" onClick={nova}><Icone nome="plus" />Nova entrada</button>
      </div>
      <section className="card gastos">
        {voltaram.map((nome) => (
          <p key={nome} className="banner" role="status" style={{ margin: '8px 0' }}>
            <Icone nome="alert" /><span>{nome} voltou ao plano de {nomeMes(hoje)}. Se já foi paga, desative o item no arquivo de orçamento.</span>
          </p>
        ))}
        {doMes.length === 0 ? (
          <p className="mut gvazio">Nenhuma entrada extra neste mês. Férias, 13º, venda ou Pix recebido entram aqui.</p>
        ) : (
          <>
            <p className="gtotal"><span className="mut">Entradas de {nomeMes(hoje)}:</span> <b className="num">{reais(total)}</b>
              <span className="mut num"> · {doMes.length} {doMes.length === 1 ? 'entrada' : 'entradas'}</span></p>
            {doMes.map(linha)}
          </>
        )}
        {proximas.length > 0 && <p className="grupo-fixos"><span className="sp">Próximas ({proximas.length})</span><b className="num">{reais(proximas.reduce((s, e) => s + e.valor_cents, 0))}</b></p>}
        {proximas.map(linha)}
      </section>

      <Dialogo aberto={folha !== null} aoFechar={fechar} titulo={folha?.tipo === 'pagar' ? 'Pagar com uma entrada' : folha?.entrada ? 'Editar entrada' : 'Nova entrada'}>
        {folha?.tipo === 'entrada' && <FormEntrada key={folha.entrada ? `${folha.entrada.id}:${folha.entrada.atualizado_em}` : 'nova'} ctx={ctx} bolso={bolso}
          entrada={folha.entrada} aviso={folha.aviso} mudar={setFolha} fechar={fechar} />}
        {folha?.tipo === 'pagar' && <FormPagar ctx={ctx} bolso={bolso} item={folha.item} entrada={folha.entrada} fechar={fechar} />}
      </Dialogo>
    </>
  )
}

/** Folha "Nova entrada" e "Editar entrada" (RN381, RN384). */
function FormEntrada({ ctx, bolso, entrada, aviso, mudar, fechar }: {
  ctx: Ctx; bolso: Bolso; entrada: EntradaExtra | null; aviso: string; mudar: (f: FolhaEntrada) => void; fechar: () => void
}) {
  const { hoje } = ctx
  const [c, setC] = useState<CamposEntrada>(entrada
    ? { valor: reaisDeCampo(entrada.valor_cents), descricao: entrada.descricao, tipo: entrada.tipo, dia: entrada.dia }
    : { valor: '', descricao: '', tipo: 'ferias', dia: hoje })
  const [erros, setErros] = useState<Partial<Record<keyof CamposEntrada, string>>>({})
  const [erro, setErro] = useState('')
  const [igualOk, setIgualOk] = useState(false)
  const [confirmarApagar, setConfirmarApagar] = useState(false)
  const ocupado = useRef(false)
  const [salvando, setSalvando] = useState(false)
  const janela = janelaDeEntradas(hoje)
  const v = validarEntrada(c, hoje, entrada?.tipo)
  const repetida = v.ok && entradaIgual(entradasDe(bolso), v.entrada, entrada?.id)
  const mudarCampo = (p: Partial<CamposEntrada>) => {
    setC({ ...c, ...p })
    setErros({})
    setErro('')
    setIgualOk(false)
  }
  const nomesPagos = entrada ? entrada.paga.map((p) => bolso.itens.find((it) => it.id === p.item_id)?.nome ?? p.item_id) : []

  async function executar(acao: () => Promise<ResultadoEntrada>, texto: string, desfeito: string) {
    if (ocupado.current) return
    ocupado.current = true
    setSalvando(true)
    try {
      const r = await acao()
      if (r.estado === 'invalido') return setErros(r.erros)
      if (r.estado === 'limite') return setErro(ERRO_LIMITE_ENTRADAS)
      if (r.estado === 'sem_orcamento') return setErro(SEM_ORCAMENTO)
      await ctx.recarregar()
      if (r.estado === 'mudou') return mudar({ tipo: 'entrada', entrada: r.atual, aviso: MUDOU_ENTRADA })
      fechar()
      if (r.estado === 'sumiu') return ctx.avisar('Esta entrada não existe mais.', 'erro')
      ctx.avisarComAcao(texto, 'Desfazer', () => void desfazerEntrada(ctx.db, r.antes, r.depois).then(async (ok) => {
        await ctx.recarregar()
        ctx.avisar(ok ? desfeito : 'Não deu para desfazer: esta entrada mudou em outro aparelho.', ok ? 'ok' : 'erro')
      }, () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')))
    } catch {
      setErro(ERRO_SALVAR)
    } finally {
      ocupado.current = false
      setSalvando(false)
    }
  }
  function salvar() {
    if (!v.ok) return setErros(v.erros)
    if (repetida && !igualOk) return setIgualOk(true)
    void executar(() => salvarEntrada(ctx.db, c, entrada, hoje), entrada ? 'Entrada atualizada.' : 'Entrada salva.', entrada ? 'Edição desfeita.' : 'Entrada desfeita.')
  }
  function apagar() {
    if (!entrada) return
    // RN384: só a entrada que paga um item pede confirmação
    if (entrada.paga.length && !confirmarApagar) return setConfirmarApagar(true)
    void executar(() => apagarEntrada(ctx.db, entrada), 'Entrada apagada.', 'Entrada de volta.')
  }
  async function tirarPagoCom(itemId: string, mes: string) {
    if (!entrada) return
    try {
      const antes = await vincularItem(ctx.db, itemId, mes, null)
      await ctx.recarregar()
      fechar()
      ctx.avisarComAcao('Pago com tirado.', 'Desfazer', () => void vincularItem(ctx.db, itemId, mes, antes ?? null).then(() => ctx.recarregar()))
    } catch {
      setErro(ERRO_SALVAR)
    }
  }

  if (confirmarApagar && entrada) {
    return (
      <>
        <p>Esta entrada paga {listaE(nomesPagos)}. Ao apagar, {nomesPagos.length === 1 ? `a ${nomesPagos[0]} volta` : `${listaE(nomesPagos)} voltam`} para a conta da renda.</p>
        <div className="acoes">
          <button type="button" className="btn2 danger" disabled={salvando} onClick={apagar}>Apagar</button>
          <button type="button" className="btn2" onClick={() => setConfirmarApagar(false)}>Voltar</button>
        </div>
      </>
    )
  }
  const recebimento = entrada?.tipo === 'me_devem'
  return (
    <>
      {aviso && <p className="mudou" role="alert">{aviso}</p>}
      <div className="duo">
        <label className="fcampo">
          <span className="lb">Valor (R$)</span>
          <input className="fld num" inputMode="decimal" placeholder="Ex.: 2.000,00" value={c.valor} data-foco aria-invalid={erros.valor ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => mudarCampo({ valor: e.target.value })} />
        </label>
        <label className="fcampo">
          <span className="lb">Dia</span>
          <input className="fld num" type="date" value={c.dia} min={janela.min} max={janela.max} aria-invalid={erros.dia ? true : undefined}
            onChange={(e) => mudarCampo({ dia: e.target.value })} />
        </label>
      </div>
      {erros.valor && <p className="err" role="alert">{erros.valor}</p>}
      {erros.dia && <p className="err" role="alert">{erros.dia}</p>}
      <label className="fcampo">
        <span className="lb">Descrição</span>
        <input className="fld" value={c.descricao} placeholder="Ex.: Férias" maxLength={120} aria-invalid={erros.descricao ? true : undefined}
          onChange={(e) => mudarCampo({ descricao: e.target.value })} />
      </label>
      {erros.descricao && <p className="err" role="alert">{erros.descricao}</p>}
      <label className="fcampo">
        <span className="lb">Tipo</span>
        <select className="fld" value={c.tipo} disabled={recebimento} onChange={(e) => mudarCampo({ tipo: e.target.value as TipoEntrada })}>
          {recebimento && <option value="me_devem">{TIPOS_ENTRADA.me_devem}</option>}
          {TIPOS_DA_TELA.map((t) => <option key={t} value={t}>{TIPOS_ENTRADA[t]}</option>)}
        </select>
      </label>
      {erros.tipo && <p className="err" role="alert">{erros.tipo}</p>}
      {entrada && entrada.paga.length > 0 && (
        <div className="fcampo">
          <span className="lb">Paga</span>
          {entrada.paga.map((p, i) => (
            <div key={`${p.item_id}:${p.mes}`} className="leg">
              <span className="nm">{nomesPagos[i]}<br /><small className="mut">plano de {nomeMes(`${p.mes}-01`)}</small></span>
              <button type="button" className="ghost" onClick={() => void tirarPagoCom(p.item_id, p.mes)}>Tirar o pago com</button>
            </div>
          ))}
        </div>
      )}
      {igualOk && <p className="mudou" role="alert">{AVISO_ENTRADA_IGUAL} Toque em Salvar de novo para criar assim mesmo.</p>}
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando} onClick={salvar}>
          {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />Salvar</>}
        </button>
        {entrada && <button type="button" className="btn2" onClick={() => mudar({ tipo: 'pagar', item: null, entrada })}>Pagar um item do plano</button>}
        <div className="duo">
          {entrada && <button type="button" className="btn2 danger" disabled={salvando} onClick={apagar}><Icone nome="x" />Apagar</button>}
          <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        </div>
      </div>
    </>
  )
}

/**
 * "Pagar com uma entrada" (RN385): item do plano do mês e entrada, com os gastos do item. Abre pelo item (lista de itens da chave)
 * ou pela entrada ("Pagar um item do plano"); o que veio fixo não se escolhe.
 */
export function FormPagar({ ctx, bolso, item: itemFixo, entrada: entradaFixa, fechar }: {
  ctx: Ctx; bolso: Bolso; item: ItemBolso | null; entrada: EntradaExtra | null; fechar: () => void
}) {
  const { hoje, dados } = ctx
  const mes = hoje.slice(0, 7)
  const pagaveis = bolso.itens.filter(itemPagavel)
  const [itemId, setItemId] = useState(itemFixo?.id ?? pagaveis[0]?.id ?? '')
  const item = pagaveis.find((it) => it.id === itemId) ?? itemFixo
  const atual = item ? vinculoDoItem(bolso, item.id, mes) : null
  const opcoes = entradasParaPagar(bolso, hoje)
  const [entradaId, setEntradaId] = useState(entradaFixa?.id ?? atual?.entrada.id ?? opcoes[0]?.id ?? '')
  const [gastos, setGastos] = useState<string[]>(atual?.v.gastos ?? [])
  const [todos, setTodos] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  if (!item) return <><p className="mut">Nenhum item seu no plano deste mês.</p><div className="acoes"><button type="button" className="btn2" onClick={fechar}>Fechar</button></div></>
  if (!opcoes.length && !entradaFixa) {
    return <><p className="mut">Nenhuma entrada extra para pagar {item.nome}. Crie uma em Entradas extras.</p><div className="acoes"><button type="button" className="btn2" onClick={fechar}>Fechar</button></div></>
  }
  const parecidos = gastosParecidos(bolso, item, mes, dados.expenses)
  const outros = todos ? listaDeGastos(dados.expenses, mes).filter((e) => !parecidos.some((p) => p.id === e.id) && !e.id.startsWith('fixo:')) : []
  const marcar = (id: string, sim: boolean) => setGastos(sim ? [...gastos, id].slice(0, LIMITES_EXTRAS.gastosVinculo) : gastos.filter((g) => g !== id))
  const livre = (e: EntradaExtra) => contribuicao(bolso, e, dados.expenses, hoje).livre
  const rotulo = (e: EntradaExtra) => `${e.descricao}, ${diaCurto(e.dia)}, ${reais(e.valor_cents)} · livre ${reais(livre(e))}`
  const nomeDaEntrada = (opcoes.find((e) => e.id === entradaId) ?? entradaFixa)?.descricao ?? ''

  async function gravar(alvo: { entradaId: string; gastos: string[] } | null, texto: string) {
    if (salvando || !item) return
    setSalvando(true)
    try {
      const antes = await vincularItem(ctx.db, item.id, mes, alvo)
      if (antes === undefined) {
        setSalvando(false)
        return setErro('Esta entrada não existe mais.')
      }
      await ctx.recarregar()
      fechar()
      ctx.avisarComAcao(texto, 'Desfazer', () => void vincularItem(ctx.db, item.id, mes, antes).then(() => ctx.recarregar(), () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')))
    } catch {
      setSalvando(false)
      setErro(ERRO_SALVAR)
    }
  }
  const caixa = (e: { id: string; note: string | null; category: string; day: string; amount_cents: number }) => (
    <label key={e.id} className="leg marcar">
      <input type="checkbox" checked={gastos.includes(e.id)} onChange={(ev) => marcar(e.id, ev.target.checked)} />
      <span className="nm">{e.note ?? e.category}<br /><small className="mut">{e.category} · {diaCurto(e.day)}</small></span>
      <b className="num">{reais(e.amount_cents)}</b>
    </label>
  )

  return (
    <>
      {itemFixo ? <p><b>{item.nome}</b> · <span className="num">{reais(custoMensal(item.calculo))}</span> no plano de {nomeMes(hoje)}</p> : (
        <label className="fcampo">
          <span className="lb">Item do plano</span>
          <select className="fld" value={itemId} onChange={(e) => { setItemId(e.target.value); setGastos(vinculoDoItem(bolso, e.target.value, mes)?.v.gastos ?? []) }}>
            {pagaveis.map((it) => <option key={it.id} value={it.id}>{it.nome}, {reais(custoMensal(it.calculo))}</option>)}
          </select>
        </label>
      )}
      {entradaFixa ? <p className="mut">{rotulo(entradaFixa)}</p> : (
        <fieldset className="fcampo" style={{ border: 0, padding: 0 }}>
          <legend className="lb">Pagar com</legend>
          {opcoes.map((e) => (
            <label key={e.id} className="leg marcar">
              <input type="radio" name="entrada" checked={entradaId === e.id} onChange={() => setEntradaId(e.id)} />
              <span className="nm num">{rotulo(e)}</span>
            </label>
          ))}
        </fieldset>
      )}
      {parecidos.length > 0 && (
        <fieldset className="fcampo" style={{ border: 0, padding: 0 }}>
          <legend className="lb">Este gasto é a {item.nome}?</legend>
          {parecidos.map(caixa)}
        </fieldset>
      )}
      {!todos ? <button type="button" className="ghost" style={{ paddingLeft: 0 }} onClick={() => setTodos(true)}>Escolher gastos</button>
        : <fieldset className="fcampo" style={{ border: 0, padding: 0 }}><legend className="lb">Gastos de {nomeMes(hoje)} (até {LIMITES_EXTRAS.gastosVinculo})</legend>{outros.map(caixa)}</fieldset>}
      {item.lancamento === 'automatico' && <p className="help">O fixo automático de {item.nome} deste mês entra junto, sem marcar.</p>}
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando || !entradaId} onClick={() => void gravar({ entradaId, gastos }, `${item.nome} paga com ${nomeDaEntrada}.`)}>
          <Icone nome="check" />Salvar
        </button>
        {atual && <button type="button" className="btn2 danger" disabled={salvando} onClick={() => void gravar(null, 'Pago com tirado.')}>Tirar o pago com</button>}
        <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
      </div>
    </>
  )
}

type FolhaDevem = { tipo: 'editar'; m: MeDevem | null; aviso: string } | { tipo: 'recebi'; m: MeDevem }

/** Seção "Me devem" (RN390): total em aberto, lista com "Recebi" e os recebidos dos últimos 90 dias. Fora de toda conta. */
export function SecaoMeDevem({ ctx, bolso }: { ctx: Ctx; bolso: Bolso }) {
  const { hoje } = ctx
  const [folha, setFolha] = useState<FolhaDevem | null>(null)
  const fechar = () => setFolha(null)
  const entradas = entradasDe(bolso)
  const lista = meDevemDe(bolso).map((m) => ({ m, s: estadoMeDevem(m, entradas) }))
  const abertos = lista.filter((x) => !x.s.quitado)
  const recebidos = lista.filter((x) => x.s.quitado && (x.s.recebidoEm ?? '') >= somarDias(hoje, -90))
  const total = abertos.reduce((s, x) => s + x.s.falta, 0)
  const pessoas = new Set(abertos.map((x) => x.m.quem.toLowerCase())).size
  const adicionar = () => (lista.length >= LIMITES_EXTRAS.meDevem ? ctx.avisar(ERRO_LIMITE_ME_DEVEM, 'erro') : setFolha({ tipo: 'editar', m: null, aviso: '' }))

  return (
    <>
      <div className="h2lin">
        <h2>Me devem</h2>
        <button type="button" className="ghost nova" onClick={adicionar}><Icone nome="plus" />Adicionar</button>
      </div>
      <section className="card gastos">
        {abertos.length === 0 ? <p className="mut gvazio">Ninguém te deve nada anotado. Emprestou? Anote aqui.</p> : (
          <>
            <p className="gtotal"><span className="mut">Me devem</span> <b className="num">{reais(total)}</b>
              <span className="mut num"> · {pessoas} {pessoas === 1 ? 'pessoa' : 'pessoas'}</span></p>
            {abertos.map(({ m, s }) => (
              <div key={m.id} className="leg">
                <button type="button" className="nm" style={{ textAlign: 'left', minHeight: 44 }} onClick={() => setFolha({ tipo: 'editar', m, aviso: '' })}
                  aria-label={`${m.quem}, ${reais(s.falta)}, desde ${dataCompleta(m.desde)}. Editar`}>
                  {m.quem} · <span className="num">{reais(m.valor_cents)}</span><br />
                  <small className="mut">desde {dataCompleta(m.desde)}{s.recebido > 0 && ` · falta ${reais(s.falta)} de ${reais(m.valor_cents)}`}{m.nota && ` · ${m.nota}`}</small>
                </button>
                <button type="button" className="btn2" style={{ width: 'auto', minHeight: 44 }} onClick={() => setFolha({ tipo: 'recebi', m })} aria-label={`Recebi de ${m.quem}`}>Recebi</button>
              </div>
            ))}
          </>
        )}
        <p className="help">Não entra na sobra até você marcar Recebi.</p>
        {recebidos.length > 0 && (
          <details className="detalhes">
            <summary>Recebidos ({recebidos.length})</summary>
            {recebidos.map(({ m, s }) => (
              <button key={m.id} type="button" className="leg" onClick={() => setFolha({ tipo: 'editar', m, aviso: '' })}>
                <span className="nm">{m.quem}<br /><small className="mut">recebido em {diaCurto(s.recebidoEm ?? m.desde)}</small></span>
                <b className="num mut">{reais(m.valor_cents)}</b>
              </button>
            ))}
          </details>
        )}
      </section>
      <Dialogo aberto={folha !== null} aoFechar={fechar} titulo={folha?.tipo === 'recebi' ? `Recebi de ${folha.m.quem}` : folha?.m ? 'Editar' : 'Me devem'}>
        {folha?.tipo === 'editar' && <FormMeDevem key={folha.m ? `${folha.m.id}:${folha.m.atualizado_em}` : 'novo'} ctx={ctx} bolso={bolso} m={folha.m} aviso={folha.aviso}
          mudou={(atual) => setFolha({ tipo: 'editar', m: atual, aviso: 'Este registro mudou em outro aparelho. Confira e salve de novo.' })} fechar={fechar} />}
        {folha?.tipo === 'recebi' && <FormRecebi ctx={ctx} bolso={bolso} m={folha.m} fechar={fechar} />}
      </Dialogo>
    </>
  )
}

function FormMeDevem({ ctx, bolso, m, aviso, mudou, fechar }: { ctx: Ctx; bolso: Bolso; m: MeDevem | null; aviso: string; mudou: (atual: MeDevem) => void; fechar: () => void }) {
  const { hoje } = ctx
  const [c, setC] = useState<CamposMeDevem>(m ? { quem: m.quem, valor: reaisDeCampo(m.valor_cents), desde: m.desde, nota: m.nota ?? '' } : { quem: '', valor: '', desde: hoje, nota: '' })
  const [erros, setErros] = useState<Partial<Record<keyof CamposMeDevem, string>>>({})
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const recebido = m ? estadoMeDevem(m, entradasDe(bolso)).recebido : 0
  const mudar = (p: Partial<CamposMeDevem>) => {
    setC({ ...c, ...p })
    setErros({})
    setErro('')
  }
  async function executar(acao: () => Promise<ResultadoMeDevem>, texto: string) {
    if (salvando) return
    setSalvando(true)
    try {
      const r = await acao()
      if (r.estado === 'invalido') return setErros(r.erros)
      if (r.estado === 'limite') return setErro(ERRO_LIMITE_ME_DEVEM)
      if (r.estado === 'sem_orcamento') return setErro(SEM_ORCAMENTO)
      await ctx.recarregar()
      if (r.estado === 'mudou') return mudou(r.atual)
      fechar()
      if (r.estado === 'sumiu') return ctx.avisar('Este registro não existe mais.', 'erro')
      ctx.avisarComAcao(texto, 'Desfazer', () => void desfazerMeDevem(ctx.db, r.antes, r.depois, r.ligadas).then(async (ok) => {
        await ctx.recarregar()
        ctx.avisar(ok ? 'Desfeito.' : 'Não deu para desfazer: este registro mudou em outro aparelho.', ok ? 'ok' : 'erro')
      }, () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')))
    } catch {
      setErro(ERRO_SALVAR)
    } finally {
      setSalvando(false)
    }
  }
  function salvar() {
    const v = validarMeDevem(c, hoje, recebido)
    if (!v.ok) return setErros(v.erros)
    void executar(() => salvarMeDevem(ctx.db, c, m, hoje), m ? 'Atualizado.' : 'Anotado em Me devem.')
  }
  return (
    <>
      {aviso && <p className="mudou" role="alert">{aviso}</p>}
      <label className="fcampo">
        <span className="lb">Quem</span>
        <input className="fld" value={c.quem} placeholder="Ex.: Irmão" maxLength={60} data-foco aria-invalid={erros.quem ? true : undefined} onChange={(e) => mudar({ quem: e.target.value })} />
      </label>
      {erros.quem && <p className="err" role="alert">{erros.quem}</p>}
      <div className="duo">
        <label className="fcampo">
          <span className="lb">Quanto (R$)</span>
          <input className="fld num" inputMode="decimal" placeholder="Ex.: 200,00" value={c.valor} aria-invalid={erros.valor ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => mudar({ valor: e.target.value })} />
        </label>
        <label className="fcampo">
          <span className="lb">Desde</span>
          <input className="fld num" type="date" value={c.desde} min={mudarMes(hoje, -120)} max={hoje} aria-invalid={erros.desde ? true : undefined} onChange={(e) => mudar({ desde: e.target.value })} />
        </label>
      </div>
      {erros.valor && <p className="err" role="alert">{erros.valor}</p>}
      {erros.desde && <p className="err" role="alert">{erros.desde}</p>}
      <label className="fcampo">
        <span className="lb">Nota (opcional)</span>
        <input className="fld" value={c.nota} maxLength={120} aria-invalid={erros.nota ? true : undefined} onChange={(e) => mudar({ nota: e.target.value })} />
      </label>
      {erros.nota && <p className="err" role="alert">{erros.nota}</p>}
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando} onClick={salvar}><Icone nome="check" />Salvar</button>
        <div className="duo">
          {m && <button type="button" className="btn2 danger" disabled={salvando} onClick={() => void executar(() => apagarMeDevem(ctx.db, m), 'Apagado.')}><Icone nome="x" />Apagar</button>}
          <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        </div>
      </div>
    </>
  )
}

/** "Recebi de Irmão" (RN391): valor (padrão: o que falta) e dia (padrão: hoje). */
function FormRecebi({ ctx, bolso, m, fechar }: { ctx: Ctx; bolso: Bolso; m: MeDevem; fechar: () => void }) {
  const { hoje } = ctx
  const falta = estadoMeDevem(m, entradasDe(bolso)).falta
  const [valor, setValor] = useState(reaisDeCampo(falta))
  const [dia, setDia] = useState(hoje)
  const [erros, setErros] = useState<{ valor?: string; dia?: string }>({})
  const [salvando, setSalvando] = useState(false)
  async function salvar() {
    if (salvando) return
    const v = validarRecebi(valor, dia, m, falta, hoje)
    if (!v.ok) return setErros(v.erros)
    setSalvando(true)
    try {
      const r = await receberMeDevem(ctx.db, m, v.cents, v.dia)
      await ctx.recarregar()
      fechar()
      if (r.estado !== 'ok') return ctx.avisar(r.estado === 'limite' ? ERRO_LIMITE_ENTRADAS : 'Este registro não existe mais.', 'erro')
      ctx.avisarComAcao(`Recebido. Entrou ${reais(v.cents)} nas entradas extras.`, 'Desfazer',
        () => void desfazerEntrada(ctx.db, null, r.depois).then(() => ctx.recarregar(), () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')))
    } catch {
      setSalvando(false)
      ctx.avisar(ERRO_SALVAR, 'erro')
    }
  }
  return (
    <>
      <p className="mut">Falta {reais(falta)} de {reais(m.valor_cents)}, desde {dataCompleta(m.desde)}.</p>
      <div className="duo">
        <label className="fcampo">
          <span className="lb">Valor (R$)</span>
          <input className="fld num" inputMode="decimal" value={valor} data-foco aria-invalid={erros.valor ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => { setValor(e.target.value); setErros({}) }} />
        </label>
        <label className="fcampo">
          <span className="lb">Dia</span>
          <input className="fld num" type="date" value={dia} min={m.desde} max={hoje} aria-invalid={erros.dia ? true : undefined} onChange={(e) => { setDia(e.target.value); setErros({}) }} />
        </label>
      </div>
      {erros.valor && <p className="err" role="alert">{erros.valor}</p>}
      {erros.dia && <p className="err" role="alert">{erros.dia}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando} onClick={() => void salvar()}><Icone nome="check" />Recebi</button>
        <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
      </div>
    </>
  )
}
