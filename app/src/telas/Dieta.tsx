import { useEffect, useRef, useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone, type NomeIcone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import { dietaAbertura, usarDieta, type VistaDieta } from '../dados/dieta-estado'
import { CREDITOS_FONTES, type ResultadoInterpretacao } from '../dominio/dieta'
import { DietaAlimentos } from './DietaAlimentos'
import { DietaAnalise } from './DietaAnalise'
import { DietaConferencia } from './DietaConferencia'
import { DietaDia } from './DietaDia'
import { DietaImportar } from './DietaImportar'
import { DietaPeso } from './DietaPeso'
import { DietaPlano } from './DietaPlano'
import { AVISO_ESTIMATIVA, dataBr } from './dieta-textos'
import { Topo } from './DietaTopo'

// Área Dieta: abre pelo cartão "Dieta de hoje" (não tem aba na navegação). Cabeçalho com voltar e "mais", três abas
// (Dia, Análise e Peso) e as telas de importar, conferir, plano, tabela de alimentos e sobre.

type Aba = 'dia' | 'analise' | 'peso'
const ABAS: { id: Aba; nome: string; icone: NomeIcone }[] = [
  { id: 'dia', nome: 'Dia', icone: 'prato' },
  { id: 'analise', nome: 'Análise', icone: 'grafico' },
  { id: 'peso', nome: 'Peso', icone: 'balanca' },
]
const ehAba = (v: VistaDieta): v is Aba => v === 'dia' || v === 'analise' || v === 'peso'

export function Dieta({ ctx }: { ctx: Ctx }) {
  const dieta = usarDieta()
  const [vista, setVista] = useState<VistaDieta>(() => dietaAbertura.vista)
  const [mais, setMais] = useState(false)
  // plano recém lido do PDF, ainda em conferência (só vai para o banco em "Usar o plano assim")
  const [lido, setLido] = useState<ResultadoInterpretacao | null>(null)
  const titulo = useRef<HTMLHeadingElement>(null)
  const abas = useRef<(HTMLButtonElement | null)[]>([])

  // a abertura vale uma vez; a próxima entrada volta ao Dia
  useEffect(() => { dietaAbertura.vista = 'dia' }, [])
  // a cada troca de tela, o foco vai para o título (leitor de tela ouve onde está) e a rolagem volta ao topo
  const primeira = useRef(true)
  useEffect(() => {
    if (primeira.current) { primeira.current = false; return }
    if (ehAba(vista)) return
    titulo.current?.focus()
    titulo.current?.closest('.screen')?.scrollTo(0, 0)
  }, [vista])

  const ir = (v: VistaDieta) => { setMais(false); setVista(v) }
  const voltarHoje = () => ctx.irPara('hoje')

  if (dieta.carregando) {
    return (
      <div aria-busy="true">
        <p className="sr" role="status">Carregando a dieta...</p>
        <div className="esq" style={{ height: 88 }} /><div className="esq" style={{ height: 220 }} /><div className="esq" style={{ height: 120 }} />
      </div>
    )
  }
  if (!dieta.db) {
    return (
      <>
        <Topo titulo="Dieta" refTitulo={titulo} aoVoltar={voltarHoje} rotuloVoltar="Voltar para Hoje" />
        <div className="empty"><Icone nome="alert" /><b>Não consegui abrir a dieta</b>{dieta.erro ?? 'O navegador bloqueou o armazenamento.'} Saia da aba privativa ou libere o armazenamento do site e recarregue.</div>
      </>
    )
  }

  if (vista === 'importar') {
    return (
      <DietaImportar ctx={ctx} dieta={dieta} refTitulo={titulo}
        aoVoltar={() => (dieta.plano ? ir('plano') : voltarHoje())}
        aoLer={(r) => { setLido(r); ir('conferir') }} />
    )
  }
  if (vista === 'conferir' && (lido || dieta.plano)) {
    return (
      <DietaConferencia ctx={ctx} dieta={dieta} refTitulo={titulo} plano={lido?.plano ?? dieta.plano!.plano} novo={lido !== null} avisos={lido?.avisos ?? []}
        aoVoltar={() => (lido ? ir('importar') : ir('plano'))}
        aoTerminar={() => { const eraNovo = lido !== null; setLido(null); ir(eraNovo ? 'dia' : 'plano') }} />
    )
  }
  if (vista === 'sobre') return <Sobre refTitulo={titulo} aoVoltar={() => ir(dieta.plano ? 'dia' : 'importar')} />

  const aba: Aba | null = ehAba(vista) ? vista : null
  const moverAba = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const j = (i + d + ABAS.length) % ABAS.length
    abas.current[j]?.focus()
    ir(ABAS[j].id)
  }

  return (
    <>
      <div className="chead dt-cab">
        <button type="button" className="back" onClick={voltarHoje} aria-label="Voltar para Hoje"><Icone nome="back" /></button>
        <div className="sp">
          <h1 ref={titulo} tabIndex={-1} className="t2">Dieta</h1>
          {dieta.plano && <p className="dt-sub">Plano do nutricionista, {dataBr(dieta.plano.data)}</p>}
        </div>
        <button type="button" className="back" aria-haspopup="dialog" aria-label="Mais opções: plano, tabela de alimentos e sobre" onClick={() => setMais(true)}><Icone nome="mais" /></button>
      </div>

      {!dieta.plano && vista !== 'alimentos' ? (
        <section className="card dt-vazio">
          <Icone nome="doc" />
          <h2 className="dt-h">Nenhum plano ainda</h2>
          <p className="mut">Importe o PDF que o nutricionista mandou. Eu leio, você confere e pronto.</p>
          <button type="button" className="cta" onClick={() => ir('importar')}><Icone nome="upload" />Importar plano</button>
        </section>
      ) : (
        <>
          {dieta.plano && (
            <div className="dt-abas" role="tablist" aria-label="Partes da dieta">
              {ABAS.map((a, i) => (
                <button key={a.id} ref={(el) => { abas.current[i] = el }} type="button" role="tab" id={`dt-aba-${a.id}`} aria-selected={aba === a.id}
                  aria-controls={aba === a.id ? 'dt-painel' : undefined} tabIndex={aba === a.id || (!aba && i === 0) ? 0 : -1}
                  onClick={() => ir(a.id)} onKeyDown={(e) => moverAba(e, i)}>
                  <Icone nome={a.icone} />{a.nome}
                </button>
              ))}
            </div>
          )}
          {aba ? (
            <div id="dt-painel" role="tabpanel" aria-labelledby={`dt-aba-${aba}`}>
              {aba === 'dia' && <DietaDia ctx={ctx} dieta={dieta} aoIr={ir} />}
              {aba === 'analise' && <DietaAnalise ctx={ctx} dieta={dieta} />}
              {aba === 'peso' && <DietaPeso ctx={ctx} dieta={dieta} />}
            </div>
          ) : (
            <div>
              {dieta.plano && <button type="button" className="ghost dt-volta" onClick={() => ir('dia')}><Icone nome="back" />Voltar ao dia</button>}
              {vista === 'plano' && <DietaPlano ctx={ctx} dieta={dieta} aoConferir={() => ir('conferir')} aoImportar={() => ir('importar')} />}
              {vista === 'alimentos' && <DietaAlimentos ctx={ctx} dieta={dieta} />}
            </div>
          )}
        </>
      )}

      <Dialogo aberto={mais} aoFechar={() => setMais(false)} titulo="Mais da dieta" idTitulo="dlg-dieta-mais">
        <div className="dt-menu">
          <button type="button" onClick={() => ir('plano')} disabled={!dieta.plano}><Icone nome="doc" /><span>Plano do nutricionista<small>{dieta.plano ? 'Ver, conferir ou corrigir o plano' : 'Importe um plano primeiro'}</small></span></button>
          <button type="button" onClick={() => ir('alimentos')}><Icone nome="folha" /><span>Tabela de alimentos<small>Valores e pesos das medidas</small></span></button>
          <button type="button" onClick={() => ir('sobre')}><Icone nome="info" /><span>Sobre os valores<small>O que é estimativa e de onde vêm os números</small></span></button>
        </div>
        <div className="acoes"><button type="button" className="btn2" onClick={() => setMais(false)}>Fechar</button></div>
      </Dialogo>
    </>
  )
}

function Sobre({ refTitulo, aoVoltar }: { refTitulo: React.RefObject<HTMLHeadingElement | null>; aoVoltar: () => void }) {
  return (
    <>
      <Topo titulo="Sobre os valores" refTitulo={refTitulo} aoVoltar={aoVoltar} />
      <div className="dt-largura">
        <div className="banner neutro"><Icone nome="info" /><span>{AVISO_ESTIMATIVA}</span></div>
        <section className="card dt-texto">
          <h2 className="dt-h">O que é estimativa</h2>
          <ul>
            <li>As calorias e os nutrientes vêm de tabelas de alimentos, não do seu prato. A mesma comida varia de marca, de receita e de preparo.</li>
            <li>Medidas sem peso no plano (fatia, folha, colher) usam um peso comum. Você vê e muda esse peso na conferência e na tabela de alimentos.</li>
            <li>Quando a tabela não mede um nutriente, aparece "sem dado", nunca zero.</li>
            <li>Os percentuais dos macros usam 4 kcal por grama de proteína e de carboidrato e 9 kcal por grama de gordura.</li>
            <li>O plano e os registros ficam só neste aparelho. O PDF é lido aqui e não vai para lugar nenhum. Para não perder, exporte em Ajustes.</li>
          </ul>
        </section>
        <section className="card dt-texto">
          <h2 className="dt-h">De onde vêm os valores</h2>
          {CREDITOS_FONTES.map((c) => <p key={c.titulo}><b>{c.titulo}.</b> {c.texto}</p>)}
        </section>
      </div>
    </>
  )
}
