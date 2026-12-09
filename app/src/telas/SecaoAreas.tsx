import { useState } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import { mudarAreas } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import {
  apagarArea, CORES_PROPRIAS, contarUso, corPadraoPropria, criarArea, gerarSlugArea, infoArea, mudarCorArea, renomearArea, trazerDeVolta, varDaCor,
  type AreaPropria, type ConfigAreas, type CorPropria, type ResultadoArea,
} from '../dominio/areas'
import type { Personalizacao } from '../dominio/personalizacao'
import { AREAS, AREAS_PRONTAS } from '../dominio/tipos'

const ERRO_SALVAR = 'Não consegui salvar. Tente de novo.'
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/**
 * Ajustes > Áreas (FM4, RN346): prontas com "Renomear"; próprias com "Renomear", "Cor" e "Apagar"; "Nova área" e o grupo "Apagadas".
 * Cada ação grava a configuração inteira numa transação (com a pendência da sincronização) e oferece "Desfazer" por 8 segundos.
 */
export function SecaoAreas({ ctx }: { ctx: Ctx }) {
  const { dados, db } = ctx
  const config = dados.config
  const proprias = config.areas_proprias.filter((a) => !a.apagada)
  const apagadas = config.areas_proprias.filter((a) => a.apagada)
  const [editando, setEditando] = useState<string | null>(null)
  const [nome, setNome] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [corDe, setCorDe] = useState<AreaPropria | null>(null)
  const [apagarDe, setApagarDe] = useState<{ area: AreaPropria; metas: number; eventos: number } | null>(null)
  const [nova, setNova] = useState<{ nome: string; cor: CorPropria } | null>(null)

  /** Grava a ação e oferece "Desfazer", que devolve as áreas como estavam antes dela. */
  async function aplicar(acao: (c: Personalizacao) => ResultadoArea<Personalizacao>, texto: string, textoDesfeito: string): Promise<boolean> {
    if (salvando) return false
    setSalvando(true)
    setErro('')
    const antes: ConfigAreas = { areas: config.areas, areas_proprias: config.areas_proprias }
    try {
      const r = await mudarAreas(db, acao)
      if (!r.ok) {
        setErro(r.erro)
        return false
      }
      await ctx.recarregar()
      ctx.avisarComAcao(texto, 'Desfazer', () => {
        mudarAreas(db, (c) => ({ ok: true, slug: r.slug, config: { ...c, ...antes } }))
          .then(() => ctx.recarregar()).then(() => ctx.avisar(textoDesfeito), () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro'))
      })
      return true
    } catch {
      setErro(ERRO_SALVAR)
      return false
    } finally {
      setSalvando(false)
    }
  }

  function abrirRenomear(slug: string) {
    setEditando(slug)
    setNome(infoArea(config, slug).nome)
    setErro('')
  }
  async function renomear(e: React.FormEvent) {
    e.preventDefault()
    if (editando && (await aplicar((c) => renomearArea(c, editando, nome), 'Área renomeada.', 'Nome de volta.'))) setEditando(null)
  }
  async function pedirApagar(a: AreaPropria) {
    const uso = contarUso(a.slug, dados.goals, dados.events)
    // sem uso em nenhum registro do aparelho, apaga sem pergunta (RN342)
    if (uso.metas + uso.eventos === 0) await aplicar((c) => apagarArea(c, a.slug), 'Área apagada.', 'Área de volta.')
    else setApagarDe({ area: a, ...uso })
  }
  async function criar() {
    if (!nova) return
    const n = nova
    if (await aplicar((c) => criarArea(c, n.nome, n.cor, gerarSlugArea(c)), 'Área criada.', 'Área desfeita.')) setNova(null)
  }

  const formRenomear = (slug: string) => (
    <form onSubmit={renomear}>
      <label className="sp" style={{ flex: 1 }}>
        <span className="sr">Novo nome da área</span>
        <input className="fld" value={nome} maxLength={30} autoFocus onChange={(e) => { setNome(e.target.value); setErro('') }} />
      </label>
      <button type="submit" className="ghost" disabled={salvando}>Salvar</button>
      <button type="button" className="ghost" onClick={() => { setEditando(null); setErro('') }}>Cancelar</button>
      {erro && editando === slug && <p className="err" role="alert" style={{ width: '100%' }}>{erro}</p>}
    </form>
  )

  return (
    <>
      <h2>Áreas</h2>
      <section className="card" style={{ paddingTop: 4 }} aria-label="Áreas">
        <div className="areasaj">
          {proprias.length > 0 && <p className="sellb">Suas áreas</p>}
          {proprias.map((a) => (
            <div key={a.slug} className="arealin" style={{ ['--c' as string]: varDaCor(a.cor) }}>
              <i className="dot" aria-hidden="true" /><b className="seltx">{a.nome}</b>
              <span className="acoesl">
                <button type="button" className="ghost" aria-label={`Renomear ${a.nome}`} onClick={() => abrirRenomear(a.slug)}>Renomear</button>
                <button type="button" className="ghost" aria-label={`Cor de ${a.nome}`} onClick={() => setCorDe(a)}>Cor</button>
                <button type="button" className="ghost danger" aria-label={`Apagar ${a.nome}`} disabled={salvando} onClick={() => void pedirApagar(a)}>Apagar</button>
              </span>
              {editando === a.slug && formRenomear(a.slug)}
            </div>
          ))}
          <p className="sellb">Prontas</p>
          {AREAS_PRONTAS.map((s) => {
            const atual = config.areas[s]
            const original = AREAS[s].nome
            return (
              <div key={s} className="arealin" style={{ ['--c' as string]: AREAS[s].cor }}>
                <i className="dot" aria-hidden="true" /><span className="seltx">{atual}</span>
                <span className="acoesl">
                  {atual !== original && (
                    <button type="button" className="ghost" disabled={salvando} onClick={() => void aplicar((c) => renomearArea(c, s, original), 'Nome original de volta.', 'Nome de volta.')}>
                      Voltar ao nome original ({original})
                    </button>
                  )}
                  <button type="button" className="ghost" aria-label={`Renomear ${atual}`} onClick={() => abrirRenomear(s)}>Renomear</button>
                </span>
                {editando === s && formRenomear(s)}
              </div>
            )
          })}
          {apagadas.length > 0 && (
            <>
              <p className="sellb">Apagadas</p>
              {apagadas.map((a) => (
                <div key={a.slug} className="arealin" style={{ ['--c' as string]: varDaCor(a.cor) }}>
                  <i className="dot" aria-hidden="true" /><span className="seltx mut">{a.nome}</span>
                  <span className="acoesl">
                    <button type="button" className="ghost" disabled={salvando} aria-label={`Trazer de volta a área ${a.nome}`}
                      onClick={() => void aplicar((c) => trazerDeVolta(c, a.slug), 'Área de volta.', 'Área apagada de novo.')}>Trazer de volta</button>
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
        {/* fora da rolagem: a lista longa rola por dentro e "Nova área" fica sempre à vista */}
        <button type="button" className="btn2 areasnova" onClick={() => { setErro(''); setNova({ nome: '', cor: corPadraoPropria(config) }) }}>
          <Icone nome="plus" />Nova área
        </button>
        {erro && editando === null && !nova && <p className="err" role="alert">{erro}</p>}
        <p className="help">Use em metas e na agenda. Apagar tira a área da lista de escolha; metas e eventos antigos continuam com o nome e a cor dela.</p>
      </section>

      <Dialogo aberto={nova !== null} aoFechar={() => setNova(null)} titulo="Nova área" idTitulo="dlg-nova-area">
        {nova && (
          <div className="seletor">
            <label>
              <span className="lb">Nome</span>
              <input data-foco className="fld" value={nova.nome} maxLength={30} autoComplete="off" onChange={(e) => { setNova({ ...nova, nome: e.target.value }); setErro('') }} />
            </label>
            <div className="selcores" role="radiogroup" aria-label="Cor da área">
              {CORES_PROPRIAS.map((c) => (
                <button key={c.cor} type="button" role="radio" className="selcor" aria-checked={nova.cor === c.cor} style={{ ['--c' as string]: varDaCor(c.cor) }} onClick={() => setNova({ ...nova, cor: c.cor })}>
                  <i className="dot" aria-hidden="true" />{c.nome}
                </button>
              ))}
            </div>
            {erro && <p className="err" role="alert">{erro}</p>}
            <div className="acoes">
              <button type="button" className="cta" disabled={salvando} onClick={() => void criar()}><Icone nome="check" />Criar</button>
              <button type="button" className="btn2" onClick={() => setNova(null)}>Cancelar</button>
            </div>
          </div>
        )}
      </Dialogo>

      <Dialogo aberto={corDe !== null} aoFechar={() => setCorDe(null)} titulo={corDe ? `Cor de ${corDe.nome}` : ''} idTitulo="dlg-cor-area">
        {corDe && (
          <div className="selcores" role="radiogroup" aria-label="Cor da área">
            {CORES_PROPRIAS.map((c) => (
              <button key={c.cor} type="button" role="radio" className="selcor" aria-checked={corDe.cor === c.cor} style={{ ['--c' as string]: varDaCor(c.cor) }}
                onClick={() => { const a = corDe; setCorDe(null); void aplicar((x) => mudarCorArea(x, a.slug, c.cor), 'Cor trocada.', 'Cor de volta.') }}>
                <i className="dot" aria-hidden="true" />{c.nome}
              </button>
            ))}
          </div>
        )}
      </Dialogo>

      <Dialogo aberto={apagarDe !== null} aoFechar={() => setApagarDe(null)} titulo={apagarDe ? `Apagar a área ${apagarDe.area.nome}?` : ''} idTitulo="dlg-apagar-area">
        {apagarDe && (
          <>
            <p className="mut">
              {[apagarDe.metas ? plural(apagarDe.metas, 'meta', 'metas') : '', apagarDe.eventos ? plural(apagarDe.eventos, 'evento', 'eventos') : ''].filter(Boolean).join(' e ')}
              {apagarDe.metas + apagarDe.eventos === 1 ? ' continua com ela e mostra o nome.' : ' continuam com ela e mostram o nome.'} Ela só sai da lista de escolha.
            </p>
            <div className="acoes">
              <button type="button" className="cta" style={{ background: 'var(--er)' }} onClick={() => { const a = apagarDe.area; setApagarDe(null); void aplicar((c) => apagarArea(c, a.slug), 'Área apagada.', 'Área de volta.') }}>Apagar área</button>
              <button type="button" className="btn2" onClick={() => setApagarDe(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>
    </>
  )
}
