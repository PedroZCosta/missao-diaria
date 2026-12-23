import { useState } from 'react'
import { Icone } from '../componentes/Icone'
import { MarcaMacro, RoscaMacros } from '../componentes/RoscaMacros'
import { DietaSeletorDia } from '../componentes/DietaSeletorDia'
import type { Ctx } from '../dados/contexto'
import type { EstadoDieta } from '../dados/dieta-estado'
import { pesosPorDia } from '../dados/derivados'
import { somarDias } from '../dominio/datas'
import {
  aderenciaSemana, diasDaSemanaAte, mediaDeTotais, percentuaisMacros, REFERENCIAS_DIARIAS, resumirDia,
  type ContextoDieta, type PlanoAlimentar, type RegistroRefeicao, type ResumoDia, type Totais,
} from '../dominio/dieta'
import { diaMes, fmt, NOMES_MOTIVO, textoDiferenca } from './dieta-dia-contas'
import { DietaMicros } from './DietaMicros'
import { EstadoDietaVazio } from './DietaDia'
import { IconeEstado, NOME_ESTADO } from './DietaRefeicao'

const MAC = [['prot', 'proteina', 'Proteína'], ['carb', 'carboidrato', 'Carboidrato'], ['gord', 'gordura', 'Gordura']] as const
type ChaveMacro = (typeof MAC)[number][1]
const PARA_CHAVE: Record<'prot' | 'carb' | 'gord', ChaveMacro> = { prot: 'proteina', carb: 'carboidrato', gord: 'gordura' }
const gramas = (t: Totais) => ({ prot: t.valores.proteina, carb: t.valores.carboidrato, gord: t.valores.gordura })


function AnaliseDia({ ctx, plano, registros, cd }: { ctx: Ctx; plano: PlanoAlimentar; registros: RegistroRefeicao[]; cd: ContextoDieta }) {
  const [dia, setDia] = useState(ctx.hoje)
  const [quer, setQuer] = useState<'plano' | 'comido'>('comido')
  const r = resumirDia(plano, dia, registros, cd)
  const tem = r.registradas.length > 0
  const base = tem ? quer : 'plano'
  const t = base === 'comido' ? r.comido : r.plano
  const meta = base === 'comido' ? r.plano : null
  const ultimoPeso = pesosPorDia(ctx.dados).at(-1) ?? null
  const kg = ultimoPeso?.kg ?? null
  const pc = percentuaisMacros(t)
  const porRef = plano.refeicoes.map((ref, i) => {
    const x = r.porRefeicao[i]
    return { ref, kcal: base === 'comido' ? x.comido?.valores.kcal ?? null : x.plano.valores.kcal }
  })
  const maxRef = Math.max(1, ...porRef.map((x) => x.kcal ?? 0))
  const fibraRef = REFERENCIAS_DIARIAS.fibra?.ref

  return (
    <>
      <DietaSeletorDia dia={dia} hoje={ctx.hoje} aoMudar={setDia} />
      {tem && (
        <div className="dt-segs">
          <span className="dt-rotulo">O que mostrar</span>
          <div className="segctl dt-seg" role="group" aria-label="O que mostrar">
            <button type="button" aria-pressed={base === 'plano'} onClick={() => setQuer('plano')}>Plano</button>
            <button type="button" aria-pressed={base === 'comido'} onClick={() => setQuer('comido')}>Comido</button>
          </div>
        </div>
      )}
      {base === 'comido' && !r.completo && (
        <div className="banner neutro dt-banner"><Icone nome="info" /><span>Só {r.registradas.length} de {plano.refeicoes.length} refeições registradas; o comido ainda está incompleto.</span></div>
      )}
      {!tem && <div className="banner neutro dt-banner"><Icone nome="info" /><span>Nada registrado neste dia ainda. A análise mostra o plano.</span></div>}
      <div className="dt-grade">
        <section className="card dt-claro dt-card">
          <h2>Macros {base === 'comido' ? 'comidos' : 'do plano'}</h2>
          <RoscaMacros {...gramas(t)} tamanho={168} legenda="abaixo" planoKcal={meta ? meta.valores.kcal : undefined}
            centro={{ valor: fmt(t.valores.kcal), rotulo: meta ? `de ${fmt(meta.valores.kcal)} kcal` : 'kcal' }}
            planoGramas={meta ? gramas(meta) : undefined}
            extraLegenda={kg ? (m) => `${fmt(t.valores[PARA_CHAVE[m]] / kg, 1)} g por kg` : undefined}
            rotuloLeitor={`${base === 'comido' ? 'Comido' : 'Plano'} do dia, ${fmt(t.valores.kcal)} kcal${meta ? ` de ${fmt(meta.valores.kcal)} do plano` : ''}`} />
          {meta && <p className="dt-cap dt-acima">O anel inteiro é o plano do dia; a parte cinza é o que ainda não foi comido.</p>}
          <table className="dt-tabela">
            <caption className="sr">Macros em gramas, parte das calorias e gramas por quilo de peso</caption>
            <thead><tr><th scope="col">Macro</th><th scope="col">Gramas</th><th scope="col">% das kcal</th>{kg && <th scope="col">g por kg</th>}</tr></thead>
            <tbody>
              {MAC.map(([m, k, nome]) => (
                <tr key={m}><td><MarcaMacro macro={m} />{nome}</td><td>{fmt(t.valores[k])}</td><td>{pc[k]}%</td>{kg && <td>{fmt(t.valores[k] / kg, 1)}</td>}</tr>
              ))}
              <tr><td>Fibra</td><td>{t.comDado.fibra ? fmt(t.valores.fibra) : 'sem dado'}</td><td colSpan={kg ? 2 : 1} className="mut">{fibraRef ? `meta de ${fibraRef} g` : ''}</td></tr>
            </tbody>
          </table>
          <p className="dt-cap dt-acima">
            Os percentuais usam 4, 4 e 9 kcal por grama de proteína, carboidrato e gordura, por isso a soma pode diferir um pouco do total.
            {ultimoPeso ? ` "g por kg" usa o último peso, ${fmt(ultimoPeso.kg, 1)} kg em ${diaMes(ultimoPeso.dia)}.` : ' Com um peso registrado, aparece também g por kg.'}
          </p>
        </section>
        <div className="dt-coluna">
          <section className="card dt-card">
            <h2>Por refeição</h2>
            {porRef.map(({ ref, kcal }) => (
              <div key={ref.id} className="dt-refbar">
                <div><span>{ref.hora} {ref.nome}</span><b className="num">{kcal === null ? 'sem registro' : `${fmt(kcal)} kcal`}</b></div>
                <div className="dt-barra" aria-hidden="true"><i style={{ width: `${((kcal ?? 0) / maxRef) * 100}%` }} /></div>
              </div>
            ))}
          </section>
          <DietaMicros totais={t} titulo="Vitaminas e minerais do dia" />
        </div>
      </div>
    </>
  )
}

const COR_ESTADO = { segui: 'var(--ok)', troquei: 'var(--agua)', sai: 'var(--mu2)' } as const

function GraficoCalorias({ dias }: { dias: ResumoDia[] }) {
  const W = 330, H = 170, pb = 26, pt = 14, x0 = 34
  const maxK = Math.max(2600, ...dias.map((d) => Math.max(d.comido.valores.kcal, d.plano.valores.kcal))) * 1.08
  const y = (v: number) => pt + (H - pt - pb) * (1 - v / maxK)
  const gx = (W - x0) / dias.length
  const bw = Math.min(30, gx - 8)
  return (
    <svg className="dt-graf" viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Calorias registradas por dia comparadas ao plano">
      {[1000, 2000, 3000].filter((v) => v < maxK).map((v) => (
        <g key={v}><path d={`M${x0},${y(v)} H${W}`} stroke="var(--line)" /><text x="0" y={y(v) + 3}>{fmt(v)}</text></g>
      ))}
      <path d={`M${x0},${H - pb} H${W}`} stroke="var(--line-strong)" />
      {dias.map((d, i) => {
        const cx = x0 + gx * i + gx / 2
        const v = d.comido.valores.kcal
        const h = Math.max(0, H - pb - y(v))
        const inc = !d.completo
        const algum = d.registradas.length > 0
        const rot = `${diaMes(d.dia)}: ${algum ? `${fmt(v)} kcal registradas${inc ? ', dia incompleto' : ''}` : 'sem registro'}, plano ${fmt(d.plano.valores.kcal)} kcal`
        return (
          <g key={d.dia} tabIndex={0} role="img" aria-label={rot}>
            <title>{rot}</title>
            <rect className="dt-alvo" x={cx - gx / 2 + 1} y={pt} width={gx - 2} height={H - pt - pb} fill="transparent" />
            {algum && h > 0 && (
              <rect x={cx - bw / 2} y={H - pb - h} width={bw} height={h} rx="4" fill={inc ? 'none' : 'var(--ac)'} stroke={inc ? 'var(--ac)' : 'none'} strokeDasharray={inc ? '3 3' : undefined} strokeWidth="1.6" />
            )}
            <path d={`M${cx - bw / 2 - 4},${y(d.plano.valores.kcal)} h${bw + 8}`} stroke="var(--tx)" strokeWidth="2" strokeDasharray="4 3" />
            <text x={cx} y={H - 8} textAnchor="middle">{diaMes(d.dia)}</text>
          </g>
        )
      })}
    </svg>
  )
}

function AnaliseSemana({ ctx, plano, registros, cd }: { ctx: Ctx; plano: PlanoAlimentar; registros: RegistroRefeicao[]; cd: ContextoDieta }) {
  const [qual, setQual] = useState(0)
  const fimDe = (w: number) => somarDias(ctx.hoje, -7 * w)
  const dias = diasDaSemanaAte(fimDe(qual))
  const resumos = dias.map((d) => resumirDia(plano, d, registros, cd))
  const completos = resumos.filter((r) => r.completo)
  const ad = aderenciaSemana(registros, dias, plano.refeicoes.length)
  const media = mediaDeTotais(completos.map((r) => r.comido))
  const mediaPlano = completos.length ? completos.reduce((s, r) => s + r.plano.valores.kcal, 0) / completos.length : 0
  const rotSemana = (w: number) => { const d = diasDaSemanaAte(fimDe(w)); return `${diaMes(d[0])} a ${diaMes(d[6])}` }

  return (
    <>
      <div className="segctl dt-seg" role="group" aria-label="Semana" style={{ alignSelf: 'flex-start' }}>
        {[0, 1].map((w) => <button key={w} type="button" aria-pressed={qual === w} onClick={() => setQual(w)}>{rotSemana(w)}</button>)}
      </div>
      <div className="dt-grade">
        <section className="card dt-card">
          <h2>Refeições no plano</h2>
          {ad.registradas === 0 ? (
            <p className="dt-corpo">Nenhuma refeição registrada nesta semana ainda.</p>
          ) : (
            <p className="dt-corpo"><b className="num">{ad.noPlano} de {ad.registradas}</b> refeições registradas ficaram no plano nesta semana{ad.semRegistro > 0 ? ` (de ${ad.possiveis} possíveis, ${ad.semRegistro} sem registro)` : ''}.</p>
          )}
          <div className="dt-pilhabar" role="img" aria-label={`${ad.segui} seguidas, ${ad.troquei} com troca, ${ad.sai} fora do plano`}>
            {(['segui', 'troquei', 'sai'] as const).map((k) => (ad[k] ? <i key={k} style={{ flex: ad[k], background: COR_ESTADO[k] }} /> : null))}
          </div>
          <div className="dt-contagem">
            {(['segui', 'troquei', 'sai'] as const).map((k) => (
              <div key={k}><span className={`dt-estado st-${k}`}><IconeEstado estado={k} />{NOME_ESTADO[k]}</span><b>{ad[k]}</b></div>
            ))}
          </div>
          {ad.motivos.length > 0 && (
            <>
              <h3>Quando saiu do plano ou trocou</h3>
              <ol className="dt-motivos">
                {ad.motivos.map((m) => <li key={m.motivo}>{NOMES_MOTIVO[m.motivo]}: {m.vezes} {m.vezes === 1 ? 'vez' : 'vezes'}</li>)}
              </ol>
            </>
          )}
          <p className="dt-cap dt-acima">Sem sequência que zera: um dia fora do plano não apaga a semana.</p>
        </section>
        <section className="card dt-card">
          <h2>Calorias por dia</h2>
          <GraficoCalorias dias={resumos} />
          <div className="dt-legenda" aria-hidden="true">
            <span><svg width="14" height="12"><rect width="14" height="12" rx="3" fill="var(--ac)" /></svg>comido (dia completo)</span>
            <span><svg width="14" height="12"><rect x="1" y="1" width="12" height="10" rx="3" fill="none" stroke="var(--ac)" strokeDasharray="3 3" /></svg>dia incompleto</span>
            <span><svg width="18" height="4"><path d="M0,2 H18" stroke="var(--tx)" strokeWidth="2" strokeDasharray="4 3" /></svg>plano</span>
          </div>
          {completos.length > 0 ? (
            <>
              <p className="dt-corpo dt-acima">Média dos {completos.length} {completos.length === 1 ? 'dia completo' : 'dias completos'}: <b className="num">{fmt(media.valores.kcal)} kcal</b>, que {textoDiferenca(media.valores.kcal - mediaPlano, 'do plano médio')}.</p>
              <div className="dt-acima">
                <RoscaMacros {...gramas(media)} tamanho={72} rotuloLeitor="Macros médios dos dias completos" />
              </div>
            </>
          ) : <p className="dt-corpo dt-acima">Sem dias completos nesta semana para a média.</p>}
        </section>
        {completos.length > 0 && <div className="dt-largo"><DietaMicros totais={media} titulo="Vitaminas e minerais, média dos dias completos" /></div>}
      </div>
    </>
  )
}

export function DietaAnalise({ ctx, dieta }: { ctx: Ctx; dieta: EstadoDieta }) {
  const [modo, setModo] = useState<'dia' | 'semana'>('dia')
  const { plano: salvo, ctx: cd } = dieta
  if (!salvo || !cd) return <EstadoDietaVazio dieta={dieta} />
  return (
    <div className="dt-pilha">
      <div className="segctl dt-seg" role="group" aria-label="Período" style={{ alignSelf: 'flex-start' }}>
        <button type="button" aria-pressed={modo === 'dia'} onClick={() => setModo('dia')}>Dia</button>
        <button type="button" aria-pressed={modo === 'semana'} onClick={() => setModo('semana')}>Semana</button>
      </div>
      {modo === 'dia'
        ? <AnaliseDia ctx={ctx} plano={salvo.plano} registros={dieta.registros} cd={cd} />
        : <AnaliseSemana ctx={ctx} plano={salvo.plano} registros={dieta.registros} cd={cd} />}
    </div>
  )
}
