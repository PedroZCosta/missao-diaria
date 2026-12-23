import { useRef, useState } from 'react'
import { Icone } from '../componentes/Icone'
import type { Ctx } from '../dados/contexto'
import type { EstadoDieta } from '../dados/dieta-estado'
import { lerTextoDoPdf } from '../dados/dieta-pdf'
import { interpretarTextoDietbox, ligarPlano, type ResultadoInterpretacao } from '../dominio/dieta'
import { dataBr, parecePdf, tipoDeFalhaLeitura } from './dieta-textos'
import { Topo } from './DietaTopo'

// Importar o plano: escolher o PDF, ler no aparelho (três passos reais) e seguir para a conferência.

const PASSOS = ['Lendo o PDF', 'Separando refeições e trocas', 'Achando cada alimento na tabela de nutrientes']

type Falha = { tipo: 'rede' | 'arquivo' | 'nao-dietbox' | 'tipo'; detalhe?: string[] }

export function DietaImportar({ dieta, refTitulo, aoVoltar, aoLer }: {
  ctx: Ctx; dieta: EstadoDieta; refTitulo: React.RefObject<HTMLHeadingElement | null>; aoVoltar: () => void; aoLer: (r: ResultadoInterpretacao) => void
}) {
  const entrada = useRef<HTMLInputElement>(null)
  const [passo, setPasso] = useState<number | null>(null)
  const [falha, setFalha] = useState<Falha | null>(null)
  const [ultimo, setUltimo] = useState<File | null>(null)
  // falhas seguidas ao baixar o leitor: no Safari, um import dinâmico que falhou pode ficar guardado até recarregar a página
  const [falhasRede, setFalhasRede] = useState(0)
  // cada leitura tem um número: voltar no meio descarta o resultado da leitura em andamento
  const vez = useRef(0)

  async function ler(f: File) {
    setUltimo(f)
    setFalha(null)
    if (!parecePdf(f)) return setFalha({ tipo: 'tipo' })
    const minha = ++vez.current
    setPasso(0)
    try {
      const [texto, tabela] = await Promise.all([lerTextoDoPdf(f), dieta.garantirTabela()])
      if (vez.current !== minha) return
      setPasso(1)
      const r = interpretarTextoDietbox(texto)
      if (!r.plano.refeicoes.length) {
        setPasso(null)
        return setFalha({ tipo: 'nao-dietbox', detalhe: r.avisos.slice(0, 3) })
      }
      setPasso(2)
      // um respiro para o passo aparecer antes da conta mais longa
      await new Promise((ok) => setTimeout(ok, 30))
      const plano = ligarPlano(r.plano, tabela)
      if (vez.current !== minha) return
      setPasso(null)
      aoLer({ plano, avisos: r.avisos })
    } catch (e) {
      if (vez.current !== minha) return
      setPasso(null)
      const tipo = tipoDeFalhaLeitura(e, navigator.onLine)
      setFalhasRede((n) => (tipo === 'rede' ? n + 1 : 0))
      setFalha({ tipo })
    }
  }

  if (passo !== null) {
    return (
      <>
        <Topo titulo="Lendo o plano" refTitulo={refTitulo} aoVoltar={() => { vez.current++; setPasso(null) }} />
        <section className="card dt-largura" aria-busy="true">
          <p className="mut dt-peq">Isso leva alguns segundos. O PDF é lido aqui, no aparelho.</p>
          <ol className="dt-passos" aria-live="polite">
            {PASSOS.map((p, i) => (
              <li key={p}>
                {i < passo ? <Icone nome="check" className="dt-ok" /> : i === passo ? <span className="gira" aria-hidden="true" /> : <span className="dt-vago" aria-hidden="true" />}
                <span>{p}{i < passo && <span className="sr">, pronto</span>}{i === passo && <span className="sr">, agora</span>}</span>
              </li>
            ))}
          </ol>
        </section>
      </>
    )
  }

  const mensagem = falha && {
    tipo: 'Este arquivo não é um PDF. Escolha o PDF do plano que o nutricionista mandou.',
    arquivo: 'Não consegui ler este PDF. Ele pode estar danificado ou protegido por senha. Tente baixar de novo do Dietbox.',
    'nao-dietbox': 'Li o PDF, mas ele não parece um plano do Dietbox: não encontrei refeições com horário.',
    rede: 'Para ler o primeiro PDF eu preciso baixar o leitor, e parece que você está sem internet. Conecte e tente de novo; depois disso funciona sem internet.',
  }[falha.tipo]

  return (
    <>
      <Topo titulo="Importar plano" refTitulo={refTitulo} aoVoltar={aoVoltar} rotuloVoltar={dieta.plano ? 'Voltar para o plano' : 'Voltar para Hoje'} />
      <div className="dt-largura">
        {dieta.plano && (
          <div className="banner neutro"><Icone nome="info" /><span>Você usa o plano de {dataBr(dieta.plano.data)}. Um plano novo passa a valer; o atual fica guardado em Plano, com os registros.</span></div>
        )}
        <section className="card dt-escolher">
          <span className="dt-selo-ico" aria-hidden="true"><Icone nome="upload" /></span>
          <h2 className="dt-h">Escolha o PDF do plano</h2>
          <p className="mut">O plano que o nutricionista manda pelo Dietbox. Eu leio as refeições, os horários, as quantidades e as opções com "OU".</p>
          <button type="button" className="btn2" onClick={() => entrada.current?.click()}><Icone nome="doc" />Escolher PDF</button>
          <input ref={entrada} type="file" accept="application/pdf,.pdf" hidden aria-label="PDF do plano"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void ler(f) }} />
          {falha && (
            <div className="dt-falha" role="alert">
              <p className="err">{mensagem}</p>
              {falha.detalhe && falha.detalhe.length > 0 && <ul className="mut dt-peq">{falha.detalhe.map((d) => <li key={d}>{d}</li>)}</ul>}
              {falha.tipo === 'rede' && falhasRede >= 2 && navigator.onLine && (
                <p className="mut dt-peq">Se a internet já voltou e continua falhando, recarregue o app. O plano ainda não foi salvo; depois é só escolher o PDF de novo.</p>
              )}
              {falha.tipo === 'rede' && ultimo
                ? (
                  <div className="dt-botoes">
                    <button type="button" className="btn2" onClick={() => void ler(ultimo)}>Tentar de novo</button>
                    {falhasRede >= 2 && <button type="button" className="ghost" onClick={() => window.location.reload()}>Recarregar o app</button>}
                  </div>
                )
                : <button type="button" className="ghost" onClick={() => entrada.current?.click()}>Tentar outro arquivo</button>}
            </div>
          )}
        </section>
        <p className="help">O PDF não sai do aparelho: a leitura é feita aqui. Os contatos do nutricionista que estão no PDF não são guardados.</p>
      </div>
    </>
  )
}
