import { useEffect, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { apagarGasto, desfazerGasto, editarGasto, type ResultadoAcaoGasto } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { CHAVES_ORCAMENTO, ehFixo, gastosDaChave, janelaDeGastos, listaDeGastos, validarGasto, type CamposGasto, type ChaveOrcamento } from '../dominio/bolso'
import { CATEGORIAS_GASTO } from '../dominio/config'
import { diaCurto, mudarMes, nomeMes } from '../dominio/datas'
import { reais, reaisDeCampo } from '../dominio/dinheiro'
import type { Expense } from '../dominio/tipos'

/** Linhas antes do "Ver todos" (RN289). */
const LINHAS = 30
const ERRO_SALVAR = 'Não consegui salvar. Tente de novo.'
const diaPorExtenso = (d: string) => `${+d.slice(8, 10)} de ${nomeMes(d)}`

interface Folha { gasto: Expense; aviso: string }

/**
 * "Gastos do mês" (RN289): lista do mês corrente ou do anterior; tocar numa linha abre a folha "Editar gasto".
 * Fixo automático do mês corrente abre o diálogo de fixo que já existe (`aoAbrirFixo`); o do mês passado é só leitura (RN290).
 * Com `filtro`, mostra só os gastos daquela chave do orçamento no mês corrente (Adendo 2, RN357), até `aoLimparFiltro`.
 */
export function GastosDoMes({ ctx, aoAbrirFixo, filtro = null, aoLimparFiltro }: {
  ctx: Ctx; aoAbrirFixo?: (e: Expense) => void; filtro?: ChaveOrcamento | null; aoLimparFiltro?: () => void
}) {
  const { dados, hoje } = ctx
  const [escolhido, setPassado] = useState(false)
  const [todos, setTodos] = useState(false)
  const [folha, setFolha] = useState<Folha | null>(null)
  const topo = useRef<HTMLParagraphElement>(null)
  const passado = escolhido && !filtro // o filtro vale para o mês corrente
  const mes = (passado ? mudarMes(hoje, -1) : hoje).slice(0, 7)
  const lista = filtro ? gastosDaChave(dados.expenses, filtro, mes) : listaDeGastos(dados.expenses, mes)
  const total = lista.reduce((s, e) => s + e.amount_cents, 0)
  const visiveis = todos ? lista : lista.slice(0, LINHAS)
  const fechar = () => setFolha(null)
  // categorias fora da lista que caem em Outros (RN357)
  const foraDaLista = filtro === 'outros' ? [...new Set(lista.map((e) => e.category).filter((c) => !(CATEGORIAS_GASTO as readonly string[]).includes(c)))] : []

  // ao filtrar, a lista aparece rolada até o cabeçalho, com o foco nele
  useEffect(() => {
    if (!filtro) return
    // espera a folha "De onde vem" fechar, que devolve o foco a quem a abriu
    const t = window.setTimeout(() => {
      topo.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
      topo.current?.focus({ preventScroll: true })
    }, 100)
    return () => window.clearTimeout(t)
  }, [filtro])

  function escolher(outro: boolean) {
    setPassado(outro)
    setTodos(false)
    if (filtro) aoLimparFiltro?.()
  }
  function tocar(e: Expense) {
    if (!ehFixo(e)) return setFolha({ gasto: e, aviso: '' })
    if (!passado && aoAbrirFixo) return aoAbrirFixo(e)
    ctx.avisar(passado ? 'Fixo de mês passado não pode ser alterado.' : 'Fixo automático não pode ser alterado por aqui.')
  }

  /** "Desfazer" do aviso (RN294): um nível só; não sobrescreve o que mudou depois da ação. */
  async function desfazer(antes: Expense | null, depois: Expense | null, feito: string) {
    try {
      const ok = await desfazerGasto(ctx.db, antes, depois)
      await ctx.recarregar()
      if (ok) ctx.avisar(feito)
      else ctx.avisar('Não deu para desfazer: este gasto mudou em outro aparelho.', 'erro')
    } catch {
      ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
    }
  }

  /** Destino de cada resultado de salvar ou apagar (RN296). Devolve o texto de erro que fica na folha, ou vazio. */
  async function concluir(r: ResultadoAcaoGasto, texto: string, desfeito: string): Promise<string> {
    if (r.estado === 'invalido') return 'Confira os campos.'
    if (r.estado === 'fora') return 'Este gasto saiu do período editável.'
    await ctx.recarregar()
    if (r.estado === 'mudou') {
      setFolha({ gasto: r.atual, aviso: 'Este gasto mudou em outro aparelho. Confira e salve de novo.' })
      return ''
    }
    fechar()
    if (r.estado === 'sumiu') ctx.avisar('Este gasto não existe mais.', 'erro')
    else ctx.avisarComAcao(texto, 'Desfazer', () => void desfazer(r.antes, r.depois, desfeito))
    return ''
  }

  return (
    <>
      <div className="h2lin gmes">
        <h2>Gastos do mês</h2>
        <div className="segctl" role="group" aria-label="Mês dos gastos">
          <button type="button" aria-pressed={!passado} onClick={() => escolher(false)}>Este mês</button>
          <button type="button" aria-pressed={passado} onClick={() => escolher(true)}>Mês passado</button>
        </div>
      </div>
      <section className="card gastos">
        {filtro ? (
          <div className="gtotal gfiltro">
            <p ref={topo} tabIndex={-1}>
              <span className="mut">{CHAVES_ORCAMENTO[filtro].nome} em {nomeMes(`${mes}-01`)}:</span> <b className="num">{reais(total)}</b>
              <span className="mut num"> · {lista.length} {lista.length === 1 ? 'gasto' : 'gastos'}</span>
            </p>
            {foraDaLista.length > 0 && <small className="mut">inclui categorias fora da lista: {foraDaLista.join(', ')}</small>}
            <button type="button" className="ghost" onClick={aoLimparFiltro}>Ver todos os gastos</button>
          </div>
        ) : (
          <p className="gtotal"><span className="mut">Total de {nomeMes(`${mes}-01`)}:</span> <b className="num">{reais(total)}</b></p>
        )}
        {lista.length === 0 && <p className="mut gvazio">{filtro ? 'Nenhum gasto desta categoria neste mês.' : 'Nenhum gasto lançado neste mês.'}</p>}
        {visiveis.map((e) => {
          const fixo = ehFixo(e)
          const titulo = e.note ?? e.category
          const acao = !fixo ? 'editar' : !passado && aoAbrirFixo ? 'automático, ajustar ou remover' : 'automático, só leitura'
          return (
            <button key={e.id} type="button" className="leg" onClick={() => tocar(e)}
              aria-label={`${titulo}, ${e.category}, ${diaPorExtenso(e.day)}, ${reais(e.amount_cents)}, ${acao}`}>
              <span className="nm">{titulo}{fixo && <span className="selo auto">Automático</span>}<br /><small className="mut">{e.category} · {diaCurto(e.day)}</small></span>
              <b className="num">{reais(e.amount_cents)}</b>
            </button>
          )
        })}
        {lista.length > visiveis.length && (
          <button type="button" className="ghost gtodos" onClick={() => setTodos(true)}>Ver todos ({lista.length})</button>
        )}
      </section>

      <Dialogo aberto={folha !== null} aoFechar={fechar} titulo="Editar gasto">
        {folha && <FormGasto key={`${folha.gasto.id}:${folha.gasto.updated_at}`} ctx={ctx} gasto={folha.gasto} aviso={folha.aviso} concluir={concluir} fechar={fechar} />}
      </Dialogo>
    </>
  )
}

/** Folha "Editar gasto" (RN291): valor, categoria, descrição e dia; "Salvar" só acende com mudança válida. */
function FormGasto({ ctx, gasto, aviso, concluir, fechar }: {
  ctx: Ctx; gasto: Expense; aviso: string; concluir: (r: ResultadoAcaoGasto, texto: string, desfeito: string) => Promise<string>; fechar: () => void
}) {
  const { hoje } = ctx
  const [c, setC] = useState<CamposGasto>({ valor: reaisDeCampo(gasto.amount_cents), categoria: gasto.category, descricao: gasto.note ?? '', dia: gasto.day })
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const ocupado = useRef(false) // toque duplo grava uma vez só (RN296)
  const janela = janelaDeGastos(hoje)
  const v = validarGasto(c, hoje, gasto.category)
  const erros = v.ok ? {} : v.erros
  const mudou = v.ok && (v.gasto.amount_cents !== gasto.amount_cents || v.gasto.category !== gasto.category || v.gasto.note !== gasto.note || v.gasto.day !== gasto.day)
  const antiga = !(CATEGORIAS_GASTO as readonly string[]).includes(gasto.category)
  const mudar = (parte: Partial<CamposGasto>) => {
    setC({ ...c, ...parte })
    setErro('')
  }

  async function executar(acao: () => Promise<ResultadoAcaoGasto>, texto: string, desfeito: string) {
    if (ocupado.current) return
    ocupado.current = true
    setSalvando(true)
    try {
      setErro(await concluir(await acao(), texto, desfeito))
    } catch {
      setErro(ERRO_SALVAR)
    } finally {
      ocupado.current = false
      setSalvando(false)
    }
  }

  return (
    <>
      {aviso && <p className="mudou" role="alert">{aviso}</p>}
      <div className="duo">
        <label className="fcampo">
          <span className="lb">Valor (R$)</span>
          <input className="fld num" inputMode="decimal" placeholder="Ex.: 25,90" value={c.valor} aria-invalid={erros.valor ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => mudar({ valor: e.target.value })} />
        </label>
        <label className="fcampo">
          <span className="lb">Dia</span>
          <input className="fld num" type="date" value={c.dia} min={janela.min} max={janela.max} aria-invalid={erros.dia ? true : undefined}
            onChange={(e) => mudar({ dia: e.target.value })} />
        </label>
      </div>
      {erros.valor && <p className="err" role="alert">{erros.valor}</p>}
      {erros.dia && <p className="err" role="alert">{erros.dia}</p>}
      <label className="fcampo">
        <span className="lb">Categoria</span>
        <select className="fld" value={c.categoria} aria-invalid={erros.categoria ? true : undefined} onChange={(e) => mudar({ categoria: e.target.value })}>
          {antiga && <option value={gasto.category}>{gasto.category}</option>}
          {CATEGORIAS_GASTO.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>
      {erros.categoria && <p className="err" role="alert">{erros.categoria}</p>}
      <label className="fcampo">
        <span className="lb">Descrição (opcional)</span>
        <input className="fld" value={c.descricao} placeholder={c.categoria} enterKeyHint="done" aria-invalid={erros.descricao ? true : undefined}
          onChange={(e) => mudar({ descricao: e.target.value })} />
      </label>
      {erros.descricao && <p className="err" role="alert">{erros.descricao}</p>}
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando || !mudou}
          onClick={() => void executar(() => editarGasto(ctx.db, gasto, c, hoje), 'Gasto atualizado.', 'Edição desfeita.')}>
          {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />Salvar</>}
        </button>
        <div className="duo">
          <button type="button" className="btn2 danger" disabled={salvando}
            onClick={() => void executar(() => apagarGasto(ctx.db, gasto, hoje), 'Gasto apagado.', 'Gasto de volta.')}><Icone nome="x" />Apagar</button>
          <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        </div>
      </div>
    </>
  )
}
