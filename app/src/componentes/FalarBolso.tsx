import { useRef, useState } from 'react'
import { registrarGastos, removerGastoAvulso } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { ehFixo } from '../dominio/bolso'
import { CATEGORIAS_GASTO } from '../dominio/config'
import { lerReais, reais } from '../dominio/dinheiro'
import { erroDaLinha, interpretarBolso, type LinhaGasto, type NaoEntrou } from '../dominio/falar'
import { LIMITES } from '../dominio/falar-prompts'
import type { Expense } from '../dominio/tipos'
import { Dialogo } from './Dialogo'
import { Falar, ListaNaoEntrou } from './Falar'
import { Icone } from './Icone'

/** Gastos de hoje lançados pelo Bolso: sem check-in e que não são fixos automáticos (RN100). */
export const gastosDoBolsoHoje = (expenses: Expense[], hoje: string) =>
  expenses.filter((e) => e.day === hoje && e.checkin_id === null && !ehFixo(e))

/** Falar no Bolso: a frase só aceita gastos e abre a folha "Conferir gastos"; nada grava antes de "Lançar" (RN99 a RN101). */
export function FalarBolso({ ctx }: { ctx: Ctx }) {
  const { dados, hoje } = ctx
  const [folha, setFolha] = useState<{ linhas: LinhaGasto[]; naoEntrou: NaoEntrou[] } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [rodada, setRodada] = useState(0) // trocar a chave remonta o cartão e limpa a frase depois de lançar
  const gravando = useRef(false)

  const linhas = folha?.linhas ?? []
  const incompletas = linhas.filter((l) => erroDaLinha(l)).length
  const total = linhas.reduce((s, l) => {
    const r = lerReais(l.valor)
    return s + (r.ok ? r.cents : 0)
  }, 0)
  const mudar = (id: number, parte: Partial<LinhaGasto>) => {
    setFolha((f) => (f ? { ...f, linhas: f.linhas.map((l) => (l.id === id ? { ...l, ...parte } : l)) } : f))
    setErro('')
  }
  // cancelar ou fechar descarta tudo; a frase continua no campo (RN99)
  const fechar = () => {
    setFolha(null)
    setErro('')
  }

  async function lancar() {
    if (gravando.current || !linhas.length || incompletas) return // toque duplo grava uma vez só (RN100)
    gravando.current = true
    setSalvando(true)
    try {
      const lista = linhas.map((l) => {
        const r = lerReais(l.valor)
        if (!r.ok || !l.categoria) throw new Error('linha incompleta')
        return { category: l.categoria, amount_cents: r.cents, note: l.descricao.slice(0, LIMITES.descricao) || null }
      })
      await registrarGastos(ctx.db, hoje, lista)
      await ctx.recarregar()
      setFolha(null)
      setRodada((n) => n + 1)
      ctx.avisar(`${lista.length === 1 ? '1 gasto lançado' : `${lista.length} gastos lançados`}: ${reais(lista.reduce((s, g) => s + g.amount_cents, 0))}`)
    } catch {
      setErro('Não consegui salvar. Tente de novo.')
    } finally {
      gravando.current = false
      setSalvando(false)
    }
  }

  return (
    <>
      <Falar key={rodada} ctx={ctx} tela="bolso" contexto={{ hoje }} folha
        aoEntender={(bruto) => {
          const r = interpretarBolso(bruto, { bolso: dados.config.bolso, expenses: dados.expenses, hoje })
          if (r.aplicou) setFolha({ linhas: r.linhas, naoEntrou: r.naoEntrou })
          return r
        }} />

      <Dialogo aberto={folha !== null} aoFechar={fechar} titulo="Conferir gastos">
        {linhas.length === 0 && <p className="mut">Nenhum gasto para lançar.</p>}
        {linhas.map((l) => {
          const falta = erroDaLinha(l)
          return (
            <div key={l.id} className={`lin ${falta ? 'ruim' : ''}`}>
              <div className="row">
                <b className="sp">{l.descricao}</b>
                <button type="button" className="ghost" style={{ color: 'var(--mu2)' }} aria-label={`Remover ${l.descricao}`}
                  onClick={() => { setFolha((f) => (f ? { ...f, linhas: f.linhas.filter((x) => x.id !== l.id) } : f)); setErro('') }}><Icone nome="x" /></button>
              </div>
              <div className="gin">
                <input className="num" inputMode="decimal" placeholder="Valor (R$)" aria-label={`Valor de ${l.descricao} em reais`} value={l.valor}
                  aria-invalid={falta && falta !== 'Escolha a categoria' ? true : undefined} onChange={(e) => mudar(l.id, { valor: e.target.value })} />
                <select aria-label={`Categoria de ${l.descricao}`} value={l.categoria ?? ''} onChange={(e) => mudar(l.id, { categoria: e.target.value || null })}>
                  <option value="">Categoria</option>
                  {CATEGORIAS_GASTO.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              {falta && <p className="err">{falta}</p>}
              {l.aviso && <p className="aviso alerta"><Icone nome="alert" />{l.aviso}</p>}
            </div>
          )
        })}
        {folha && <ListaNaoEntrou itens={folha.naoEntrou} />}
        <p className="row" style={{ marginTop: 12 }}><span className="sp">Total:</span><b className="num">{reais(total)}</b></p>
        {incompletas > 0 && <p className="help" role="status">Complete ou remova {incompletas === 1 ? '1 gasto' : `${incompletas} gastos`}.</p>}
        {erro && <p className="err" role="alert">{erro}</p>}
        <div className="acoes">
          <button type="button" className="cta" disabled={salvando || incompletas > 0 || linhas.length === 0} onClick={() => void lancar()}>
            {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />{linhas.length === 1 ? 'Lançar 1 gasto' : `Lançar ${linhas.length} gastos`}</>}
          </button>
          <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
        </div>
      </Dialogo>
    </>
  )
}

/** "Lançados hoje pelo Bolso": lista com "Remover" (com confirmação), que é o desfazer do lançamento (RN102). */
export function LancadosHoje({ ctx }: { ctx: Ctx }) {
  const lista = gastosDoBolsoHoje(ctx.dados.expenses, ctx.hoje)
  const [alvo, setAlvo] = useState<Expense | null>(null)
  const [salvando, setSalvando] = useState(false)

  async function remover(e: Expense) {
    if (salvando) return
    setSalvando(true)
    try {
      await removerGastoAvulso(ctx.db, e.id)
      await ctx.recarregar()
      setAlvo(null)
      ctx.avisar(`Gasto de ${reais(e.amount_cents)} removido.`)
    } catch {
      ctx.avisar('Não consegui remover. Tente de novo.', 'erro')
    } finally {
      setSalvando(false)
    }
  }

  if (!lista.length && !alvo) return null
  return (
    <>
      <h2>Lançados hoje pelo Bolso</h2>
      <section className="card" style={{ padding: '4px 16px' }}>
        {lista.map((e) => (
          <div key={e.id} className="leg">
            <span className="nm">{e.note ?? e.category}<br /><small className="mut">{e.category}</small></span>
            <b className="num">{reais(e.amount_cents)}</b>
            <button type="button" className="ghost" aria-label={`Remover ${e.note ?? e.category}, ${reais(e.amount_cents)}`} onClick={() => setAlvo(e)}>Remover</button>
          </div>
        ))}
      </section>
      <Dialogo aberto={alvo !== null} aoFechar={() => setAlvo(null)} titulo="Remover este gasto?">
        {alvo && (
          <>
            <p className="mut">{alvo.note ?? alvo.category}: {reais(alvo.amount_cents)} em {alvo.category}. Ele sai do gasto do mês.</p>
            <div className="acoes">
              <button type="button" className="btn2 danger" disabled={salvando} onClick={() => void remover(alvo)}>Remover gasto</button>
              <button type="button" className="btn2" onClick={() => setAlvo(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>
    </>
  )
}
