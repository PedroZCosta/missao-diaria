import { useMemo } from 'react'
import { Icone } from '../componentes/Icone'
import { nomeDaCelula, NOME_DIA_SEMANA, ocorrencias, ORDEM_SEMANA, type Ocorrencia, type OcorrenciaMarcada } from '../dominio/agenda'
import { corDaArea, type ConfigAreas } from '../dominio/areas'
import type { AgendaEvent } from '../dominio/tipos'
import { LinhaOcorrencia } from './AgendaFolha'
import '../estilos-lotes/lote6.css'

const LETRA_DIA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
/** Teto de principais mostrados numa célula (RN248). */
const TETO = 3

/**
 * Grade do mês, de segunda a domingo, só com os eventos principais (RN247, RN248). Só desenha: quem calcula os dias, as ocorrências
 * e abre a folha do dia é a aba. `mes` é o mês mostrado (AAAA-MM); os dias de fora dele aparecem esmaecidos e também são tocáveis.
 * A partir de 1024 px (`largo`) a célula mostra hora e título; abaixo, um ponto por principal na cor da área.
 * Com `eventos`, os dias que têm outros eventos ganham um ponto cinza (abaixo de 1024 px) ou "N outros" (a partir de 1024 px).
 */
export function AgendaMes({ dias, mes, dia, hojeCivil, principais, largo, areas, eventos, aoAbrirDia }: {
  areas: ConfigAreas
  /** Todos os eventos, para marcar os dias com eventos que não são principais. */
  eventos?: readonly AgendaEvent[]
  dias: string[]
  mes: string
  dia: string
  hojeCivil: string
  principais: Map<string, Ocorrencia[]>
  largo: boolean
  aoAbrirDia: (dia: string) => void
}) {
  // o aviso de mês vazio conta só os dias do próprio mês (RN250)
  const semPrincipal = !dias.some((d) => d.startsWith(mes) && principais.has(d))
  // quantos eventos não principais cada dia mostrado tem
  const outros = useMemo(() => {
    const mapa = new Map<string, number>()
    if (!eventos || !dias.length) return mapa
    const de = dias[0], ate = dias[dias.length - 1]
    for (const o of ocorrencias(eventos.filter((e) => e.featured !== true), de, ate)) {
      if (o.day >= de && o.day <= ate) mapa.set(o.day, (mapa.get(o.day) ?? 0) + 1)
    }
    return mapa
  }, [eventos, dias])
  const comOutros = dias.some((d) => d.startsWith(mes) && outros.has(d))
  return (
    <div className="mes">
      <div className="meshd">
        {ORDEM_SEMANA.map((d) => (
          <span key={d}><span aria-hidden="true">{largo ? NOME_DIA_SEMANA[d].slice(0, 3) : LETRA_DIA[d]}</span><span className="sr">{NOME_DIA_SEMANA[d]}</span></span>
        ))}
      </div>
      <div className="mesgr" style={{ ['--linhas' as string]: dias.length / 7 }}>
        {dias.map((d) => {
          const lista = principais.get(d) ?? []
          // com mais de 3, a célula larga troca a terceira linha por "mais N"
          const linhas = lista.length > TETO ? lista.slice(0, TETO - 1) : lista
          const nOutros = outros.get(d) ?? 0
          const textoOutros = nOutros ? `, mais ${nOutros} ${nOutros === 1 ? 'outro evento' : 'outros eventos'}` : ''
          return (
            <button key={d} type="button" className={`mescel ${d.startsWith(mes) ? '' : 'fora'} ${d === dia ? 'sel' : ''}`}
              aria-current={d === hojeCivil ? 'date' : undefined} aria-label={`${nomeDaCelula(d, lista)}${textoOutros}${d === hojeCivil ? ', hoje' : ''}`} onClick={() => aoAbrirDia(d)}>
              <b className="num" aria-hidden="true">{+d.slice(8, 10)}</b>
              {largo ? (
                <span className="mesevs" aria-hidden="true">
                  {linhas.map((o) => (
                    <span key={`${o.evento_id}|${o.chave}`} className="mesev" style={{ ['--c' as string]: corDaArea(o.area_slug, areas) }}><i className="num">{o.start}</i> {o.title}</span>
                  ))}
                  {lista.length > TETO && <span className="mesmais">mais {lista.length - linhas.length}</span>}
                  {nOutros > 0 && <span className="mesmais">{nOutros} {nOutros === 1 ? 'outro' : 'outros'}</span>}
                </span>
              ) : (
                <span className="mespts" aria-hidden="true">
                  {lista.slice(0, TETO).map((o) => <i key={`${o.evento_id}|${o.chave}`} style={{ ['--c' as string]: corDaArea(o.area_slug, areas) }} />)}
                  {lista.length > TETO && <em>+</em>}
                  {nOutros > 0 && lista.length < TETO && <i className="outro" />}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {semPrincipal && (
        <p className="mesvazio" role="status"><Icone nome="star" /><b>Nenhum evento principal neste mês.</b>
          {comOutros && (largo ? 'Os outros eventos aparecem em cinza nos dias. ' : 'Os dias com ponto cinza têm outros eventos. ')}
          Abra um evento e toque na estrela para ele aparecer aqui.</p>
      )}
    </div>
  )
}

/**
 * Folha do dia aberta a partir do mês (RN249): a lista completa do dia, com os principais primeiro e os outros depois, cada grupo
 * em ordem de início. Os rótulos só aparecem quando há os dois grupos.
 */
export function FolhaDoDia({ lista, areas, aoAbrir, aoCriar, aoAbrirDia }: {
  lista: OcorrenciaMarcada[]
  areas: ConfigAreas
  aoAbrir: (o: OcorrenciaMarcada) => void
  aoCriar: () => void
  aoAbrirDia: () => void
}) {
  const principais = lista.filter((o) => o.principal)
  const outros = lista.filter((o) => !o.principal)
  const comRotulo = principais.length > 0 && outros.length > 0
  const grupo = (titulo: string, itens: OcorrenciaMarcada[]) => itens.length > 0 && (
    <section aria-label={titulo}>
      {comRotulo && <h4 className="mesgrupo">{titulo}</h4>}
      {itens.map((o) => <LinhaOcorrencia key={`${o.evento_id}|${o.chave}`} o={o} areas={areas} aoAbrir={aoAbrir} />)}
    </section>
  )
  return (
    <>
      {lista.length ? (
        <div className="mesdia">{grupo('Principais', principais)}{grupo('Outros', outros)}</div>
      ) : (
        <div className="empty mesnada">
          <Icone nome="calendar" />
          <b>Nada marcado neste dia.</b>
          <button type="button" className="ghost" onClick={aoCriar}>Criar evento</button>
        </div>
      )}
      <div className="acoes">
        {lista.length > 0 && <button type="button" className="cta" onClick={aoCriar}><Icone nome="plus" />Novo evento</button>}
        <button type="button" className="btn2" onClick={aoAbrirDia}>Abrir o dia</button>
      </div>
    </>
  )
}
