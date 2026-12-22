import { useEffect, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { desfazerOrcamento, salvarOrcamento, type DesfazerOrcamento } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import {
  CHAVES, CHAVES_ORCAMENTO, custoMensal, ERRO_LIMITE_ITENS, ERRO_LIMITE_METAS, fixosDoMes, idFixo, itemEditavel, MAX_ITENS, MAX_METAS, validarItem, validarMeta,
  validarRenda, type Bolso, type CamposItem, type CamposMeta, type ChaveOrcamento, type ItemBolso, type MetaPoupanca,
} from '../dominio/bolso'
import { reais, reaisDeCampo } from '../dominio/dinheiro'

// Criar e editar o orçamento na tela, uma pergunta por vez (avaliação heurística, H7.1).
// Tudo fica num rascunho na memória até "Salvar orçamento"; os fixos do mês só entram ao salvar.

type Passo = { tipo: 'renda' } | { tipo: 'categoria'; chave: ChaveOrcamento } | { tipo: 'metas' } | { tipo: 'resumo' }
const PASSOS: Passo[] = [{ tipo: 'renda' }, ...CHAVES.map((chave): Passo => ({ tipo: 'categoria', chave })), { tipo: 'metas' }, { tipo: 'resumo' }]
const RESUMO = PASSOS.length - 1
const ERRO_SALVAR = 'Não consegui salvar. Tente de novo.'
const AVISO_MUDOU = 'O orçamento mudou em outro aparelho. Esta é a versão atual: confira e salve de novo.'
const META_VAZIA: CamposMeta = { nome: '', alvo: '', guardado: '0,00', mensal: '0,00' }

const nomeDoPasso = (p: Passo) => (p.tipo === 'renda' ? 'Renda' : p.tipo === 'categoria' ? CHAVES_ORCAMENTO[p.chave].nome : p.tipo === 'metas' ? 'Metas' : 'Resumo')
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`
const soma = (itens: ItemBolso[]) => itens.filter((it) => it.pago_por === 'eu' && it.ativo).reduce((s, it) => s + custoMensal(it.calculo), 0)

/** Botão "Criar orçamento" ou "Editar orçamento": abre a tela cheia com os passos. */
export function BotaoOrcamento({ ctx, classe = 'btn2' }: { ctx: Ctx; classe?: string }) {
  const temBolso = ctx.dados.config.bolso !== null
  // o título fica o da abertura, mesmo que o orçamento passe a existir no meio (salvo em outro aparelho)
  const [titulo, setTitulo] = useState<string | null>(null)
  return (
    <>
      <button type="button" className={classe} onClick={() => setTitulo(temBolso ? 'Editar orçamento' : 'Criar orçamento')}>
        <Icone nome={temBolso ? 'wallet' : 'plus'} />{temBolso ? 'Editar orçamento' : 'Criar orçamento'}
      </button>
      <Dialogo aberto={titulo !== null} aoFechar={() => setTitulo(null)} titulo={titulo ?? ''} idTitulo="dlg-orcamento">
        <Assistente ctx={ctx} fechar={() => setTitulo(null)} />
      </Dialogo>
    </>
  )
}

interface Rascunho { renda: string; itens: ItemBolso[]; metas: CamposMeta[] }
const rascunhoDe = (b: Bolso | null): Rascunho => ({ renda: b ? reaisDeCampo(b.renda_mensal_cents) : '', itens: b?.itens ?? [], metas: [] })

function Assistente({ ctx, fechar }: { ctx: Ctx; fechar: () => void }) {
  const { dados, hoje } = ctx
  const [original, setOriginal] = useState<Bolso | null>(dados.config.bolso)
  const [r, setR] = useState<Rascunho>(() => rascunhoDe(dados.config.bolso))
  // editar abre direto no resumo; criar começa pela renda
  const [passo, setPasso] = useState(original ? RESUMO : 0)
  const [viuResumo, setViuResumo] = useState(original !== null)
  const [aviso, setAviso] = useState('')
  const [erro, setErro] = useState('')
  const [tentouRenda, setTentouRenda] = useState(false)
  const [aberto, setAberto] = useState(false) // formulário de item ou meta aberto no passo
  const [salvando, setSalvando] = useState(false)
  const ocupado = useRef(false)
  const titulo = useRef<HTMLHeadingElement>(null)
  const primeira = useRef(true)

  // a cada passo, o foco vai para a pergunta (leitor de tela ouve onde está); na abertura, o Dialogo cuida do foco
  useEffect(() => {
    if (primeira.current) {
      primeira.current = false
      return
    }
    titulo.current?.focus()
  }, [passo])

  const p = PASSOS[passo]
  const renda = validarRenda(r.renda)
  const metasAtuais = original?.metas ?? []
  const mudar = (parte: Partial<Rascunho>) => {
    setR({ ...r, ...parte })
    setErro('')
  }
  function ir(n: number) {
    setErro('')
    setAberto(false)
    if (n === RESUMO) setViuResumo(true)
    setPasso(n)
  }
  function avancar() {
    if (aberto) return setErro('Termine o que está preenchendo: toque em Adicionar ou em Cancelar.')
    if (p.tipo === 'renda' && !renda.ok) {
      setTentouRenda(true)
      return
    }
    ir(viuResumo ? RESUMO : passo + 1)
  }

  async function salvar(soRenda = false) {
    if (ocupado.current) return
    if (!renda.ok) {
      setTentouRenda(true)
      return ir(0)
    }
    ocupado.current = true
    setSalvando(true)
    try {
      const res = await salvarOrcamento(ctx.db, renda.cents, soRenda ? [] : r.itens, original, hoje, soRenda ? [] : r.metas)
      if (res.estado === 'invalido') return setErro(res.erro)
      const d = await ctx.recarregar()
      if (res.estado === 'mudou') {
        // RN307 no orçamento: nunca grava por cima; mostra a versão atual para conferir
        const atual = d.config.bolso
        setOriginal(atual)
        setR(rascunhoDe(atual))
        setAviso(AVISO_MUDOU)
        return ir(RESUMO)
      }
      fechar()
      const fixos = res.fixos ? ` ${plural(res.fixos, 'conta do mês entrou', 'contas do mês entraram')} no Bolso.` : ''
      avisarComDesfazer(ctx, `${original ? 'Orçamento salvo.' : 'Orçamento criado.'}${fixos}`, res.desfazer, original ? 'Edição desfeita.' : 'Orçamento removido.')
    } catch {
      setErro(ERRO_SALVAR)
    } finally {
      ocupado.current = false
      setSalvando(false)
    }
  }

  const criando = original === null
  const vazio = !r.itens.length && !r.metas.length
  const mudouAlgo = original === null || !renda.ok || renda.cents !== original.renda_mensal_cents || JSON.stringify(r.itens) !== JSON.stringify(original.itens) || r.metas.length > 0

  let corpo
  if (p.tipo === 'renda') {
    corpo = (
      <>
        <h4 className="orc-perg" ref={titulo} tabIndex={-1}>Quanto entra por mês?</h4>
        <p className="help">Salário e o que mais entra todo mês. O que entra de vez em quando, como 13º, férias e vendas, vai depois em Entradas extras.</p>
        <label className="fcampo">
          <span className="lb">Renda mensal (R$)</span>
          <input className="fld num" inputMode="decimal" placeholder="Ex.: 3.500,00" value={r.renda} data-foco aria-invalid={tentouRenda && !renda.ok ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => mudar({ renda: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') avancar() }} />
        </label>
        {tentouRenda && !renda.ok && <p className="err" role="alert">{renda.erro}</p>}
        {criando && vazio && <p className="help">Só a renda já basta para começar: libera Entradas extras e Me devem. As contas e as metas você completa quando quiser.</p>}
      </>
    )
  } else if (p.tipo === 'categoria') {
    corpo = <PassoCategoria key={p.chave} ctx={ctx} chave={p.chave} itens={r.itens} original={original} titulo={titulo} aberto={aberto} setAberto={setAberto} mudar={(itens) => mudar({ itens })} />
  } else if (p.tipo === 'metas') {
    corpo = <PassoMetas metasAtuais={metasAtuais} novas={r.metas} titulo={titulo} aberto={aberto} setAberto={setAberto} mudar={(metas) => mudar({ metas })} />
  } else {
    corpo = <Resumo ctx={ctx} r={r} renda={renda.ok ? renda.cents : 0} metasAtuais={metasAtuais} aviso={aviso} titulo={titulo} ir={ir} />
  }

  const naRenda = p.tipo === 'renda'
  const pular = aberto ? false : p.tipo === 'categoria' ? !r.itens.some((it) => it.categoria === p.chave) : p.tipo === 'metas' ? !r.metas.length : false
  return (
    <div className="previa orc">
      <div className="orc-progresso">
        <p className="mut num">Passo {passo + 1} de {PASSOS.length} · {nomeDoPasso(p)}</p>
        <div className="bar fina" role="progressbar" aria-label="Progresso" aria-valuemin={1} aria-valuemax={PASSOS.length} aria-valuenow={passo + 1}>
          <i style={{ width: `${((passo + 1) / PASSOS.length) * 100}%` }} />
        </div>
      </div>
      <div className="previa-corpo">{corpo}</div>
      <div className="previa-rodape">
        {erro && <p className="err" role="alert">{erro}</p>}
        {p.tipo === 'resumo' ? (
          <div className="acoes">
            <button type="button" className="cta" disabled={salvando || !mudouAlgo} onClick={() => void salvar()}>
              {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />{criando ? 'Criar orçamento' : mudouAlgo ? 'Salvar orçamento' : 'Nada mudou'}</>}
            </button>
            <button type="button" className="btn2" onClick={fechar}>{mudouAlgo ? 'Cancelar' : 'Fechar'}</button>
          </div>
        ) : (
          <>
            {naRenda && criando && vazio && (
              <button type="button" className="btn2 orc-so" disabled={salvando} onClick={() => void salvar(true)}>
                {salvando ? <><span className="gira" />Salvando...</> : 'Salvar só a renda'}
              </button>
            )}
            <div className="orc-nav">
              <button type="button" className="btn2" onClick={() => (passo === 0 ? fechar() : ir(passo - 1))}>
                {passo === 0 ? 'Cancelar' : <><Icone nome="back" />Voltar</>}
              </button>
              <button type="button" className="cta" onClick={avancar}>{viuResumo ? 'Ver resumo' : pular ? 'Pular' : 'Continuar'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Aviso com "Desfazer" depois de salvar: um nível só; não desfaz se o orçamento mudou depois. */
function avisarComDesfazer(ctx: Ctx, texto: string, d: DesfazerOrcamento, desfeito: string) {
  ctx.avisarComAcao(texto, 'Desfazer', () => {
    desfazerOrcamento(ctx.db, d).then(async (ok) => {
      await ctx.recarregar()
      if (ok) ctx.avisar(desfeito)
      else ctx.avisar('Não deu para desfazer: o orçamento mudou depois.', 'erro')
    }).catch(() => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro'))
  })
}

type Titulo = React.RefObject<HTMLHeadingElement | null>
interface Formulario { aberto: boolean; setAberto: (v: boolean) => void }

/** Um passo por categoria: as contas que se repetem todo mês. Item com cálculo diferente de fixo fica só para leitura. */
function PassoCategoria({ ctx, chave, itens, original, titulo, aberto, setAberto, mudar }: Formulario & {
  ctx: Ctx; chave: ChaveOrcamento; itens: ItemBolso[]; original: Bolso | null; titulo: Titulo; mudar: (itens: ItemBolso[]) => void
}) {
  const [editando, setEditando] = useState<string | null>(null) // id do item na edição; nulo é item novo
  const nome = CHAVES_ORCAMENTO[chave].nome
  const daCategoria = itens.filter((it) => it.categoria === chave)
  const soLeitura = daCategoria.some((it) => !itemEditavel(it))
  const abrir = (id: string | null) => {
    setEditando(id)
    setAberto(true)
  }
  const fecharForm = () => setAberto(false)
  return (
    <>
      <h4 className="orc-perg" ref={titulo} tabIndex={-1}>{nome}</h4>
      <p className="help">Contas de {nome.toLowerCase()} que se repetem todo mês. Se não tiver nenhuma, é só seguir.</p>
      {daCategoria.length > 0 && (
        <ul className="orc-lista">
          {daCategoria.map((it) => (
            <li key={it.id} className="orc-item">
              <span className="sp"><b>{it.nome}</b><small className="mut num">{detalheDoItem(it)}</small></span>
              {itemEditavel(it) ? (
                <span className="orc-acoes">
                  <button type="button" className="ghost" aria-label={`Editar ${it.nome}`} onClick={() => abrir(it.id)}>Editar</button>
                  <button type="button" className="ghost danger" aria-label={`Remover ${it.nome}`} onClick={() => mudar(itens.filter((x) => x.id !== it.id))}>Remover</button>
                </span>
              ) : <small className="mut">só leitura</small>}
            </li>
          ))}
        </ul>
      )}
      {soLeitura && <p className="help">Itens com cálculo do arquivo (vezes por mês, duração, consumo ou trajeto) aparecem só para leitura e continuam como estão.</p>}
      {aberto ? (
        <FormItem key={editando ?? 'novo'} ctx={ctx} chave={chave} itens={itens} item={editando ? itens.find((it) => it.id === editando) ?? null : null} original={original}
          fechar={fecharForm} salvar={(item) => {
            mudar(editando ? itens.map((x) => (x.id === editando ? item : x)) : [...itens, item])
            fecharForm()
          }} />
      ) : itens.length >= MAX_ITENS ? <p className="help">{ERRO_LIMITE_ITENS}</p> : (
        <button type="button" className="btn2 orc-add" onClick={() => abrir(null)}><Icone nome="plus" />{daCategoria.length ? 'Adicionar outra conta' : 'Adicionar conta'}</button>
      )}
    </>
  )
}

function detalheDoItem(it: ItemBolso) {
  const partes = [`${reais(custoMensal(it.calculo))} por mês`]
  if (itemEditavel(it)) partes.push(`dia ${it.dia}`, it.lancamento === 'automatico' ? 'entra sozinho' : 'você lança')
  if (it.pago_por === 'outro') partes.push('pago por outra pessoa')
  if (!it.ativo) partes.push('pausado')
  return partes.join(' · ')
}

/** Nome, valor, dia e "lançar sozinho". Editar o valor de um fixo já lançado no mês vale a partir do próximo. */
function FormItem({ ctx, chave, itens, item, original, fechar, salvar }: {
  ctx: Ctx; chave: ChaveOrcamento; itens: ItemBolso[]; item: ItemBolso | null; original: Bolso | null; fechar: () => void; salvar: (item: ItemBolso) => void
}) {
  const [c, setC] = useState<CamposItem>(() => item && item.calculo.tipo === 'fixo'
    ? { nome: item.nome, valor: reaisDeCampo(item.calculo.valor_cents), dia: String(item.dia), automatico: item.lancamento === 'automatico', categoria: chave }
    : { nome: '', valor: '', dia: '', automatico: true, categoria: chave })
  const [tentou, setTentou] = useState(false)
  const v = validarItem(c, itens, item?.id)
  const erroDe = (k: 'nome' | 'valor' | 'dia') => (tentou && !v.ok ? v.erros[k] : undefined)
  // RN44: o fixo deste mês já lançado guarda o valor de quando entrou
  const antes = item ? original?.itens.find((x) => x.id === item.id) : undefined
  const lancado = antes ? ctx.dados.expenses.find((e) => e.id === idFixo(ctx.hoje.slice(0, 7), antes.id)) : undefined
  const valorNovo = v.ok && v.item.calculo.tipo === 'fixo' ? v.item.calculo.valor_cents : null
  const vale = lancado && valorNovo !== null && valorNovo !== lancado.amount_cents
  const enviar = (e: React.FormEvent) => {
    e.preventDefault()
    setTentou(true)
    if (v.ok) salvar(v.item)
  }
  const id = `orc-${chave}`
  return (
    <form className="orc-form" onSubmit={enviar} noValidate>
      <p className="orc-form-tit">{item ? `Editar ${item.nome}` : 'Nova conta'}</p>
      <label className="fcampo">
        <span className="lb">Nome</span>
        <input className="fld" placeholder="Ex.: Aluguel" maxLength={60} value={c.nome} data-foco aria-invalid={erroDe('nome') ? true : undefined} autoFocus
          onChange={(e) => setC({ ...c, nome: e.target.value })} />
      </label>
      {erroDe('nome') && <p className="err" role="alert">{erroDe('nome')}</p>}
      <div className="duo">
        <label className="fcampo">
          <span className="lb">Valor por mês (R$)</span>
          <input className="fld num" inputMode="decimal" placeholder="Ex.: 120,00" value={c.valor} aria-invalid={erroDe('valor') ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => setC({ ...c, valor: e.target.value })} />
        </label>
        <label className="fcampo">
          <span className="lb">Dia do mês</span>
          <input className="fld num" inputMode="numeric" placeholder="1 a 31" maxLength={2} value={c.dia} aria-invalid={erroDe('dia') ? true : undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => setC({ ...c, dia: e.target.value })} />
        </label>
      </div>
      {erroDe('valor') && <p className="err" role="alert">{erroDe('valor')}</p>}
      {erroDe('dia') && <p className="err" role="alert">{erroDe('dia')}</p>}
      {vale && lancado && <p className="help" role="status">O gasto deste mês já entrou com {reais(lancado.amount_cents)}. O valor novo vale a partir do próximo mês.</p>}
      <label className="orc-marca" htmlFor={`${id}-auto`}>
        <input id={`${id}-auto`} type="checkbox" className="pv-caixa" checked={c.automatico} aria-describedby={`${id}-auto-ajuda`} onChange={(e) => setC({ ...c, automatico: e.target.checked })} />
        <span>Lançar sozinho no dia</span>
      </label>
      <p className="help" id={`${id}-auto-ajuda`}>{c.automatico ? 'O gasto entra no Bolso no dia, sem você lançar.' : 'Você lança o gasto quando pagar.'}</p>
      <div className="orc-nav">
        <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        <button type="submit" className="btn2 orc-ok"><Icone nome="check" />{item ? 'Salvar conta' : 'Adicionar'}</button>
      </div>
    </form>
  )
}

/** Metas de poupança: as que já existem ficam como estão (edite no Bolso); as novas nascem ao salvar o orçamento. */
function PassoMetas({ metasAtuais, novas, titulo, aberto, setAberto, mudar }: Formulario & {
  metasAtuais: MetaPoupanca[]; novas: CamposMeta[]; titulo: Titulo; mudar: (metas: CamposMeta[]) => void
}) {
  const [c, setC] = useState<CamposMeta>(META_VAZIA)
  const [tentou, setTentou] = useState(false)
  // as metas do rascunho contam como existentes, para o nome não repetir
  const comRascunho: MetaPoupanca[] = [...metasAtuais, ...novas.map((m, i) => ({ id: `rascunho-${i}`, nome: m.nome, alvo_cents: 1, guardado_inicial_cents: 0, aporte_mensal_cents: 0, ativa: true }))]
  const v = validarMeta(c, comRascunho)
  const erroDe = (k: keyof CamposMeta) => (tentou && !v.ok ? v.erros[k] : undefined)
  const cheio = comRascunho.length >= MAX_METAS
  const abrir = () => {
    setC(META_VAZIA)
    setTentou(false)
    setAberto(true)
  }
  const enviar = (e: React.FormEvent) => {
    e.preventDefault()
    setTentou(true)
    if (!v.ok) return
    mudar([...novas, c])
    setAberto(false)
  }
  const campo = (k: keyof CamposMeta, rotulo: string, exemplo: string) => (
    <label className="fcampo">
      <span className="lb">{rotulo}</span>
      <input className={`fld ${k === 'nome' ? '' : 'num'}`} inputMode={k === 'nome' ? undefined : 'decimal'} placeholder={exemplo} value={c[k]} autoFocus={k === 'nome'}
        aria-invalid={erroDe(k) ? true : undefined} onFocus={k === 'nome' ? undefined : (e) => e.target.select()} onChange={(e) => setC({ ...c, [k]: e.target.value })} />
    </label>
  )
  return (
    <>
      <h4 className="orc-perg" ref={titulo} tabIndex={-1}>Quer juntar dinheiro para algo?</h4>
      <p className="help">Metas de poupança, como uma viagem ou uma reserva. Pode pular e criar depois, no Bolso.</p>
      {(metasAtuais.length > 0 || novas.length > 0) && (
        <ul className="orc-lista">
          {metasAtuais.map((m) => (
            <li key={m.id} className="orc-item"><span className="sp"><b>{m.nome}</b><small className="mut num">alvo {reais(m.alvo_cents)}</small></span><small className="mut">já existe</small></li>
          ))}
          {novas.map((m, i) => {
            const lida = validarMeta(m, [])
            return (
              <li key={`${m.nome}-${i}`} className="orc-item">
                <span className="sp"><b>{m.nome.trim()}</b><small className="mut num">{lida.ok ? `alvo ${reais(lida.meta.alvo_cents)}${lida.meta.aporte_mensal_cents ? ` · ${reais(lida.meta.aporte_mensal_cents)} por mês` : ''}` : ''} · nova</small></span>
                <span className="orc-acoes"><button type="button" className="ghost danger" aria-label={`Remover ${m.nome.trim()}`} onClick={() => mudar(novas.filter((_, j) => j !== i))}>Remover</button></span>
              </li>
            )
          })}
        </ul>
      )}
      {metasAtuais.length > 0 && <p className="help">As metas que já existem você edita no Bolso, tocando no cartão de cada uma.</p>}
      {aberto ? (
        <form className="orc-form" onSubmit={enviar} noValidate>
          <p className="orc-form-tit">Nova meta</p>
          {campo('nome', 'Nome', 'Ex.: Viagem')}
          {erroDe('nome') && <p className="err" role="alert">{erroDe('nome')}</p>}
          {campo('alvo', 'Valor alvo (R$)', 'Ex.: 5.000,00')}
          {erroDe('alvo') && <p className="err" role="alert">{erroDe('alvo')}</p>}
          <div className="duo">
            {campo('guardado', 'Já guardado (R$)', '0,00')}
            {campo('mensal', 'Guardar por mês (R$)', '0,00')}
          </div>
          {erroDe('guardado') && <p className="err" role="alert">{erroDe('guardado')}</p>}
          {erroDe('mensal') && <p className="err" role="alert">{erroDe('mensal')}</p>}
          <div className="orc-nav">
            <button type="button" className="btn2" onClick={() => setAberto(false)}>Cancelar</button>
            <button type="submit" className="btn2 orc-ok"><Icone nome="check" />Adicionar</button>
          </div>
        </form>
      ) : cheio ? <p className="help">{ERRO_LIMITE_METAS}</p> : (
        <button type="button" className="btn2 orc-add" onClick={abrir}><Icone nome="plus" />{novas.length ? 'Adicionar outra meta' : 'Adicionar meta'}</button>
      )}
    </>
  )
}

/** Resumo para conferir: cada linha volta ao passo dela. */
function Resumo({ ctx, r, renda, metasAtuais, aviso, titulo, ir }: {
  ctx: Ctx; r: Rascunho; renda: number; metasAtuais: MetaPoupanca[]; aviso: string; titulo: Titulo; ir: (n: number) => void
}) {
  const total = soma(r.itens)
  const mes = ctx.hoje.slice(0, 7)
  // fixos automáticos já vencidos que entram ao salvar (os já lançados e os removidos deste mês não voltam)
  const entram = fixosDoMes({ renda_mensal_cents: renda, itens: r.itens, metas: [] }, ctx.hoje)
    .filter((f) => f.devido && !ctx.dados.expenses.some((e) => e.id === f.id) && !ctx.dados.fixed_removals.some((x) => x.mes === mes && x.item_id === f.item.id)).length
  const linha = (n: number, nome: string, detalhe: string, valor: string | null) => (
    <li key={n}>
      <button type="button" className="orc-linha" onClick={() => ir(n)} aria-label={`${nome}: ${detalhe}${valor ? `, ${valor}` : ''}. Alterar`}>
        <span className="sp"><b>{nome}</b><small className="mut">{detalhe}</small></span>
        {valor && <b className="num">{valor}</b>}
        <span className="orc-alt" aria-hidden="true">Alterar</span>
      </button>
    </li>
  )
  const qtdMetas = metasAtuais.length + r.metas.length
  return (
    <>
      <h4 className="orc-perg" ref={titulo} tabIndex={-1}>Confira antes de salvar</h4>
      {aviso && <p className="mudou" role="alert">{aviso}</p>}
      <p className="help">Toque numa linha para mudar.</p>
      <ul className="orc-lista">
        {linha(0, 'Renda mensal', 'o que entra todo mês', reais(renda))}
        {CHAVES.map((k, i) => {
          const daCat = r.itens.filter((it) => it.categoria === k)
          return linha(i + 1, CHAVES_ORCAMENTO[k].nome, daCat.length ? plural(daCat.length, 'conta', 'contas') : 'nenhuma conta', daCat.length ? reais(soma(daCat)) : null)
        })}
        {linha(RESUMO - 1, 'Metas', qtdMetas ? `${plural(qtdMetas, 'meta', 'metas')}${r.metas.length ? `, ${plural(r.metas.length, 'nova', 'novas')}` : ''}` : 'nenhuma meta', null)}
      </ul>
      <div className="kv"><span>Contas por mês</span><b className="num">{reais(total)}</b></div>
      <div className="kv"><span>Renda menos contas</span><b className="num">{reais(renda - total)}</b></div>
      {entram > 0 && <p className="help">Ao salvar, {plural(entram, 'conta automática que já venceu este mês entra', 'contas automáticas que já venceram este mês entram')} no Bolso.</p>}
    </>
  )
}
