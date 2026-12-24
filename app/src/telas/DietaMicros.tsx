import { Icone } from '../componentes/Icone'
import { avaliarMicronutrientes, MICROS_A_VISTA, MICROS_DEMAIS, type AvaliacaoMicro, type Totais } from '../dominio/dieta'
import { fmt, fmtNutri } from './dieta-dia-contas'

/** Escala da barra sem limite: vai até 150% da referência, com o traço nos 100%. */
const ESCALA = 150

function LinhaMicro({ a }: { a: AvaliacaoMicro }) {
  if (a.valor === null || a.percentual === null) {
    return (
      <div className="dt-micro">
        <div className="dt-micro-l"><span>{a.nome}</span><span className="mut">sem dado</span></div>
        <p className="dt-cap">A tabela usada não tem esse valor para estes alimentos. Não é zero; só não foi medido.</p>
      </div>
    )
  }
  const lim = a.limite
  const alvo = lim ?? a.referencia
  const largura = Math.min(100, lim ? a.percentual : (a.percentual / ESCALA) * 100)
  const alto = a.situacao === 'acima-do-limite'
  const baixo = a.situacao === 'abaixo'
  const pct = `${fmt(a.percentual)}%`
  return (
    <div className="dt-micro">
      <div className="dt-micro-l">
        <span>{a.nome}{a.parcial && <span className="mut"> *</span>}</span>
        <span><b>{fmtNutri(a.valor)}</b> <span className="mut">de {fmt(alvo, alvo < 10 ? 1 : 0)} {a.unidade}{lim ? ' (limite)' : ''} · {pct}</span></span>
      </div>
      <div className={`dt-barra ${alto ? 'dt-alto' : baixo ? 'dt-baixo' : ''}`} role="img" aria-label={`${a.nome}: ${pct} ${lim ? 'do limite' : 'da referência'}`}>
        <i style={{ width: `${largura}%` }} />
        {!lim && <span className="dt-m100" style={{ left: `${(100 / ESCALA) * 100}%` }} />}
      </div>
      {alto && <p className="dt-aviso-t dt-alto"><Icone nome="alert" />Acima do limite</p>}
      {baixo && <p className="dt-aviso-t"><Icone nome="info" />Abaixo de 70% da referência</p>}
    </div>
  )
}

/** Vitaminas e minerais contra a referência: cinco à vista, o resto em "Ver todos"; "sem dado" nunca vira zero. */
export function DietaMicros({ totais, titulo }: { totais: Totais; titulo: string }) {
  const vista = avaliarMicronutrientes(totais, MICROS_A_VISTA)
  const demais = avaliarMicronutrientes(totais, MICROS_DEMAIS)
  const parciais = [...vista, ...demais].filter((a) => a.parcial).map((a) => a.nome)
  return (
    <section className="card dt-card">
      <h2>{titulo}</h2>
      <p className="dt-cap">Barra em relação à referência diária para homem adulto; o traço marca 100%. No sódio, a barra vai até o limite.</p>
      {parciais.length > 0 && <p className="dt-cap dt-acima">* {parciais.join(', ')}: alguns alimentos não têm esse dado, então o total real tende a ser maior.</p>}
      {vista.map((a) => <LinhaMicro key={a.chave} a={a} />)}
      <details className="dt-det">
        <summary>Ver todos (mais {demais.length})</summary>
        {demais.map((a) => <LinhaMicro key={a.chave} a={a} />)}
      </details>
      <p className="dt-cap dt-acima">Sal adicionado no preparo não está contado.</p>
    </section>
  )
}
