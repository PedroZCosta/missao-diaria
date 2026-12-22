import { useState } from 'react'
import { mudarAreas } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import {
  apagarArea, areasDisponiveis, conferirNome, CORES_PROPRIAS, corPadraoPropria, criarArea, filtrarAreas, gerarSlugArea, infoArea, maisUsadas,
  ordemAlfabetica, semAcento, trazerDeVolta, varDaCor, type AreaInfo, type CorPropria,
} from '../dominio/areas'
import type { AreaId } from '../dominio/tipos'
import { Dialogo } from './Dialogo'
import { Icone } from './Icone'

const ERRO_SALVAR = 'Não consegui salvar. Tente de novo.'

/**
 * Folha "Área" (RN344, RN345, RN351): busca, "Mais usadas", "Todas" e criar área na hora (FM2, FM3). Abre com foco na busca e fecha
 * com Esc sem mudar nada. Escolher chama `aoEscolher` e fecha; criar grava a área na configuração e já a escolhe.
 */
export function SeletorArea({ ctx, aberto, atual, aoEscolher, aoFechar }: {
  ctx: Ctx
  aberto: boolean
  atual: AreaId
  aoEscolher: (slug: AreaId) => void
  aoFechar: () => void
}) {
  return (
    <Dialogo aberto={aberto} aoFechar={aoFechar} titulo="Área" idTitulo="dlg-area">
      {/* montado só aberto: cada abertura começa com a busca vazia */}
      <ConteudoSeletor ctx={ctx} atual={atual} aoEscolher={(s) => { aoEscolher(s); aoFechar() }} aoFechar={aoFechar} />
    </Dialogo>
  )
}

function ConteudoSeletor({ ctx, atual, aoEscolher, aoFechar }: { ctx: Ctx; atual: AreaId; aoEscolher: (slug: AreaId) => void; aoFechar: () => void }) {
  const { dados, db, hoje } = ctx
  const config = dados.config
  const [busca, setBusca] = useState('')
  const [criando, setCriando] = useState<string | null>(null) // nome da área nova, no passo "Cor da área"
  const [cor, setCor] = useState<CorPropria>(() => corPadraoPropria(config))
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)

  const disponiveis = areasDisponiveis(config)
  const usadas = filtrarAreas(maisUsadas(config, dados.goals, dados.events, hoje), busca)
  const todas = ordemAlfabetica(filtrarAreas(disponiveis, busca))
  const info = infoArea(config, atual)
  // área atual apagada ou desconhecida continua como opção, para manter sem mexer (RN342, RN347)
  const atualFora = !busca.trim() && (info.apagada || info.desconhecida) ? info : null
  const texto = busca.trim()
  const exata = texto ? disponiveis.some((a) => semAcento(a.nome) === semAcento(texto)) : true
  const nome = texto ? conferirNome(config, texto) : null
  const deVolta = nome && !nome.ok ? nome.apagada : undefined

  async function gravar(acao: Parameters<typeof mudarAreas>[1], sucesso: (slug: string) => void) {
    if (salvando) return // toque duplo cria uma área só (EM25)
    setSalvando(true)
    setErro('')
    try {
      const r = await mudarAreas(db, acao)
      if (!r.ok) {
        setErro(r.erro)
        setSalvando(false)
        return
      }
      await ctx.recarregar()
      sucesso(r.slug)
    } catch {
      setErro(ERRO_SALVAR)
      setSalvando(false)
    }
  }

  function criar() {
    if (criando === null) return
    void gravar((c) => criarArea(c, criando, cor, gerarSlugArea(c)), (slug) => {
      aoEscolher(slug)
      ctx.avisarComAcao('Área criada.', 'Desfazer', () => {
        mudarAreas(db, (c) => apagarArea(c, slug)).then(() => ctx.recarregar()).then(() => ctx.avisar('Área desfeita.'), () => ctx.avisar(ERRO_SALVAR, 'erro'))
      })
    })
  }
  function trazer(slug: string) {
    void gravar((c) => trazerDeVolta(c, slug), (s) => {
      aoEscolher(s)
      ctx.avisar('Área de volta.')
    })
  }
  function comecarCriacao() {
    if (!nome) return
    if (!nome.ok) return setErro(nome.erro)
    setErro('')
    setCor(corPadraoPropria(config))
    setCriando(nome.nome)
  }
  function aoTeclar(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return
    // dentro da folha de evento, Enter não pode enviar o formulário de trás
    e.preventDefault()
    if (deVolta) return trazer(deVolta.slug)
    if (!exata) return comecarCriacao()
    const primeira = usadas[0] ?? todas[0]
    if (primeira) aoEscolher(primeira.slug)
  }

  if (criando !== null) {
    return (
      <div className="seletor">
        <p className="mut">Nova área: <b className="seltx">{criando}</b></p>
        <div className="selcores" role="radiogroup" aria-label="Cor da área">
          {CORES_PROPRIAS.map((c) => (
            <button key={c.cor} type="button" role="radio" className="selcor" aria-checked={cor === c.cor} style={{ ['--c' as string]: varDaCor(c.cor) }} onClick={() => setCor(c.cor)}>
              <i className="dot" aria-hidden="true" />{c.nome}
            </button>
          ))}
        </div>
        {erro && <p className="err" role="alert">{erro}</p>}
        <div className="acoes">
          <button type="button" className="cta" disabled={salvando} onClick={criar}>{salvando ? <><span className="gira" />Criando...</> : <><Icone nome="check" />Criar</>}</button>
          <button type="button" className="btn2" disabled={salvando} onClick={() => { setCriando(null); setErro('') }}>Voltar</button>
        </div>
      </div>
    )
  }

  const opcao = (a: AreaInfo, rotulo = a.nome) => (
    <button key={a.slug} type="button" className="selopt" aria-pressed={a.slug === atual} aria-label={`${rotulo}${a.slug === atual ? ', atual' : ''}`}
      style={{ ['--c' as string]: a.cor }} onClick={() => aoEscolher(a.slug)}>
      <i className="dot" aria-hidden="true" /><span className="sp seltx">{rotulo}</span>{a.slug === atual && <Icone nome="check" />}
    </button>
  )

  return (
    <div className="seletor">
      <label className="selbusca">
        <span className="sr">Buscar área</span>
        <input data-foco className="fld" type="search" value={busca} placeholder="Buscar área" maxLength={60} autoComplete="off" enterKeyHint="go"
          onChange={(e) => { setBusca(e.target.value); setErro('') }} onKeyDown={aoTeclar} />
      </label>
      {texto && !exata && (
        deVolta ? (
          <button type="button" className="selopt selnova" style={{ ['--c' as string]: varDaCor(deVolta.cor) }} disabled={salvando} onClick={() => trazer(deVolta.slug)}>
            <Icone nome="back" /><span className="sp seltx">Trazer de volta a área {deVolta.nome}</span>
          </button>
        ) : (
          <button type="button" className="selopt selnova" disabled={salvando} onClick={comecarCriacao}>
            <Icone nome="plus" /><span className="sp seltx">Criar área "{texto}"</span>
          </button>
        )
      )}
      {erro && <p className="err" role="alert">{erro}</p>}
      {/* só a lista rola: a busca fica no topo e "Gerenciar áreas" embaixo, mesmo com muitas áreas */}
      <div className="sellista">
        {atualFora && <div className="selgrupo">{opcao(atualFora, atualFora.apagada ? `${atualFora.nome} (apagada)` : atualFora.nome)}</div>}
        {usadas.length > 0 && (
          <div className="selgrupo" role="group" aria-labelledby="sel-usadas">
            <p className="sellb" id="sel-usadas">Mais usadas</p>
            {usadas.map((a) => opcao(a))}
          </div>
        )}
        {todas.length > 0 ? (
          <div className="selgrupo" role="group" aria-labelledby="sel-todas">
            <p className="sellb" id="sel-todas">Todas</p>
            {todas.map((a) => opcao(a))}
          </div>
        ) : <p className="help" role="status">Nenhuma área com esse nome.</p>}
      </div>
      <button type="button" className="ghost selgerir" onClick={() => { aoFechar(); ctx.irPara('ajustes') }}><Icone nome="gear" />Gerenciar áreas</button>
    </div>
  )
}

/** Botão de área de uma linha (bolinha e nome), que abre a folha "Área". Nome acessível com a posição (RN351). */
export function BotaoArea({ ctx, area, rotulo, aoAbrir }: { ctx: Ctx; area: AreaId; rotulo: string; aoAbrir: () => void }) {
  const info = infoArea(ctx.dados.config, area)
  const nome = info.apagada ? `${info.nome} (apagada)` : info.nome
  return (
    <button type="button" className="abtn" style={{ ['--c' as string]: info.cor }} aria-label={`${rotulo}: ${nome}, trocar`} onClick={aoAbrir}>
      <i className="dot" aria-hidden="true" /><span className="seltx">{info.nome}</span>
    </button>
  )
}
