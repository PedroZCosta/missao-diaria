import { useState } from 'react'
import { Icone, type NomeIcone } from '../componentes/Icone'
import { BarraMacros, RoscaMacros } from '../componentes/RoscaMacros'
import {
  calcularItens, comidoDaRefeicao, escolhasPadrao, totalItens, varianteEscolhida,
  type ContextoDieta, type EscolhasRefeicao, type EstadoRefeicao, type ItemCalculado, type RefeicaoPlano, type RegistroRefeicao,
  nomeDeExibicao,
} from '../dominio/dieta'
import { fmt, modoSaida, NOMES_MOTIVO, quantidadeCurta, rotuloVariante, textoDiferenca, textoExtra } from './dieta-dia-contas'

export const NOME_ESTADO: Record<EstadoRefeicao, string> = { segui: 'Segui o plano', troquei: 'Troquei', sai: 'Saí do plano' }
const BOTAO_ESTADO: Record<EstadoRefeicao, string> = { segui: 'Segui', troquei: 'Troquei', sai: 'Saí do plano' }
const ICONE_ESTADO: Record<EstadoRefeicao, NomeIcone> = { segui: 'check', troquei: 'troca', sai: 'desvio' }

export function IconeEstado({ estado }: { estado: EstadoRefeicao }) {
  return <Icone nome={ICONE_ESTADO[estado]} />
}

function LinhaItem({ x, aoTrocar }: { x: ItemCalculado; aoTrocar: (() => void) | null }) {
  const [aberto, setAberto] = useState(false)
  const nome = nomeDeExibicao(x.opcao.opcao.nome)
  const n = x.nutrientes
  const un = x.opcao.alimento?.unidade ?? 'g'
  const ops = x.item.opcoes.length
  const v = (k: number | null) => (k === null ? 'sem dado' : `${fmt(k, 1)} g`)
  return (
    <div className="dt-linha-it">
      <button type="button" className="dt-linha-it-tg" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
        <span className="dt-linha-it-nm">{nome}</span>
        <span className="dt-linha-it-q">
          {x.assado && x.gramasPesar !== null && x.gramas !== null
            ? <><b>{fmt(x.gramasPesar)} {un} assado</b> <span>(igual a {fmt(x.gramas)} {un} cozido)</span></>
            : <b>{quantidadeCurta(x.opcao.opcao, x.gramas, un)}</b>}
          {x.gramas === null && <span> · peso a conferir</span>}
        </span>
      </button>
      <div className="dt-linha-it-vk">
        <b>{n.kcal === null ? 'sem dado' : `${fmt(n.kcal)} kcal`}</b>
        {aoTrocar && (
          <button type="button" className="ghost dt-troca-op" aria-label={ops > 1 ? `Trocar ${nome} por outra das ${ops} opções` : `Preparo de ${nome}`} onClick={aoTrocar}>
            {ops > 1 ? `Trocar, ${ops} opções` : 'Assado?'}
          </button>
        )}
      </div>
      {aberto && (
        <p className="dt-linha-it-det">Proteína {v(n.proteina)} · Carboidrato {v(n.carboidrato)} · Gordura {v(n.gordura)} · Fibra {v(n.fibra)}</p>
      )}
    </div>
  )
}

/** Cartão de uma refeição no dia: plano com as escolhas, o que comer, e os três botões de registro. */
export function DietaRefeicao(p: {
  refeicao: RefeicaoPlano
  registro: RegistroRefeicao | undefined
  cd: ContextoDieta
  foco: 'atrasada' | 'proxima' | null
  aberto: boolean
  aoAlternar: () => void
  aoMudarEscolhas: (e: EscolhasRefeicao) => void
  aoTrocarItem: (indice: number) => void
  aoSegui: () => void
  aoRegistrar: (estado: 'troquei' | 'sai') => void
}) {
  const { refeicao: r, registro: reg, cd } = p
  const escolhas = reg?.escolhas ?? escolhasPadrao()
  const vi = varianteEscolhida(r, escolhas)
  const itens = calcularItens(r, escolhas, cd)
  const t = totalItens(itens)
  const kcal = t.valores.kcal
  const estado = reg?.estado ?? null
  const idNome = `dt-ref-${r.id}`
  const g = { prot: t.valores.proteina, carb: t.valores.carboidrato, gord: t.valores.gordura }

  let registroTexto = null
  if (reg && (estado === 'troquei' || estado === 'sai')) {
    const comido = comidoDaRefeicao(r, reg, cd)?.valores.kcal ?? 0
    const fora = estado === 'troquei' ? itens.filter((i) => reg.desmarcados.includes(i.indice)).map((i) => nomeDeExibicao(i.opcao.opcao.nome)) : []
    const nomeAlimento = (id: string) => nomeDeExibicao(cd.tabela.get(id)?.nome ?? 'Alimento')
    const extras = reg.extras.map((e) => textoExtra(e, nomeAlimento))
    const rotuloExtras = estado === 'sai' && modoSaida(reg.desmarcados, itens.length) === 'mais' ? 'Comeu a mais' : 'Comeu no lugar'
    registroTexto = (
      <div className="dt-registro">
        {fora.length > 0 && <p><b>Não comeu:</b> {fora.join(', ')}</p>}
        {extras.length > 0 && <p><b>{rotuloExtras}:</b> {extras.join('; ')}</p>}
        {reg.motivo && <p><b>Motivo:</b> {NOMES_MOTIVO[reg.motivo].toLowerCase()}</p>}
        <p style={{ marginTop: 4 }}>Comido {fmt(comido)} kcal: {textoDiferenca(comido - kcal, 'do plano da refeição')}.</p>
        <button type="button" className="ghost" onClick={() => p.aoRegistrar(estado)}><Icone nome="lapis" />Editar registro</button>
      </div>
    )
  }

  return (
    <section className={`card dt-claro dt-ref ${p.foco ? 'dt-foco' : ''}`} aria-labelledby={idNome} data-refeicao={r.id}>
      {p.foco && (
        <p className="dt-agora"><Icone nome="clock" />{p.foco === 'atrasada' ? 'Ainda não marcada' : 'Próxima refeição'}</p>
      )}
      <div className="dt-topo">
        <div className="sp">
          <p className="dt-hora"><Icone nome="clock" />{r.hora}</p>
          <h3 className="dt-nome" id={idNome}>{r.nome}</h3>
        </div>
        <div className="dt-kc">
          <b>{fmt(kcal)}</b> kcal
          <span className="dt-kc-s">
            {estado ? <span className={`dt-estado st-${estado}`}><IconeEstado estado={estado} />{NOME_ESTADO[estado]}</span> : 'a registrar'}
          </span>
        </div>
      </div>
      <BarraMacros {...g} rotuloLeitor={`${r.nome}, ${fmt(kcal)} kcal no plano`} />
      {r.variantes.length > 1 && (
        <div className="segctl dt-seg dt-variantes" role="group" aria-label={`Versão do ${r.nome}`}>
          {r.variantes.map((v, i) => (
            <button key={i} type="button" aria-pressed={vi === i} onClick={() => { if (vi !== i) p.aoMudarEscolhas({ variante: i, opcoes: {}, assado: {} }) }}>{rotuloVariante(v.nome)}</button>
          ))}
        </div>
      )}
      <button type="button" className="ghost dt-abrir" aria-expanded={p.aberto} onClick={p.aoAlternar}>
        {p.aberto ? 'Esconder o que comer' : `O que comer (${itens.length} ${itens.length === 1 ? 'item' : 'itens'})`}
      </button>
      {p.aberto && (
        <div className="dt-oque">
          <RoscaMacros {...g} tamanho={76} centro={{ valor: fmt(kcal), rotulo: 'kcal' }} rotuloLeitor={`${r.nome}, ${fmt(kcal)} kcal`} />
          <div className="dt-itens">
            {itens.map((x) => (
              <LinhaItem key={`${vi}-${x.indice}`} x={x} aoTrocar={x.item.opcoes.length > 1 || x.item.carboidrato ? () => p.aoTrocarItem(x.indice) : null} />
            ))}
          </div>
          {r.observacoes.map((o, i) => (
            <div key={i} className="dt-obs"><Icone nome="chat" /><span><b>Do nutricionista:</b> {o}</span></div>
          ))}
        </div>
      )}
      <div className="dt-status" role="group" aria-label={`Como foi o ${r.nome}`}>
        {(['segui', 'troquei', 'sai'] as const).map((s) => (
          <button key={s} type="button" className={`dt-${s}`} aria-pressed={estado === s}
            onClick={() => (s === 'segui' ? p.aoSegui() : p.aoRegistrar(s))}>
            <IconeEstado estado={s} />
            {BOTAO_ESTADO[s]}
            {estado === s && <small>marcado</small>}
          </button>
        ))}
      </div>
      {registroTexto}
    </section>
  )
}
