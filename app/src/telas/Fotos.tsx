import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ImgHTMLAttributes } from 'react'
import { Dialogo } from '../componentes/Dialogo'
import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import { pesosPorDia } from '../dados/derivados'
import {
  apagarFoto, arquivoFoto, bancoFotos, contarFotos, entregarArquivos, espacoUsado, fotosDoDia, lerImagem, listarFotos, pedirPersistencia, podeCompartilhar,
  prepararArquivos, reduzirFoto, restaurarFoto, salvarFoto, type FotoCompleta, type FotoResumo,
} from '../dados/fotos'
import { dataCompleta, dataLonga, diaCurto } from '../dominio/datas'
import {
  agruparPorDia, ANGULOS, angulosEmComum, chaveFoto, emOrdem, formatarBytes, NOMES_ANGULO, parInicial, primeiraDoDia, type Angulo, type DiaDeFotos,
} from '../dominio/fotos'
import { formatarKg } from '../dominio/peso'

// Fotos do corpo: bloco no check-in da manhã, cartão na Semana e a tela com a linha do tempo.
// Privacidade: as fotos ficam só no aparelho (banco próprio), nunca vão para rede, IA, sincronização ou backup.

const AVISO_PRIVADO = 'As fotos ficam só neste aparelho. Não vão para a sincronização, o backup nem a IA.'
const nomeMin = (a: Angulo) => NOMES_ANGULO[a].toLowerCase()
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

/** <img> de um Blob: cria o endereço local ao montar e revoga ao trocar ou desmontar. */
function ImagemBlob({ blob, ...resto }: { blob: Blob } & ImgHTMLAttributes<HTMLImageElement>) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const img = ref.current
    if (!img) return
    const url = URL.createObjectURL(blob)
    img.src = url
    return () => {
      img.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [blob])
  return <img ref={ref} alt="" {...resto} />
}

function NotaPrivada({ espaco }: { espaco: number | null }) {
  return (
    <p className="help fotos-privado">
      <Icone nome="shield" />
      <span>{AVISO_PRIVADO}{espaco !== null && <> Espaço usado pelo app: <b className="num">{formatarBytes(espaco)}</b>.</>}</span>
    </p>
  )
}

const comEspaco = async (lista: FotoResumo[]) => ({ lista, espaco: (await espacoUsado())?.usado ?? null })
const lerFotosDoDia = async (dia: string) => comEspaco(await fotosDoDia(await bancoFotos(), dia))
const lerTodas = async () => comEspaco(await listarFotos(await bancoFotos()))

const ERRO_LER = 'Não consegui ler esta imagem. Tente outra foto ou tire de novo.'
const ERRO_GRAVAR = 'Não consegui gravar a foto. Tente de novo.'
const ERRO_ESPACO = 'Sem espaço no aparelho para guardar a foto.'

/** Bloco "Foto do dia" do check-in da manhã: opcional, grava na hora, sem depender do Salvar do check-in. */
export function BlocoFotos({ ctx }: { ctx: Ctx }) {
  const { hoje } = ctx
  const [doDia, setDoDia] = useState<Partial<Record<Angulo, FotoResumo>>>({})
  const [espaco, setEspaco] = useState<number | null>(null)
  const [erroBanco, setErroBanco] = useState(false)
  const [angulo, setAngulo] = useState<Angulo | null>(null) // folha aberta
  const [trocar, setTrocar] = useState(false) // já confirmou que quer trocar a foto do ângulo
  const [gravando, setGravando] = useState<Angulo | null>(null)

  const carregar = useCallback(() => lerFotosDoDia(hoje).then((r) => {
    setDoDia(Object.fromEntries(r.lista.map((f) => [f.angulo, f])))
    setEspaco(r.espaco)
  }, () => setErroBanco(true)), [hoje])
  useEffect(() => {
    let vivo = true
    lerFotosDoDia(hoje).then((r) => {
      if (!vivo) return
      setDoDia(Object.fromEntries(r.lista.map((f) => [f.angulo, f])))
      setEspaco(r.espaco)
    }, () => { if (vivo) setErroBanco(true) })
    return () => { vivo = false }
  }, [hoje])

  const atual = angulo ? doDia[angulo] : undefined
  const fechar = () => setAngulo(null)

  async function desfazer(id: string, anterior: FotoCompleta | null) {
    try {
      const db = await bancoFotos()
      if (anterior) await restaurarFoto(db, anterior)
      else await apagarFoto(db, id)
      await carregar()
      ctx.avisar(anterior ? 'A foto anterior voltou.' : 'Foto retirada.')
    } catch {
      ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
    }
  }

  async function aoEscolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0]
    e.target.value = '' // escolher o mesmo arquivo de novo também dispara
    const a = angulo
    if (!arquivo || !a) return
    setAngulo(null)
    setGravando(a)
    try {
      let reduzida
      try {
        reduzida = await reduzirFoto(arquivo)
      } catch {
        ctx.avisar(ERRO_LER, 'erro')
        return
      }
      try {
        const db = await bancoFotos()
        const primeira = (await contarFotos(db)) === 0
        const anterior = await salvarFoto(db, { dia: hoje, angulo: a, ...reduzida, bytes: reduzida.imagem.size, criada_em: new Date().toISOString() })
        // a primeira foto pede de novo armazenamento persistente, para o navegador não apagar sozinho
        if (primeira) await pedirPersistencia()
        await carregar()
        ctx.avisarComAcao(`Foto de ${nomeMin(a)} gravada${anterior ? ' no lugar da anterior' : ''}.`, 'Desfazer', () => void desfazer(chaveFoto(hoje, a), anterior))
      } catch (err) {
        ctx.avisar(err instanceof DOMException && err.name === 'QuotaExceededError' ? ERRO_ESPACO : ERRO_GRAVAR, 'erro')
      }
    } finally {
      setGravando(null)
    }
  }

  return (
    <div className="field">
      <div className="lbrow"><span className="lb" id="fotos-rot">Foto do dia</span><span className="mut">opcional</span></div>
      {erroBanco ? <p className="err" role="alert">Não consegui abrir o armazenamento das fotos neste navegador.</p> : (
        <div className="fotos-slots" role="group" aria-labelledby="fotos-rot">
          {ANGULOS.map((a) => {
            const f = doDia[a]
            return (
              <button key={a} type="button" className={`fotos-slot${f ? ' tem' : ''}`} aria-haspopup="dialog" disabled={gravando !== null}
                aria-label={gravando === a ? `Gravando foto de ${nomeMin(a)}` : f ? `${NOMES_ANGULO[a]}: foto gravada. Ver ou trocar` : `Adicionar foto de ${nomeMin(a)}`}
                onClick={() => { setTrocar(false); setAngulo(a) }}>
                {gravando === a ? <><span className="gira" /><small>Gravando...</small></>
                  : f ? <><ImagemBlob blob={f.miniatura} /><span className="fotos-rot">{NOMES_ANGULO[a]}</span></>
                    : <><Icone nome="camera" />{NOMES_ANGULO[a]}<small>adicionar</small></>}
              </button>
            )
          })}
        </div>
      )}
      <NotaPrivada espaco={espaco} />

      <Dialogo aberto={angulo !== null} aoFechar={fechar} titulo={angulo ? `Foto de ${nomeMin(angulo)}` : ''} idTitulo="dlg-foto-dia">
        {atual && !trocar ? (
          <>
            <div className="fotos-previa"><ImagemBlob blob={atual.miniatura} alt={`Foto de ${nomeMin(atual.angulo)} de hoje`} /></div>
            <p className="help">Já tem foto de {nomeMin(atual.angulo)} hoje. Trocar apaga esta e guarda a nova.</p>
            <div className="acoes">
              <button type="button" className="btn2" onClick={() => setTrocar(true)}>Trocar foto</button>
              <button type="button" className="btn2" onClick={fechar}>Manter esta</button>
            </div>
          </>
        ) : (
          <>
            <NotaPrivada espaco={null} />
            <div className="acoes">
              <label className="cta fotos-arquivo">
                <input type="file" accept="image/*" capture="environment" className="sr" onChange={(e) => void aoEscolher(e)} />
                <Icone nome="camera" />Tirar foto
              </label>
              <label className="btn2 fotos-arquivo">
                <input type="file" accept="image/*" className="sr" onChange={(e) => void aoEscolher(e)} />
                <Icone nome="upload" />Escolher da galeria
              </label>
              <button type="button" className="btn2" onClick={fechar}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>
    </div>
  )
}

/** Cartão "Fotos" na Semana, junto do peso: a última foto e o caminho para a tela de fotos. */
export function CartaoFotos({ ctx }: { ctx: Ctx }) {
  const [lista, setLista] = useState<FotoResumo[] | null>(null)
  const [erro, setErro] = useState(false)
  useEffect(() => {
    bancoFotos().then(listarFotos).then(setLista, () => setErro(true))
  }, [])
  const dias = lista ? agruparPorDia(lista) : []
  const capa = dias[0] ? primeiraDoDia(dias[0]) : null
  const texto = erro ? 'Não consegui abrir as fotos neste navegador.'
    : lista === null ? 'Carregando...'
      : capa ? `Última em ${diaCurto(capa.dia)}. ${plural(dias.length, 'dia', 'dias')} com foto.`
        : 'Sem fotos ainda. Adicione no check-in da manhã.'
  return (
    <section className="card fotos-sec" aria-labelledby="fotos-cartao-tit">
      <div className="fotos-cartao">
        {capa && <div className="fotos-capa"><ImagemBlob blob={capa.miniatura} alt={`Última foto, ${nomeMin(capa.angulo)}, ${diaCurto(capa.dia)}`} /></div>}
        <div className="sp">
          <b id="fotos-cartao-tit">Fotos</b>
          <p className="help">{texto}</p>
        </div>
      </div>
      {!erro && <button type="button" className="btn2" onClick={() => ctx.irPara('fotos')}><Icone nome="camera" />Ver fotos</button>}
    </section>
  )
}

/** Tela das fotos: linha do tempo, foto aberta, comparar, apagar e exportar. */
export function Fotos({ ctx }: { ctx: Ctx }) {
  const [lista, setLista] = useState<FotoResumo[] | null>(null)
  const [erro, setErro] = useState(false)
  const [espaco, setEspaco] = useState<number | null>(null)
  const [aberta, setAberta] = useState<FotoResumo | null>(null)
  const [imagem, setImagem] = useState<{ id: string; blob: Blob | null } | null>(null)
  const [apagar, setApagar] = useState<FotoResumo | null>(null)
  const [comparar, setComparar] = useState(false)
  const [preparados, setPreparados] = useState<File[] | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const titulo = useRef<HTMLHeadingElement>(null)

  const aplicar = useCallback((r: { lista: FotoResumo[]; espaco: number | null }) => {
    setLista(r.lista)
    setEspaco(r.espaco)
  }, [])
  const carregar = useCallback(() => lerTodas().then(aplicar, () => setErro(true)), [aplicar])
  useEffect(() => {
    let vivo = true
    lerTodas().then((r) => { if (vivo) aplicar(r) }, () => { if (vivo) setErro(true) })
    titulo.current?.focus()
    return () => { vivo = false }
  }, [aplicar])

  // a imagem grande só é lida ao abrir a foto
  useEffect(() => {
    if (!aberta) return
    let vivo = true
    bancoFotos().then((db) => lerImagem(db, aberta.id)).then((blob) => { if (vivo) setImagem({ id: aberta.id, blob }) }, () => { if (vivo) setImagem({ id: aberta.id, blob: null }) })
    return () => { vivo = false }
  }, [aberta])
  const blobAberta = imagem && aberta && imagem.id === aberta.id ? imagem.blob : null
  const lendo = aberta !== null && imagem?.id !== aberta.id

  const pesos = new Map(pesosPorDia(ctx.dados).map((p) => [p.dia, p.kg]))
  const pesoDe = (dia: string) => (pesos.has(dia) ? `${formatarKg(pesos.get(dia)!)} kg` : null)
  const dias = lista ? agruparPorDia(lista) : []
  const par = parInicial(dias)

  async function entregar(arquivos: File[]) {
    try {
      const r = await entregarArquivos(arquivos)
      const n = arquivos.length
      if (r === 'baixado') ctx.avisar(n === 1 ? 'Foto baixada. Está na pasta Downloads.' : `${n} fotos baixadas. Estão na pasta Downloads.`)
      if (r === 'compartilhado') ctx.avisar(n === 1 ? 'Foto exportada.' : `${n} fotos exportadas.`)
    } catch {
      ctx.avisar('Não consegui exportar. Tente de novo.', 'erro')
    }
  }
  // todas: lê as imagens antes e abre uma confirmação; o toque nela chama o compartilhar direto, dentro do gesto
  async function prepararTodas() {
    if (!lista || ocupado) return
    setOcupado(true)
    try {
      setPreparados(await prepararArquivos(await bancoFotos(), [...lista].sort((a, b) => a.id.localeCompare(b.id))))
    } catch {
      ctx.avisar('Não consegui ler as fotos. Tente de novo.', 'erro')
    } finally {
      setOcupado(false)
    }
  }

  async function confirmarApagar() {
    const f = apagar
    setApagar(null)
    setAberta(null)
    if (!f) return
    try {
      const db = await bancoFotos()
      const removida = await apagarFoto(db, f.id)
      await carregar()
      if (removida) {
        ctx.avisarComAcao('Foto apagada.', 'Desfazer', () => void (async () => {
          try {
            await restaurarFoto(db, removida)
            await carregar()
            ctx.avisar('A foto voltou.')
          } catch {
            ctx.avisar('Não consegui desfazer. Tente de novo.', 'erro')
          }
        })())
      }
    } catch {
      ctx.avisar('Não consegui apagar. Tente de novo.', 'erro')
    }
  }

  const totalPreparado = preparados?.reduce((s, f) => s + f.size, 0) ?? 0

  return (
    <>
      <div className="chead">
        <button type="button" className="back" onClick={() => ctx.irPara('semana')} aria-label="Voltar para Semana"><Icone nome="back" /></button>
        <div className="sp"><h1 ref={titulo} tabIndex={-1} className="t2">Fotos do corpo</h1></div>
      </div>
      <NotaPrivada espaco={espaco} />

      {erro ? (
        <div className="empty"><Icone nome="alert" /><b>Não consegui abrir as fotos</b>Este navegador bloqueou o armazenamento. Saia da aba privativa ou libere o armazenamento do site e recarregue.</div>
      ) : lista === null ? (
        <div aria-busy="true">
          <p className="sr" role="status">Carregando fotos...</p>
          <div className="esq" style={{ height: 180 }} /><div className="esq" style={{ height: 180 }} />
        </div>
      ) : dias.length === 0 ? (
        <div className="empty"><Icone nome="camera" /><b>Sem fotos ainda</b>Adicione a foto do dia no check-in da manhã, logo depois do peso.</div>
      ) : (
        <>
          <div className="fotos-topo">
            <button type="button" className="btn2" disabled={!par} aria-haspopup="dialog" onClick={() => setComparar(true)}>Comparar</button>
            <button type="button" className="btn2" disabled={ocupado} aria-haspopup="dialog" onClick={() => void prepararTodas()}>
              {ocupado ? <><span className="gira" />Preparando...</> : <><Icone nome="download" />Exportar todas</>}
            </button>
          </div>
          {!par && <p className="help">Para comparar, tire foto do mesmo ângulo em dois dias diferentes.</p>}
          <ol className="fotos-linha" aria-label="Fotos por dia, da mais recente para a mais antiga">
            {dias.map((d) => {
              const peso = pesoDe(d.dia)
              return (
                <li key={d.dia} className="card fotos-dia">
                  <div className="row"><b className="sp">{dataLonga(d.dia)}</b>{peso && <span className="pill num">{peso}</span>}</div>
                  <div className="fotos-trio">
                    {ANGULOS.map((a) => {
                      const f = d.fotos[a]
                      return f ? (
                        <button key={a} type="button" className="fotos-slot tem" aria-haspopup="dialog" aria-label={`Abrir foto de ${nomeMin(a)} de ${dataLonga(d.dia)}`} onClick={() => setAberta(f)}>
                          <ImagemBlob blob={f.miniatura} /><span className="fotos-rot">{NOMES_ANGULO[a]}</span>
                        </button>
                      ) : (
                        <div key={a} className="fotos-slot">{NOMES_ANGULO[a]}<small>sem foto</small></div>
                      )
                    })}
                  </div>
                </li>
              )
            })}
          </ol>
        </>
      )}

      <Dialogo aberto={aberta !== null} aoFechar={() => setAberta(null)} titulo={aberta ? `${NOMES_ANGULO[aberta.angulo]}, ${dataLonga(aberta.dia)}` : ''} idTitulo="dlg-foto-aberta">
        {aberta && (
          <div className="previa">
            <div className="previa-corpo fotos-palco">
              {blobAberta ? <ImagemBlob blob={blobAberta} alt={`Foto de ${nomeMin(aberta.angulo)} de ${dataLonga(aberta.dia)}`} />
                : <p className="mut" role="status">{lendo ? 'Abrindo a foto...' : 'Não consegui abrir esta foto.'}</p>}
            </div>
            <div className="previa-rodape">
              <p className="mut num fotos-info">{[pesoDe(aberta.dia), `${aberta.largura} × ${aberta.altura} px`, formatarBytes(aberta.bytes)].filter(Boolean).join(' · ')}</p>
              <div className="fotos-acoes">
                <button type="button" className="btn2" disabled={!blobAberta} onClick={() => blobAberta && void entregar([arquivoFoto(aberta, blobAberta)])}><Icone nome="download" />Exportar</button>
                <button type="button" className="btn2 danger" onClick={() => setApagar(aberta)}>Apagar</button>
                <button type="button" className="btn2" onClick={() => setAberta(null)}>Fechar</button>
              </div>
            </div>
          </div>
        )}
      </Dialogo>

      <Dialogo aberto={apagar !== null} aoFechar={() => setApagar(null)} titulo="Apagar esta foto?" idTitulo="dlg-foto-apagar">
        {apagar && <p className="help">A foto de {nomeMin(apagar.angulo)} de {dataLonga(apagar.dia)} sai deste aparelho. Dá para desfazer logo depois.</p>}
        <div className="acoes">
          <button type="button" className="btn2 danger" onClick={() => void confirmarApagar()}>Apagar foto</button>
          <button type="button" className="btn2" onClick={() => setApagar(null)}>Cancelar</button>
        </div>
      </Dialogo>

      <Dialogo aberto={preparados !== null} aoFechar={() => setPreparados(null)} titulo="Exportar todas" idTitulo="dlg-fotos-exportar">
        {preparados && (
          <>
            <p className="help num">{plural(preparados.length, 'foto', 'fotos')}, {formatarBytes(totalPreparado)}. Ao exportar, elas saem do app: guarde num lugar seguro e só seu.</p>
            <div className="acoes">
              <button type="button" className="cta" onClick={() => { void entregar(preparados); setPreparados(null) }}>
                <Icone nome="download" />{podeCompartilhar(preparados) ? 'Compartilhar fotos' : 'Baixar fotos'}
              </button>
              <button type="button" className="btn2" onClick={() => setPreparados(null)}>Cancelar</button>
            </div>
          </>
        )}
      </Dialogo>

      <Dialogo aberto={comparar && par !== null} aoFechar={() => setComparar(false)} titulo="Comparar" idTitulo="dlg-fotos-comparar">
        {par && <Comparar dias={dias} pesoDe={pesoDe} inicial={par} fechar={() => setComparar(false)} />}
      </Dialogo>
    </>
  )
}

/** Dois dias lado a lado, no mesmo ângulo, com data e peso de cada um. */
function Comparar({ dias, pesoDe, inicial, fechar }: {
  dias: DiaDeFotos<FotoResumo>[]; pesoDe: (dia: string) => string | null; inicial: { antes: string; depois: string; angulo: Angulo }; fechar: () => void
}) {
  const [escolha, setEscolha] = useState<[string, string]>([inicial.antes, inicial.depois])
  const [angulo, setAngulo] = useState<Angulo>(inicial.angulo)
  const [antes, depois] = emOrdem(escolha[0], escolha[1])
  const diaA = dias.find((d) => d.dia === antes)
  const diaB = dias.find((d) => d.dia === depois)
  const iguais = antes === depois
  const comum = diaA && diaB && !iguais ? angulosEmComum(diaA, diaB) : []
  const visto = comum.includes(angulo) ? angulo : comum[0] ?? null
  const idA = visto ? diaA?.fotos[visto]?.id ?? null : null
  const idB = visto ? diaB?.fotos[visto]?.id ?? null : null

  const [imgs, setImgs] = useState<{ chave: string; a: Blob | null; b: Blob | null } | null>(null)
  useEffect(() => {
    if (!idA || !idB) return
    let vivo = true
    bancoFotos().then((db) => Promise.all([lerImagem(db, idA), lerImagem(db, idB)]))
      .then(([a, b]) => { if (vivo) setImgs({ chave: `${idA}|${idB}`, a, b }) }, () => { if (vivo) setImgs({ chave: `${idA}|${idB}`, a: null, b: null }) })
    return () => { vivo = false }
  }, [idA, idB])
  const prontas = imgs && imgs.chave === `${idA}|${idB}` ? imgs : null

  const opcoes = dias.map((d) => <option key={d.dia} value={d.dia}>{dataCompleta(d.dia)}</option>)
  const figura = (dia: string, blob: Blob | null | undefined) => (
    <figure>
      <div className="fotos-quadro">
        {blob ? <ImagemBlob blob={blob} alt={`${NOMES_ANGULO[visto!]}, ${dataLonga(dia)}`} /> : <span className="mut">{prontas ? 'Sem imagem' : 'Abrindo...'}</span>}
      </div>
      <figcaption><b>{dataLonga(dia)}</b><span className="mut num">{pesoDe(dia) ?? 'sem peso'}</span></figcaption>
    </figure>
  )

  return (
    <div className="previa">
      <div className="previa-corpo">
        <div className="fotos-escolha">
          <label>Primeiro dia<select className="fld" value={escolha[0]} onChange={(e) => setEscolha([e.target.value, escolha[1]])}>{opcoes}</select></label>
          <label>Segundo dia<select className="fld" value={escolha[1]} onChange={(e) => setEscolha([escolha[0], e.target.value])}>{opcoes}</select></label>
        </div>
        <div className="segctl fotos-angulos" role="group" aria-label="Ângulo">
          {ANGULOS.map((a) => (
            <button key={a} type="button" aria-pressed={visto === a} disabled={!comum.includes(a)} onClick={() => setAngulo(a)}>{NOMES_ANGULO[a]}</button>
          ))}
        </div>
        {iguais ? <p className="help">Escolha dois dias diferentes.</p>
          : !visto ? <p className="help">Estes dois dias não têm foto do mesmo ângulo. Escolha outro dia.</p>
            : <div className="fotos-par" aria-live="polite">{figura(antes, prontas?.a)}{figura(depois, prontas?.b)}</div>}
      </div>
      <div className="previa-rodape">
        <div className="acoes"><button type="button" className="btn2" onClick={fechar}>Fechar</button></div>
      </div>
    </div>
  )
}
