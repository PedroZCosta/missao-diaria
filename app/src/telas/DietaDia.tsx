import { useEffect, useState } from 'react'
import { Icone } from '../componentes/Icone'
import { RoscaMacros } from '../componentes/RoscaMacros'
import { DietaSeletorDia } from '../componentes/DietaSeletorDia'
import type { Ctx } from '../dados/contexto'
import { dietaAbertura, type EstadoDieta, type VistaDieta } from '../dados/dieta-estado'
import { apagarRegistro, salvarRegistro } from '../dados/dieta'
import { localDe } from '../dominio/datas'
import {
  comidoDaRefeicao, escolhasPadrao, novoRegistro, resumirDia, totalDiaPlano, totalRefeicao,
  type EscolhasRefeicao, type RefeicaoPlano, type RegistroRefeicao,
} from '../dominio/dieta'
import { fmt, nomeCurto, refeicaoPendente, textoDiferenca } from './dieta-dia-contas'
import { DietaRefeicao } from './DietaRefeicao'
import { DietaFolhaOpcoes } from './DietaFolhaOpcoes'
import { DietaFolhaRegistro, type RascunhoRegistro } from './DietaFolhaRegistro'

/** Estados da Dieta que não são a tela pronta: carregando, erro, sem plano, tabela ainda carregando. */
export function EstadoDietaVazio({ dieta }: { dieta: EstadoDieta }) {
  if (dieta.erro) return <div className="banner" role="alert"><Icone nome="alert" /><span>{dieta.erro}</span></div>
  if (dieta.carregando) return <p className="help" role="status">Abrindo a dieta…</p>
  if (!dieta.plano) return <div className="empty"><b>Nenhum plano ainda</b>Importe o PDF do nutricionista para ver as refeições do dia.</div>
  return <p className="help" role="status">Carregando a tabela de alimentos…</p>
}

export function DietaDia({ ctx, dieta, aoIr }: { ctx: Ctx; dieta: EstadoDieta; aoIr: (v: VistaDieta) => void }) {
  const hoje = ctx.hoje
  const [dia, setDia] = useState(hoje)
  // "Outro registro" no Hoje abre o Dia com aquela refeição aberta e à vista; a marca é lida uma vez e limpa
  const [pedida] = useState(() => dietaAbertura.refeicaoId)
  const [abertos, setAbertos] = useState<Record<string, boolean>>(() => (pedida ? { [`${hoje}:${pedida}`]: true } : {}))
  const [opcoes, setOpcoes] = useState<{ refeicaoId: string; indice: number } | null>(null)
  const [folha, setFolha] = useState<{ refeicaoId: string; estado: 'troquei' | 'sai'; vez: number } | null>(null)
  const prontoParaRolar = !!dieta.ctx && !!dieta.plano
  useEffect(() => {
    if (!pedida || !prontoParaRolar) return
    dietaAbertura.refeicaoId = null
    document.querySelector(`[data-refeicao="${pedida}"]`)?.scrollIntoView({ block: 'start' })
  }, [pedida, prontoParaRolar])

  const { db, plano: salvo, ctx: cd } = dieta
  if (!salvo || !cd || !db) return <EstadoDietaVazio dieta={dieta} />
  const plano = salvo.plano
  const doDia = dieta.registros.filter((r) => r.dia === dia)
  const regDe = (refeicaoId: string) => doDia.find((r) => r.refeicaoId === refeicaoId)
  const resumo = resumirDia(plano, dia, dieta.registros, cd)
  const padrao = totalDiaPlano(plano, {}, cd).total.valores.kcal
  const pendente = refeicaoPendente(plano, doDia, dia, hoje, localDe(ctx.agora).hora)
  const horaAgora = localDe(ctx.agora).hora

  // o aviso com "Desfazer" fica o tempo padrão do app, como nas outras telas
  const avisar = (texto: string, desfazer: () => void) => ctx.avisarComAcao(texto, 'Desfazer', desfazer)
  const desfazer = async (id: string, anterior: RegistroRefeicao | null) => {
    try {
      if (anterior) await salvarRegistro(db, anterior)
      else await apagarRegistro(db, id)
      await dieta.recarregar()
      ctx.avisar('Desfeito.')
    } catch {
      ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
    }
  }
  const gravar = async (r: RegistroRefeicao) => {
    try {
      const anterior = await salvarRegistro(db, r)
      await dieta.recarregar()
      return { ok: true as const, anterior }
    } catch {
      ctx.avisar('Não consegui salvar. Tente de novo.', 'erro')
      return { ok: false as const, anterior: null }
    }
  }

  const mudarEscolhas = async (ref: RefeicaoPlano, escolhas: EscolhasRefeicao) => {
    const atual = regDe(ref.id)
    await gravar(atual
      ? { ...atual, escolhas, atualizadoEm: new Date().toISOString() }
      : novoRegistro({ dia, refeicaoId: ref.id, planoId: salvo.id, estado: null, escolhas, agora: new Date() }))
  }
  const segui = async (ref: RefeicaoPlano) => {
    const atual = regDe(ref.id)
    const tirar = atual?.estado === 'segui'
    const novo: RegistroRefeicao = tirar && atual
      ? { ...atual, estado: null, desmarcados: [], extras: [], motivo: null, atualizadoEm: new Date().toISOString() }
      : novoRegistro({ dia, refeicaoId: ref.id, planoId: salvo.id, estado: 'segui', escolhas: atual?.escolhas ?? escolhasPadrao(), agora: new Date() })
    const r = await gravar(novo)
    if (!r.ok) return
    avisar(`${nomeCurto(ref.nome)}: ${tirar ? 'marcação tirada' : 'segui o plano'}.`, () => void desfazer(novo.id, r.anterior))
  }
  const salvarFolha = async (ref: RefeicaoPlano, estado: 'troquei' | 'sai', rasc: RascunhoRegistro) => {
    const novo = novoRegistro({ dia, refeicaoId: ref.id, planoId: salvo.id, estado, agora: new Date(), ...rasc })
    const r = await gravar(novo)
    if (!r.ok) return
    const comido = comidoDaRefeicao(ref, novo, cd)?.valores.kcal ?? 0
    const doPlano = totalRefeicao(ref, rasc.escolhas, cd).valores.kcal
    avisar(`${nomeCurto(ref.nome)}: ${textoDiferenca(comido - doPlano)}.`, () => void desfazer(novo.id, r.anterior))
  }
  const apagarFolha = async (ref: RefeicaoPlano) => {
    const atual = regDe(ref.id)
    if (!atual) return
    const r = await gravar({ ...atual, estado: null, desmarcados: [], extras: [], motivo: null, atualizadoEm: new Date().toISOString() })
    if (r.ok) avisar(`${nomeCurto(ref.nome)}: registro apagado.`, () => void desfazer(atual.id, r.anterior))
  }

  const tem = resumo.registradas.length > 0
  const base = tem ? resumo.comido : resumo.plano
  const pk = resumo.plano.valores.kcal
  const rOpc = opcoes ? plano.refeicoes.find((r) => r.id === opcoes.refeicaoId) : undefined
  const rFolha = folha ? plano.refeicoes.find((r) => r.id === folha.refeicaoId) : undefined

  return (
    <div className="dt-pilha">
      <DietaSeletorDia dia={dia} hoje={hoje} aoMudar={(d) => { setDia(d); setOpcoes(null); setFolha(null) }} />
      <div className="dt-grade">
        <section className="card dt-claro dt-resumo-dia dt-largo" aria-label="Resumo do dia">
          <span className="dt-rotulo">{tem ? `Comido, ${resumo.registradas.length} de ${plano.refeicoes.length} refeições` : 'Plano do dia'}</span>
          <RoscaMacros prot={base.valores.proteina} carb={base.valores.carboidrato} gord={base.valores.gordura} tamanho={124}
            planoKcal={tem ? pk : undefined}
            centro={{ valor: fmt(base.valores.kcal), rotulo: tem ? `de ${fmt(pk)}` : 'kcal' }}
            planoGramas={tem ? { prot: resumo.plano.valores.proteina, carb: resumo.plano.valores.carboidrato, gord: resumo.plano.valores.gordura } : undefined}
            rotuloLeitor={tem ? `Comido no dia, ${fmt(base.valores.kcal)} de ${fmt(pk)} kcal do plano` : `Plano do dia, ${fmt(pk)} kcal`} />
          {Math.abs(padrao - pk) >= 1 && (
            <p className="dt-cap dt-acima">Plano de {fmt(pk)} kcal com as opções que você escolheu {dia === hoje ? 'hoje' : 'neste dia'}. O plano padrão tem {fmt(padrao)} kcal.</p>
          )}
          {tem && <p className="dt-frase">O registrado {textoDiferenca(resumo.diferencaKcal, 'do plano dessas refeições')}.</p>}
          <div className="dt-links">
            <button type="button" className="ghost dt-lnk" onClick={() => aoIr('plano')}><Icone nome="doc" />Ver o plano</button>
            <button type="button" className="ghost dt-lnk" onClick={() => aoIr('analise')}><Icone nome="grafico" />Ver análise</button>
          </div>
        </section>
        {plano.refeicoes.map((ref, i) => {
          const chave = `${dia}:${ref.id}`
          const foco = i === pendente ? (ref.hora <= horaAgora ? 'atrasada' : 'proxima') : null
          return (
            <DietaRefeicao key={chave} refeicao={ref} registro={regDe(ref.id)} cd={cd} foco={foco}
              aberto={abertos[chave] ?? i === pendente}
              aoAlternar={() => setAbertos({ ...abertos, [chave]: !(abertos[chave] ?? i === pendente) })}
              aoMudarEscolhas={(e) => void mudarEscolhas(ref, e)}
              aoTrocarItem={(indice) => setOpcoes({ refeicaoId: ref.id, indice })}
              aoSegui={() => void segui(ref)}
              aoRegistrar={(estado) => setFolha({ refeicaoId: ref.id, estado, vez: Date.now() })} />
          )
        })}
      </div>
      {rOpc && opcoes && (
        <DietaFolhaOpcoes aberto aoFechar={() => setOpcoes(null)} refeicao={rOpc} escolhas={regDe(rOpc.id)?.escolhas ?? escolhasPadrao()} indice={opcoes.indice} cd={cd}
          aoMudar={(e) => void mudarEscolhas(rOpc, e)} />
      )}
      {rFolha && folha && (
        <DietaFolhaRegistro key={folha.vez} ctx={ctx} dieta={dieta} estado={folha.estado} refeicao={rFolha} registro={regDe(rFolha.id)} cd={cd}
          aoFechar={() => setFolha(null)}
          aoSalvar={(rasc) => void salvarFolha(rFolha, folha.estado, rasc)}
          aoApagar={regDe(rFolha.id)?.estado ? () => void apagarFolha(rFolha) : null} />
      )}
    </div>
  )
}
