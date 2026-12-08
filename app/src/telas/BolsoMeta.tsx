import { useRef, useState } from 'react'
import { Icone } from '../componentes/Icone'
import { apagarMeta, criarMeta, desfazerMeta, editarMeta, encerrarMeta, reabrirMeta, type DesfazerMeta, type ResultadoAcaoMeta } from '../dados/banco'
import type { Ctx } from '../dados/contexto'
import { ERRO_LIMITE_METAS, estadoMeta, mensagemDaEdicao, validarMeta, type CamposMeta, type MetaPoupanca } from '../dominio/bolso'
import { reais, reaisDeCampo } from '../dominio/dinheiro'

const ERRO_SALVAR = 'Não consegui salvar. Tente de novo.'
export const AVISO_META_MUDOU = 'Esta meta mudou em outro aparelho. Confira e salve de novo.'

/** Aviso com "Desfazer" depois de uma ação em meta (RN305): um nível só; não sobrescreve o que mudou depois. */
export function avisarAcaoDeMeta(ctx: Ctx, texto: string, d: DesfazerMeta, desfeito: string) {
  ctx.avisarComAcao(texto, 'Desfazer', () => {
    desfazerMeta(ctx.db, d).then(async (ok) => {
      await ctx.recarregar()
      if (ok) ctx.avisar(desfeito)
      else ctx.avisar('Não deu para desfazer: esta meta mudou em outro aparelho.', 'erro')
    }).catch(() => ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro'))
  })
}

/** "Reabrir" direto no cartão da meta encerrada (RN303). */
export async function reabrirNoCartao(ctx: Ctx, meta: MetaPoupanca) {
  try {
    const r = await reabrirMeta(ctx.db, meta)
    await ctx.recarregar()
    if (r.estado === 'ok') avisarAcaoDeMeta(ctx, 'Meta reaberta.', r.desfazer, 'Meta encerrada de novo.')
    else ctx.avisar(r.estado === 'sumiu' ? 'Esta meta não existe mais.' : r.estado === 'mudou' ? 'Esta meta mudou em outro aparelho. Tente de novo.' : ERRO_SALVAR, 'erro')
  } catch {
    ctx.avisar(ERRO_SALVAR, 'erro')
  }
}

/**
 * Folha "Nova meta" (`meta` nulo) e "Editar meta" (RN299 a RN304). `trocar` recarrega a folha com a meta atual quando ela
 * mudou em outro aparelho (RN307).
 */
export function FormMeta({ ctx, meta, aviso, trocar, fechar }: {
  ctx: Ctx; meta: MetaPoupanca | null; aviso: string; trocar: (atual: MetaPoupanca) => void; fechar: () => void
}) {
  const { dados, hoje } = ctx
  const metas = dados.config.bolso?.metas ?? []
  const [inicial] = useState<CamposMeta>(() => meta
    ? { nome: meta.nome, alvo: reaisDeCampo(meta.alvo_cents), guardado: reaisDeCampo(meta.guardado_inicial_cents), mensal: reaisDeCampo(meta.aporte_mensal_cents) }
    : { nome: '', alvo: '', guardado: '0,00', mensal: '0,00' })
  const [c, setC] = useState(inicial)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const ocupado = useRef(false)

  const v = validarMeta(c, metas, meta?.id)
  // na meta nova, o erro de um campo só aparece depois de mexer nele (o nome começa vazio)
  const erroDe = (k: keyof CamposMeta) => (!v.ok && (meta !== null || c[k] !== inicial[k]) ? v.erros[k] : undefined)
  const mudou = v.ok && (!meta || v.meta.nome !== meta.nome || v.meta.alvo_cents !== meta.alvo_cents ||
    v.meta.guardado_inicial_cents !== meta.guardado_inicial_cents || v.meta.aporte_mensal_cents !== meta.aporte_mensal_cents)
  const aportes = meta ? dados.savings_deposits.filter((a) => a.meta_id === meta.id) : []
  const guardadoEmAportes = aportes.reduce((s, a) => s + a.amount_cents, 0)
  const previsao = v.ok && v.meta.aporte_mensal_cents > 0
    ? estadoMeta({ id: meta?.id ?? '', ...v.meta, ativa: true }, dados.savings_deposits, hoje.slice(0, 7)).previsao : null
  const mudar = (parte: Partial<CamposMeta>) => {
    setC({ ...c, ...parte })
    setErro('')
  }

  async function executar(acao: () => Promise<ResultadoAcaoMeta>, texto: (r: Extract<ResultadoAcaoMeta, { estado: 'ok' }>) => string, desfeito: string) {
    if (ocupado.current) return
    ocupado.current = true
    setSalvando(true)
    try {
      const r = await acao()
      if (r.estado === 'limite') return setErro(ERRO_LIMITE_METAS)
      if (r.estado === 'invalido') return setErro(Object.values(r.erros)[0] ?? 'Confira os campos.')
      if (r.estado === 'sem_orcamento') return setErro(ERRO_SALVAR)
      await ctx.recarregar()
      if (r.estado === 'mudou') return trocar(r.atual)
      fechar()
      if (r.estado === 'sumiu') ctx.avisar('Esta meta não existe mais.', 'erro')
      else avisarAcaoDeMeta(ctx, texto(r), r.desfazer, desfeito)
    } catch {
      setErro(ERRO_SALVAR)
    } finally {
      ocupado.current = false
      setSalvando(false)
    }
  }
  const salvar = () => void executar(() => (meta ? editarMeta(ctx.db, meta, c) : criarMeta(ctx.db, c)),
    (r) => (meta ? mensagemDaEdicao(r.efeito) : 'Meta criada.'), meta ? 'Edição desfeita.' : 'Meta removida.')

  if (meta && confirmando) {
    return (
      <>
        <p>
          Apagar a meta {meta.nome}? {aportes.length === 1
            ? `O valor guardado (${reais(guardadoEmAportes)}) e o XP ganho com ele saem junto.`
            : `Os ${aportes.length} valores guardados (${reais(guardadoEmAportes)}) e o XP ganho com eles saem junto.`} Para guardar o histórico, encerre a meta.
        </p>
        {erro && <p className="err" role="alert">{erro}</p>}
        <div className="acoes">
          <button type="button" className="btn2 danger" disabled={salvando} onClick={() => void executar(() => apagarMeta(ctx.db, meta), () => 'Meta apagada.', 'Meta de volta.')}>Apagar meta</button>
          <button type="button" className="btn2" onClick={() => setConfirmando(false)}>Cancelar</button>
        </div>
      </>
    )
  }

  const campo = (k: keyof CamposMeta, rotulo: string, exemplo: string) => (
    <label className="fcampo">
      <span className="lb">{rotulo}</span>
      <input className={`fld ${k === 'nome' ? '' : 'num'}`} inputMode={k === 'nome' ? undefined : 'decimal'} placeholder={exemplo} value={c[k]}
        aria-invalid={erroDe(k) ? true : undefined} onFocus={k === 'nome' ? undefined : (e) => e.target.select()} onChange={(e) => mudar({ [k]: e.target.value })} />
    </label>
  )
  return (
    <>
      {aviso && <p className="mudou" role="alert">{aviso}</p>}
      {campo('nome', 'Nome', 'Ex.: Viagem')}
      {erroDe('nome') && <p className="err" role="alert">{erroDe('nome')}</p>}
      {campo('alvo', 'Valor alvo (R$)', 'Ex.: 5.000,00')}
      {erroDe('alvo') && <p className="err" role="alert">{erroDe('alvo')}</p>}
      <div className="duo">
        {campo('guardado', 'Já guardado (R$)', '0,00')}
        {campo('mensal', 'Guardar por mês (R$)', '0,00')}
      </div>
      {erroDe('guardado') && <p className="err" role="alert">{erroDe('guardado')}</p>}
      {erroDe('mensal') && <p className="err" role="alert">{erroDe('mensal')}</p>}
      {previsao && <p className="help" role="status">Previsão: {previsao}</p>}
      {erro && <p className="err" role="alert">{erro}</p>}
      <div className="acoes">
        <button type="button" className="cta" disabled={salvando || !mudou} onClick={salvar}>
          {salvando ? <><span className="gira" />Salvando...</> : <><Icone nome="check" />Salvar</>}
        </button>
        {meta && (
          <div className="duo">
            {meta.ativa
              ? <button type="button" className="btn2" disabled={salvando} onClick={() => void executar(() => encerrarMeta(ctx.db, meta), () => 'Meta encerrada. O que você guardou continua aqui.', 'Meta reaberta.')}>Encerrar meta</button>
              : <button type="button" className="btn2" disabled={salvando} onClick={() => void executar(() => reabrirMeta(ctx.db, meta), () => 'Meta reaberta.', 'Meta encerrada de novo.')}>Reabrir meta</button>}
            <button type="button" className="btn2 danger" disabled={salvando}
              onClick={() => (aportes.length ? setConfirmando(true) : void executar(() => apagarMeta(ctx.db, meta), () => 'Meta apagada.', 'Meta de volta.'))}><Icone nome="x" />Apagar meta</button>
          </div>
        )}
        <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
      </div>
    </>
  )
}
