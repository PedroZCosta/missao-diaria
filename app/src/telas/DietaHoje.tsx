import { useState } from 'react'
import { Icone } from '../componentes/Icone'
import { RoscaMacros } from '../componentes/RoscaMacros'
import type { Ctx } from '../dados/contexto'
import { apagarRegistro, salvarRegistro } from '../dados/dieta'
import { dietaAbertura, usarDieta, type VistaDieta } from '../dados/dieta-estado'
import { CONFIG } from '../dominio/config'
import { minutosDoDiaLogico } from '../dominio/datas'
import { aderenciaSemana, diasDaSemanaAte, novoRegistro, resumirDia, totalRefeicao, escolhasPadrao } from '../dominio/dieta'
import { juntarNomes, nomeCurto, num, refeicaoPendente } from './dieta-textos'

// Cartão "Dieta de hoje" da tela Hoje: sem plano, o convite para importar; com plano, a rosca do dia, a refeição
// pendente com "Segui" em um toque (com Desfazer) e "Outro registro", que abre a área na aba Dia.

export function CartaoDieta({ ctx }: { ctx: Ctx }) {
  const dieta = usarDieta()
  const [gravando, setGravando] = useState(false)
  const abrir = (vista: VistaDieta, refeicaoId: string | null = null) => {
    dietaAbertura.vista = vista
    dietaAbertura.refeicaoId = refeicaoId
    ctx.irPara('dieta')
  }

  if (dieta.carregando || (dieta.plano && !dieta.ctx && !dieta.erro)) {
    return <div className="esq dt-hoje-esq" aria-hidden="true" />
  }
  if (!dieta.db) return null
  const p = dieta.plano
  if (!p) {
    return (
      <section className="card dest dt-hoje" aria-labelledby="dt-hoje-t">
        <div className="row"><Icone nome="prato" /><h2 id="dt-hoje-t" className="dt-h sp">Dieta de hoje</h2></div>
        <p className="mut dt-hoje-txt">Traga o plano do nutricionista para ver calorias e macros de cada refeição e registrar o seu dia.</p>
        <button type="button" className="cta" onClick={() => abrir('importar')}><Icone nome="upload" />Importar plano em PDF</button>
      </section>
    )
  }
  if (!dieta.ctx) return null
  const c = dieta.ctx
  const db = dieta.db
  const { hoje, agora } = ctx
  const doDia = dieta.registros.filter((r) => r.dia === hoje)
  const r = resumirDia(p.plano, hoje, doDia, c)
  const tem = r.registradas.length > 0
  const base = tem ? r.comido.valores : r.plano.valores
  const total = p.plano.refeicoes.length
  const agoraMin = minutosDoDiaLogico(agora) + CONFIG.rolloverHour * 60
  const pend = refeicaoPendente(p.plano, doDia, agoraMin)
  const semana = aderenciaSemana(dieta.registros, diasDaSemanaAte(hoje), total)

  async function segui() {
    if (!pend || gravando) return
    setGravando(true)
    const ref = pend.refeicao
    const existente = doDia.find((x) => x.refeicaoId === ref.id)
    try {
      const anterior = await salvarRegistro(db, novoRegistro({ dia: hoje, refeicaoId: ref.id, planoId: p!.id, estado: 'segui', agora: new Date(), escolhas: existente?.escolhas }))
      await dieta.recarregar()
      ctx.avisarComAcao(`${nomeCurto(ref.nome)}: segui o plano.`, 'Desfazer', () => {
        const desfazer = anterior ? salvarRegistro(db, anterior) : apagarRegistro(db, `${hoje}:${ref.id}`)
        desfazer.then(() => dieta.recarregar(), () => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro'))
      })
    } catch {
      ctx.avisar('Não consegui registrar. Tente de novo.', 'erro')
    } finally {
      setGravando(false)
    }
  }

  const kcalPend = pend ? totalRefeicao(pend.refeicao, doDia.find((x) => x.refeicaoId === pend.refeicao.id)?.escolhas ?? escolhasPadrao(), c).valores.kcal : 0
  return (
    <section className="card dt-branco dt-hoje" aria-labelledby="dt-hoje-t">
      <button type="button" className="dt-hoje-cab" onClick={() => abrir('dia')} aria-label="Dieta de hoje: abrir a dieta">
        <Icone nome="prato" /><h2 id="dt-hoje-t" className="dt-h sp">Dieta de hoje</h2><Icone nome="fwd" />
      </button>
      <div className="dt-hoje-rosca">
        <RoscaMacros prot={base.proteina} carb={base.carboidrato} gord={base.gordura} tamanho={96} legenda="lado"
          planoKcal={tem ? r.plano.valores.kcal : undefined}
          centro={tem ? { valor: num(r.comido.valores.kcal), rotulo: `de ${num(r.plano.valores.kcal)}` } : { valor: num(r.plano.valores.kcal), rotulo: 'kcal' }}
          rotuloLeitor={tem ? `Comido hoje, ${num(r.comido.valores.kcal)} de ${num(r.plano.valores.kcal)} kcal do plano` : `Plano de hoje, ${num(r.plano.valores.kcal)} kcal`} />
        <p className="dt-hoje-cont"><b className="num">{r.registradas.length} de {total}</b> refeições marcadas</p>
      </div>
      {pend ? (
        <div className="dt-hoje-pend">
          <p><b>{nomeCurto(pend.refeicao.nome)}, <span className="num">{pend.refeicao.hora}</span></b>, {pend.atrasada ? 'ainda não marcado' : 'é a próxima'}. <span className="mut num">{num(kcalPend)} kcal</span></p>
          {pend.outrasAtrasadas.length > 0 && <p className="mut dt-peq">{juntarNomes(pend.outrasAtrasadas.map((x) => nomeCurto(x.nome)))} também sem marcar.</p>}
          <div className="dt-hoje-bts">
            <button type="button" className="cta" disabled={gravando} onClick={() => void segui()}><Icone nome="check" />Segui</button>
            <button type="button" className="btn2" onClick={() => abrir('dia', pend.refeicao.id)}>Outro registro</button>
          </div>
        </div>
      ) : (
        <p className="dt-hoje-pend dt-peq"><Icone nome="check" className="dt-ok" /> As {total} refeições de hoje estão marcadas.</p>
      )}
      {semana.registradas > 0 && <p className="mut dt-peq dt-mt">{semana.noPlano} de {semana.registradas} refeições registradas ficaram no plano nesta semana.</p>}
    </section>
  )
}
