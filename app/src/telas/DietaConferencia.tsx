import { useEffect, useMemo, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone, type NomeIcone } from '../componentes/Icone'
import { RoscaMacros } from '../componentes/RoscaMacros'
import type { Ctx } from '../dados/contexto'
import { salvarAjustes, salvarPlano } from '../dados/dieta'
import type { EstadoDieta } from '../dados/dieta-estado'
import {
  aceitarSuposicoes, buscarAlimentos, buscarComParecidos, duvidasPendentes, escolhasPadrao, estadoDoItem, gerarDuvidas, normalizarTexto, nutrientesDe, opcaoEfetiva,
  percentuaisMacros, responderDuvida, totalDiaPlano, totalRefeicao,
  type AjustesDieta, type ContextoDieta, type Duvida, type ItemPlano, type OpcaoPlano, type PlanoAlimentar, type ValorResposta,
  nomeDeExibicao,
} from '../dominio/dieta'
import {
  contarItens, dataBr, efeitoDaResposta, fonteEmPalavras, gramasTxt, num, pesoAtual, quantidadeCurta, rotuloMedida, textoEfeito, textoResposta, tituloDuvida,
} from './dieta-textos'
import { FolhaNovo } from './DietaAlimentos'
import { FolhaEstimarIa, iaLigada, SaidasBusca, salvarAlimentoComPorcao, SeloIa } from './DietaBuscaSaidas'
import { Topo } from './DietaTopo'

// Conferência do plano: mostra só o que o app precisou supor (uma pergunta por alimento, valendo para todas as vezes
// em que ele aparece), com a suposição já marcada. "Usar o plano assim" aprova tudo em um toque. Serve tanto para o
// plano recém lido (ainda fora do banco) quanto para voltar ao plano em uso e corrigir sem importar de novo.

export type EstadoItem = 'certo' | 'confira' | 'nao-encontrei'
const SELO: Record<EstadoItem, { icone: NomeIcone; texto: string }> = {
  certo: { icone: 'check', texto: 'Certo' },
  confira: { icone: 'alert', texto: 'Confira' },
  'nao-encontrei': { icone: 'naoachei', texto: 'Não encontrei' },
}
/** Selo de estado com ícone e palavra (nunca só cor). */
export function SeloEstado({ estado }: { estado: EstadoItem }) {
  return <span className={`dt-selo ${estado}`}><Icone nome={SELO[estado].icone} />{SELO[estado].texto}</span>
}

type Folha =
  | { tipo: 'peso'; id: string }
  | { tipo: 'trocar'; id: string | null; op: OpcaoPlano; onde: string }
  | { tipo: 'item'; refeicaoId: string; variante: number; item: number }

const estadoDaDuvida = (d: Duvida): EstadoItem => (d.estado === 'respondida' ? 'certo' : d.estado)
const vezesTxt = (d: Duvida) => (d.vezes > 1 ? ` Vale para as ${d.vezes} vezes que aparece.` : '')
const nomeVariante = (nome: string) => (nome === 'Plano' ? 'versão principal' : nome.replace('Substituição', 'troca'))

export function DietaConferencia({ ctx, dieta, refTitulo, plano, novo, avisos, aoVoltar, aoTerminar }: {
  ctx: Ctx; dieta: EstadoDieta; refTitulo: React.RefObject<HTMLHeadingElement | null>; plano: PlanoAlimentar; novo: boolean; avisos: string[]
  aoVoltar: () => void; aoTerminar: () => void
}) {
  const [folha, setFolha] = useState<Folha | null>(null)
  const [verPlano, setVerPlano] = useState(false)
  const [reverPesos, setReverPesos] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const { garantirTabela } = dieta
  useEffect(() => { garantirTabela().catch(() => {}) }, [garantirTabela])
  const c = dieta.ctx
  const duvidas = useMemo(() => (c ? gerarDuvidas(plano, c) : []), [plano, c])

  if (!c || !dieta.db) {
    return (
      <>
        <Topo titulo="Conferir o plano" refTitulo={refTitulo} aoVoltar={aoVoltar} />
        {dieta.erro ? <div className="empty"><Icone nome="alert" /><b>{dieta.erro}</b>Recarregue a página e tente de novo.</div>
          : <div aria-busy="true"><p className="sr" role="status">Carregando a tabela de alimentos...</p><div className="esq" style={{ height: 140 }} /><div className="esq" style={{ height: 240 }} /></div>}
      </>
    )
  }
  const db = dieta.db

  async function gravar(aj: AjustesDieta) {
    try {
      await salvarAjustes(db, aj)
      await dieta.recarregar()
    } catch {
      ctx.avisar('Não consegui salvar a resposta. Tente de novo.', 'erro')
    }
  }
  const responder = (d: Duvida, v: ValorResposta) => gravar(responderDuvida(dieta.ajustes, d, v))

  async function usarPlano() {
    if (salvando) return
    setSalvando(true)
    try {
      await salvarAjustes(db, aceitarSuposicoes(dieta.ajustes, duvidas))
      if (novo) await salvarPlano(db, plano, new Date())
      await dieta.recarregar()
      ctx.avisar(novo ? 'Plano salvo. Você pode corrigir depois, em Plano.' : 'Plano conferido.')
      aoTerminar()
    } catch {
      ctx.avisar('Não consegui salvar o plano. Tente de novo.', 'erro')
    } finally {
      setSalvando(false)
    }
  }

  const pend = duvidasPendentes(duvidas)
  const n = duvidas.length
  const feitas = n - pend.length
  const total = totalDiaPlano(plano, {}, c).total
  const pc = percentuaisMacros(total)
  const v = total.valores
  const pesos = duvidas.filter((d) => d.tipo === 'peso')
  const pesosPend = pesos.filter((d) => d.estado !== 'respondida')
  const outras = duvidas.filter((d) => d.tipo !== 'peso')
  const nItens = contarItens(plano)
  const achar = (id: string) => duvidas.find((d) => d.id === id) ?? null

  return (
    <>
      <Topo titulo="Conferir o plano" refTitulo={refTitulo} aoVoltar={aoVoltar} rotuloVoltar={novo ? 'Voltar para importar' : 'Voltar para o plano'} />
      <div className="dt-largura dt-conf">
        <section className="card dt-branco dt-resumo">
          <h2 className="dt-h">{novo ? `Li seu plano de ${dataBr(plano.data)}` : `Plano de ${dataBr(plano.data)}`}</h2>
          <div className="dt-resumo-l">
            <RoscaMacros prot={v.proteina} carb={v.carboidrato} gord={v.gordura} tamanho={64} legenda="nenhuma" rotuloLeitor={`Plano do dia, cerca de ${num(v.kcal)} kcal`} />
            <div>
              <p>{plano.refeicoes.length} refeições, cerca de <b className="num">{num(v.kcal)} kcal</b> por dia.</p>
              <p className="mut dt-peq">Proteína {pc.proteina}% · Carboidrato {pc.carboidrato}% · Gordura {pc.gordura}%</p>
            </div>
          </div>
        </section>

        {avisos.length > 0 && (
          <details className="banner neutro dt-avisos">
            <summary><Icone nome="info" />{avisos.length === 1 ? '1 linha do PDF eu não entendi' : `${avisos.length} linhas do PDF eu não entendi`}</summary>
            <ul>{avisos.map((a) => <li key={a}>{a}</li>)}</ul>
          </details>
        )}

        <h2 className="dt-titulo" id="dt-conf-titulo">{pend.length ? `${pend.length} ${pend.length === 1 ? 'coisa' : 'coisas'} para você confirmar. O resto eu entendi.` : 'Tudo conferido.'}</h2>
        {n > 0 && (
          <>
            <p className="mut dt-peq" id="dt-conf-prog">{feitas} de {n} respondidas</p>
            <div className="dt-prog" role="progressbar" aria-labelledby="dt-conf-prog" aria-valuemin={0} aria-valuemax={n} aria-valuenow={feitas}><i style={{ width: `${(feitas / n) * 100}%` }} /></div>
          </>
        )}

        {pesos.length > 0 && (pesosPend.length || reverPesos ? (
          <section className="dt-dcard" aria-labelledby="dt-pesos-t">
            <div className="dt-entre"><h3 id="dt-pesos-t">Pesos que eu supus</h3>{pesosPend.length > 0 && <SeloEstado estado="confira" />}</div>
            <p className="dt-por">O plano diz quantas, mas não quanto pesa cada uma. Usei pesos comuns; mude o que for diferente na sua casa.</p>
            {pesos.map((d) => {
              const g = pesoAtual(d, c)
              return (
                <div key={d.id} className="dt-lpeso">
                  <span className="t">{d.nome}: <b className="num">{g === null ? 'sem peso' : `${gramasTxt(g)} g`}</b> por {rotuloMedida(d)}
                    <small>{d.estado === 'respondida' ? 'conferido' : d.vezes > 1 ? `aparece ${d.vezes} vezes no plano` : 'aparece 1 vez no plano'}</small></span>
                  {d.estado === 'respondida' && <Icone nome="check" className="dt-ok" />}
                  <button type="button" className="ghost dt-lnk" aria-label={`Mudar o peso de ${d.nome}`} onClick={() => setFolha({ tipo: 'peso', id: d.id })}><Icone nome="lapis" />Mudar</button>
                </div>
              )
            })}
            {pesosPend.length > 0
              ? <button type="button" className="btn2 dt-mini" onClick={() => void gravar(aceitarSuposicoes(dieta.ajustes, pesosPend))}><Icone nome="check" />Os pesos estão certos</button>
              : <button type="button" className="ghost" onClick={() => setReverPesos(false)}>Recolher</button>}
          </section>
        ) : (
          <div className="dt-dcard feito"><Icone nome="check" /><span className="t">Pesos de {pesos.length} {pesos.length === 1 ? 'alimento conferido' : 'alimentos conferidos'}</span><button type="button" className="ghost dt-lnk" onClick={() => setReverPesos(true)}>Rever</button></div>
        ))}

        {outras.map((d) => d.estado === 'respondida' ? (
          <div key={d.id} className="dt-dcard feito">
            <Icone nome="check" /><span className="t"><b>{d.nome}</b>: {textoResposta(d, c)}</span>
            <button type="button" className="ghost dt-lnk" aria-label={`Mudar a resposta de ${d.nome}`}
              onClick={() => (d.tipo === 'medida-total' || (d.tipo === 'alimento' && d.opcoes.length) ? void gravar(desfazer(dieta.ajustes, d)) : setFolha({ tipo: 'trocar', id: d.id, op: opDe(plano, d), onde: ondeDe(plano, d) }))}>Mudar</button>
          </div>
        ) : (
          <CartaoDuvida key={d.id} d={d} plano={plano} c={c} aoResponder={(val) => void responder(d, val)} aoTrocar={() => setFolha({ tipo: 'trocar', id: d.id, op: opDe(plano, d), onde: ondeDe(plano, d) })} />
        ))}

        <button type="button" className="btn2 dt-verplano" aria-expanded={verPlano} aria-controls="dt-plano-todo" onClick={() => setVerPlano(!verPlano)}>
          <Icone nome="doc" />{verPlano ? 'Esconder o plano todo' : `Ver o plano todo (${nItens} itens)`}
        </button>
        {verPlano && (
          <div id="dt-plano-todo" className="dt-plano-todo">
            <p className="mut dt-peq">Em cinza, o que está escrito no PDF; embaixo, o que eu entendi. Toque num item para ver de onde vêm os valores ou corrigir.</p>
            {plano.refeicoes.map((r) => {
              const t = totalRefeicao(r, escolhasPadrao(), c)
              const itens = r.variantes.reduce((a, x) => a + x.itens.length, 0)
              return (
                <details key={r.id} className="dt-pl-ref">
                  <summary><span className="num">{r.hora}</span> {r.nome}<span className="mut">{num(t.valores.kcal)} kcal<br />{itens} itens</span></summary>
                  {r.variantes.map((va, vi) => (
                    <div key={vi}>
                      {r.variantes.length > 1 && <p className="dt-pl-var">{vi === 0 ? 'Principal' : va.nome.replace('Substituição', 'Troca')}</p>}
                      {va.itens.map((it, ii) => (
                        <LinhaItem key={ii} it={it} c={c} estado={estadoDoItem(duvidas, r.id, vi, ii)} aoAbrir={() => setFolha({ tipo: 'item', refeicaoId: r.id, variante: vi, item: ii })} />
                      ))}
                    </div>
                  ))}
                </details>
              )
            })}
          </div>
        )}

        <div className="dt-rodape">
          {novo ? (
            <>
              <button type="button" className="cta" disabled={salvando} onClick={() => void usarPlano()}>
                {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />{pend.length ? 'Usar o plano assim' : 'Usar este plano'}</>}
              </button>
              <p className="help">{pend.length ? 'Aceito o que eu supus. Você pode corrigir depois, em Plano.' : 'Tudo conferido.'}</p>
            </>
          ) : (
            <>
              <button type="button" className="cta" disabled={salvando} onClick={() => (pend.length ? void usarPlano() : aoTerminar())}>
                <Icone nome="check" />{pend.length ? 'Aceitar o que falta e terminar' : 'Pronto'}
              </button>
              <p className="help">As respostas já valem para o plano em uso.</p>
            </>
          )}
        </div>
      </div>

      {folha?.tipo === 'peso' && achar(folha.id) && (
        <FolhaPeso d={achar(folha.id)!} plano={plano} c={c} aoFechar={() => setFolha(null)} aoSalvar={(g) => { setFolha(null); void responder(achar(folha.id)!, g) }} />
      )}
      {folha?.tipo === 'trocar' && (
        <FolhaTrocar ctx={ctx} dieta={dieta} d={folha.id ? achar(folha.id) : null} op={folha.op} onde={folha.onde} c={c} aoFechar={() => setFolha(null)}
          aoSalvar={(id) => {
            const d = folha.id ? achar(folha.id) : null
            setFolha(null)
            void gravar(d ? responderDuvida(dieta.ajustes, d, id) : { ...dieta.ajustes, alimentoPorTexto: { ...dieta.ajustes.alimentoPorTexto, [normalizarTexto(folha.op.nome)]: id } })
          }} />
      )}
      {folha?.tipo === 'item' && (
        <FolhaItem plano={plano} f={folha} c={c} duvidas={duvidas} aoFechar={() => setFolha(null)} aoAbrir={setFolha} aoResponder={(d, val) => void responder(d, val)} />
      )}
    </>
  )
}

/** Opção da primeira ocorrência (para a folha de trocar). */
function opDe(plano: PlanoAlimentar, d: Duvida): OpcaoPlano {
  const o = d.ocorrencias[0]
  return plano.refeicoes.find((r) => r.id === o.refeicaoId)!.variantes[o.variante].itens[o.item].opcoes[o.opcao]
}
function ondeDe(plano: PlanoAlimentar, d: Duvida): string {
  const o = d.ocorrencias[0]
  const r = plano.refeicoes.find((x) => x.id === o.refeicaoId)!
  return `${r.nome}, ${nomeVariante(r.variantes[o.variante].nome)}`
}
/** Reabrir uma pergunta de escolha: tira a resposta para o cartão voltar com as opções. */
function desfazer(aj: AjustesDieta, d: Duvida): AjustesDieta {
  const novo: AjustesDieta = { ...aj, alimentoPorTexto: { ...aj.alimentoPorTexto }, medidaNoTotal: { ...aj.medidaNoTotal }, confirmadas: aj.confirmadas.filter((x) => x !== d.id) }
  for (const t of d.textos) {
    if (d.tipo === 'medida-total') delete novo.medidaNoTotal[`${t}|${d.medida}`]
    else delete novo.alimentoPorTexto[t]
  }
  return novo
}

function CartaoDuvida({ d, plano, c, aoResponder, aoTrocar }: { d: Duvida; plano: PlanoAlimentar; c: ContextoDieta; aoResponder: (v: ValorResposta) => void; aoTrocar: () => void }) {
  const idT = `dt-dq-${d.id.replace(/[^a-z0-9]/gi, '-')}`
  const escolha = d.tipo === 'medida-total' || (d.tipo === 'alimento' && d.opcoes.length > 0)
  const marcada = d.respostaAtual ?? (d.padrao !== null ? d.opcoes[d.padrao]?.valor : null)
  return (
    <section className="dt-dcard" aria-labelledby={idT}>
      <div className="dt-entre"><h3 id={idT}>{tituloDuvida(d, plano)}</h3><SeloEstado estado={estadoDaDuvida(d)} /></div>
      <p className="dt-por">{d.pergunta}{vezesTxt(d)}</p>
      {escolha ? (
        <>
          <div role="radiogroup" aria-labelledby={idT}>
            {d.opcoes.map((o, i) => (
              <button key={String(o.valor)} type="button" role="radio" className="dt-opc" aria-checked={o.valor === marcada} onClick={() => aoResponder(o.valor)}>
                <span className="rd" aria-hidden="true" />
                <span className="sp">{o.rotulo}<span className="sub">{textoEfeito(efeitoDaResposta(plano, d, o.valor, c))}</span></span>
                {i === d.padrao && <span className="sup">suposição</span>}
              </button>
            ))}
          </div>
          {d.tipo === 'alimento' && <button type="button" className="ghost dt-lnk" onClick={aoTrocar}><Icone nome="lapis" />Outro alimento</button>}
        </>
      ) : (
        <>
          <p className="dt-supus"><b>Supus:</b> {d.suposicao}</p>
          <p className="mut dt-peq">{d.motivo}</p>
          <div className="dt-linha">
            {d.padrao !== null && <button type="button" className="btn2 dt-mini" onClick={() => aoResponder(d.opcoes[d.padrao!].valor)}><Icone nome="check" />Está certo</button>}
            <button type="button" className="ghost dt-lnk" onClick={aoTrocar}><Icone nome="lapis" />{d.padrao === null ? 'Escolher o alimento' : 'Trocar'}</button>
          </div>
        </>
      )}
    </section>
  )
}

/** Item em duas linhas: texto do PDF em cinza, e o alimento entendido com gramas e kcal. Grupo de frutas em uma linha. */
function LinhaItem({ it, c, estado, aoAbrir }: { it: ItemPlano; c: ContextoDieta; estado: EstadoItem; aoAbrir: () => void }) {
  const efs = it.opcoes.map((o) => opcaoEfetiva(o, c))
  if (it.grupo === 'frutas') {
    const ks = efs.map((e) => nutrientesDe(e.alimento, e.gramas).kcal).filter((k): k is number => k !== null)
    return (
      <button type="button" className="dt-pl-it" onClick={aoAbrir}>
        <span className="o"><span>Frutas equivalentes no PDF</span><SeloEstado estado={estado} /></span>
        <span className="r"><b>Fruta, {it.opcoes.length} opções</b>{ks.length > 0 && <span className="mut num"> {num(Math.min(...ks))} a {num(Math.max(...ks))} kcal</span>}</span>
      </button>
    )
  }
  const e = efs[0]
  const k = nutrientesDe(e.alimento, e.gramas).kcal
  const orig = it.opcoes.length > 1 ? `${it.opcoes.length} opções: ${it.opcoes.map((o) => o.nome).join(' OU ')}` : it.opcoes[0].texto
  return (
    <button type="button" className="dt-pl-it" onClick={aoAbrir}>
      <span className="o"><span>{orig}</span><SeloEstado estado={estado} /></span>
      <span className="r">{e.alimento ? <>{nomeDeExibicao(e.alimento.nome)} · <span className="num">{quantidadeCurta(e.opcao, e.gramas)} · {k === null ? 'sem kcal' : `${num(k)} kcal`}</span></> : <>{e.opcao.nome} · <span className="mut">fora da conta até você escolher</span></>}</span>
    </button>
  )
}

function FolhaPeso({ d, plano, c, aoFechar, aoSalvar }: { d: Duvida; plano: PlanoAlimentar; c: ContextoDieta; aoFechar: () => void; aoSalvar: (g: number) => void }) {
  const [texto, setTexto] = useState(() => String(pesoAtual(d, c) ?? '').replace('.', ','))
  const g = Number(texto.replace(',', '.'))
  const valido = Number.isFinite(g) && g > 0 && g < 5000
  const efeito = valido ? efeitoDaResposta(plano, d, g, c) : null
  return (
    <Dialogo aberto aoFechar={aoFechar} titulo={`${d.nome}: peso de 1 ${rotuloMedida(d)}`} idTitulo="dlg-dt-peso">
      <p className="mut dt-peq">{d.motivo}{vezesTxt(d)}</p>
      {d.opcoes.length > 0 && (
        <div className="dt-medbtn" role="group" aria-label="Pesos comuns">
          {d.opcoes.map((o) => <button key={String(o.valor)} type="button" aria-pressed={valido && g === o.valor} onClick={() => setTexto(String(o.valor).replace('.', ','))}>{o.rotulo}</button>)}
        </div>
      )}
      <label className="fcampo"><span className="lb">Outro peso, em gramas</span>
        <input className="fld" type="text" inputMode="decimal" value={texto} aria-invalid={!valido} onChange={(e) => setTexto(e.target.value)} />
      </label>
      <p className="dt-peq dt-efeito" aria-live="polite">{efeito ? <>No plano: <b className="num">{textoEfeito(efeito)}</b>.</> : 'Digite um peso maior que zero.'}</p>
      <div className="acoes">
        <button type="button" className="cta" disabled={!valido} onClick={() => aoSalvar(g)}>Usar este peso</button>
        <button type="button" className="btn2" onClick={aoFechar}>Cancelar</button>
      </div>
    </Dialogo>
  )
}

function FolhaTrocar({ ctx, dieta, d, op, onde, c, aoFechar, aoSalvar }: {
  ctx: Ctx; dieta: EstadoDieta; d: Duvida | null; op: OpcaoPlano; onde: string; c: ContextoDieta; aoFechar: () => void; aoSalvar: (id: string) => void
}) {
  const atual = opcaoEfetiva(op, c)
  const [busca, setBusca] = useState('')
  const [escolhido, setEscolhido] = useState<string | null>(atual.alimentoId)
  const [saida, setSaida] = useState<'ia' | 'rotulo' | null>(null)
  const buscando = busca.trim().length >= 2
  const achados = useMemo(() => (buscando ? buscarComParecidos(busca, c.tabela, { limite: 8 }).resultados : []), [buscando, busca, c.tabela])
  const parecidos = new Set(achados.filter((x) => x.parecido).map((x) => x.alimentoId))
  const candidatos = useMemo(() => {
    const ids = buscando ? achados.map((x) => x.alimentoId) : buscarAlimentos(op.nome, c.tabela, 8).map((x) => x.alimentoId)
    // o atual e as opções da dúvida ficam sempre na lista
    const extras = [atual.alimentoId, ...(d?.opcoes.map((o) => (typeof o.valor === 'string' && o.valor !== 'aceitar' ? o.valor : null)) ?? [])]
      .filter((x): x is string => !!x && !ids.includes(x) && c.tabela.has(x))
    return buscando ? ids : [...new Set([...extras, ...ids])]
  }, [buscando, achados, op.nome, c.tabela, atual.alimentoId, d])
  const escolherNovo = (id: string) => { setSaida(null); setBusca(''); setEscolhido(id) }
  const alimento = escolhido ? c.tabela.get(escolhido) ?? null : null
  const ajustes = escolhido ? { ...c.ajustes, alimentoPorTexto: { ...c.ajustes.alimentoPorTexto, [normalizarTexto(op.nome)]: escolhido } } : c.ajustes
  const ef = opcaoEfetiva(op, { tabela: c.tabela, ajustes })
  const nut = nutrientesDe(ef.alimento, ef.gramas)
  return (
    <Dialogo aberto aoFechar={aoFechar} titulo={`Trocar: ${d?.nome ?? op.nome}`} idTitulo="dlg-dt-trocar">
      <p className="mut dt-peq">{onde}.{d ? vezesTxt(d) : ''}</p>
      {d && <p className="dt-porque"><Icone nome={d.estado === 'nao-encontrei' ? 'naoachei' : 'alert'} /><span><b>Por que perguntei:</b> {d.motivo}</span></p>}
      <p className="dt-orig"><span className="sr">No PDF: </span>{op.texto}</p>
      <label className="fcampo"><span className="lb">Buscar alimento</span>
        <input className="fld" type="search" value={busca} placeholder="Ex.: tilápia, iogurte" autoComplete="off" onChange={(e) => setBusca(e.target.value)} />
      </label>
      <div role="radiogroup" aria-label="Alimentos" className="dt-cands">
        {candidatos.length === 0 && !buscando && <p className="mut dt-peq">Nada com esse nome.</p>}
        {candidatos.map((id, i) => {
          const a = c.tabela.get(id)
          if (!a) return null
          return (
            <div key={id}>
              {parecidos.has(id) && !parecidos.has(candidatos[i - 1] ?? '') && <p className="dt-cap dt-parecidos">{i === 0 ? 'Nenhum com todas as palavras. Parecidos:' : 'Parecidos:'}</p>}
              <button type="button" role="radio" className="dt-opc" aria-checked={id === escolhido} onClick={() => setEscolhido(id)}>
                <span className="rd" aria-hidden="true" />
                <span className="sp">{nomeDeExibicao(a.nome)}<span className="sub">{a.fonte === 'estimado por IA' && <SeloIa />}{a.por100.kcal === null ? 'sem kcal' : `${num(a.por100.kcal)} kcal`} por 100 {a.unidade}</span></span>
              </button>
            </div>
          )
        })}
      </div>
      {buscando && (
        <SaidasBusca termo={busca.trim()} vazio={candidatos.length === 0} ia={iaLigada(ctx)} aoEstimar={() => setSaida('ia')} aoRotulo={() => setSaida('rotulo')} />
      )}
      {saida === 'ia' && (
        <FolhaEstimarIa ctx={ctx} texto={busca} aoFechar={() => setSaida(null)} aoConfirmar={async (a, porcao) => {
          await salvarAlimentoComPorcao(dieta, a, porcao)
          escolherNovo(a.id)
          ctx.avisar(`${nomeDeExibicao(a.nome)} salvo na tabela.`)
        }} />
      )}
      {saida === 'rotulo' && (
        <FolhaNovo nomeInicial={busca.trim()} aoFechar={() => setSaida(null)} aoSalvar={async (a) => {
          try {
            await salvarAlimentoComPorcao(dieta, a, null)
            escolherNovo(a.id)
            ctx.avisar(`${nomeDeExibicao(a.nome)} cadastrado.`)
          } catch { ctx.avisar('Não consegui cadastrar. Tente de novo.', 'erro') }
        }} />
      )}
      {alimento && (
        <p className="dt-peq dt-efeito" aria-live="polite">
          <b className="num">{ef.gramas === null ? 'sem peso' : `${gramasTxt(ef.gramas)} ${alimento.unidade}`} = {nut.kcal === null ? 'sem kcal' : `${num(nut.kcal)} kcal`}</b>
          <span className="mut"> · Proteína {num(nut.proteina ?? 0, 1)} g · Carboidrato {num(nut.carboidrato ?? 0, 1)} g · Gordura {num(nut.gordura ?? 0, 1)} g</span>
          <br /><span className="mut">Valores de: {fonteEmPalavras(alimento)}.</span>
        </p>
      )}
      <div className="acoes">
        <button type="button" className="cta" disabled={!escolhido} onClick={() => escolhido && aoSalvar(escolhido)}>Salvar</button>
        <button type="button" className="btn2" onClick={aoFechar}>Cancelar</button>
      </div>
    </Dialogo>
  )
}

function FolhaItem({ plano, f, c, duvidas, aoFechar, aoAbrir, aoResponder }: {
  plano: PlanoAlimentar; f: { refeicaoId: string; variante: number; item: number }; c: ContextoDieta; duvidas: Duvida[]
  aoFechar: () => void; aoAbrir: (f: Folha) => void; aoResponder: (d: Duvida, v: ValorResposta) => void
}) {
  const r = plano.refeicoes.find((x) => x.id === f.refeicaoId)
  const it = r?.variantes[f.variante]?.itens[f.item]
  if (!r || !it) return null
  const onde = `${r.nome}, ${nomeVariante(r.variantes[f.variante].nome)}`
  const doItem = (oi: number) => duvidas.filter((d) => d.ocorrencias.some((o) => o.refeicaoId === r.id && o.variante === f.variante && o.item === f.item && o.opcao === oi))
  const efs = it.opcoes.map((o) => opcaoEfetiva(o, c))
  const titulo = it.grupo === 'frutas' ? `Fruta, ${it.opcoes.length} opções` : nomeDeExibicao(efs[0].alimento?.nome ?? it.opcoes[0].nome)
  return (
    <Dialogo aberto aoFechar={aoFechar} titulo={titulo} idTitulo="dlg-dt-item">
      <p className="mut dt-peq">{onde}</p>
      <p><SeloEstado estado={estadoDoItem(duvidas, r.id, f.variante, f.item)} /></p>
      {it.opcoes.map((op, oi) => {
        const e = efs[oi]
        const nut = nutrientesDe(e.alimento, e.gramas)
        const ds = doItem(oi)
        return (
          <div key={oi} className="dt-item-op">
            <p className="dt-orig"><span className="sr">No PDF: </span>{op.texto}</p>
            <p><b>{e.alimento ? nomeDeExibicao(e.alimento.nome) : 'Não encontrei este alimento'}</b>{e.alimento && <span className="num"> · {quantidadeCurta(op, e.gramas)} · {nut.kcal === null ? 'sem kcal' : `${num(nut.kcal)} kcal`}</span>}</p>
            {e.alimento && (
              <p className="mut dt-peq">Proteína {num(nut.proteina ?? 0, 1)} g · Carboidrato {num(nut.carboidrato ?? 0, 1)} g · Gordura {num(nut.gordura ?? 0, 1)} g. Valores de: {fonteEmPalavras(e.alimento)}{e.alimento.nota ? `, ${e.alimento.nota}` : ''}.{op.notaLigacao ? ` ${op.notaLigacao}` : ''}</p>
            )}
            {ds.filter((d) => d.estado !== 'respondida').map((d) => (
              <p key={d.id} className="dt-porque"><Icone nome={d.estado === 'nao-encontrei' ? 'naoachei' : 'alert'} /><span><b>Por que perguntei:</b> {d.pergunta}</span></p>
            ))}
            <div className="dt-linha">
              <button type="button" className="ghost dt-lnk" onClick={() => aoAbrir({ tipo: 'trocar', id: ds.find((d) => d.tipo === 'alimento' || d.tipo === 'confirmar')?.id ?? null, op, onde })}><Icone nome="lapis" />Trocar alimento</button>
              {ds.filter((d) => d.tipo === 'peso').map((d) => (
                <button key={d.id} type="button" className="ghost dt-lnk" onClick={() => aoAbrir({ tipo: 'peso', id: d.id })}><Icone nome="lapis" />Peso de 1 {rotuloMedida(d)}</button>
              ))}
              {ds.filter((d) => d.tipo === 'medida-total').map((d) => d.opcoes.map((o) => (
                <button key={String(o.valor)} type="button" className="chip" aria-pressed={(d.respostaAtual ?? d.opcoes[0].valor) === o.valor} onClick={() => aoResponder(d, o.valor)}>{o.rotulo}</button>
              )))}
            </div>
          </div>
        )
      })}
      <div className="acoes"><button type="button" className="btn2" onClick={aoFechar}>Fechar</button></div>
    </Dialogo>
  )
}
