import { useEffect, useRef, type ReactNode } from 'react'
import { ajusteDoTeclado, deslocamentoDaFolha, deveFechar, inicioDoArrasto, primeiroMovimento, velocidade } from '../dominio/folha'

/** Campos em que o toque é para digitar ou escolher, nunca para arrastar a folha. */
const CAMPO = 'input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=slider]'
/** Altura (px) da faixa da alça no topo da folha, que vale como cabeçalho mesmo com o título rolado para fora. */
const FAIXA_ALCA = 32
/** Duração (ms) da folha voltando ou saindo depois de soltar. */
const SOLTAR_MS = 200
/** Maior altura de janela já vista: no iPhone instalado a janela às vezes encolhe junto com o teclado. */
let janelaMax = 0

const movimentoReduzido = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const ehCampo = (el: Element | null): el is HTMLElement => !!el && el instanceof HTMLElement && el.matches(CAMPO)

/** Tudo que rola entre o dedo e a folha (a própria folha inclusive) está no topo? */
function rolagemNoTopo(alvo: Element, folha: HTMLElement): boolean {
  for (let el: Element | null = alvo; el; el = el.parentElement) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight + 1 && el.scrollTop > 0) {
      const oy = getComputedStyle(el).overflowY
      if (oy === 'auto' || oy === 'scroll') return false
    }
    if (el === folha) break
  }
  return true
}

/**
 * Confirmação modal sobre <dialog> nativo (foco preso e Esc fecham sozinhos). Ao abrir, o foco vai para o título,
 * ou para o elemento marcado com `data-foco` (o campo de título da folha de evento, a busca da folha "Área").
 * Pode abrir sobre outra folha (a "Área" sobre "Novo evento"): `idTitulo` evita repetir o id, e o fechar de uma não fecha a outra.
 * No celular a folha fecha arrastando para baixo (pela alça, pelo título ou pelo conteúdo rolado até o topo), pelo mesmo
 * caminho do Esc e do Cancelar, e sobe acima do teclado quando um campo dela está em foco.
 */
export function Dialogo({ aberto, aoFechar, titulo, children, idTitulo = 'dlg-titulo' }: { aberto: boolean; aoFechar: () => void; titulo: string; children: ReactNode; idTitulo?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (aberto && !d.open) {
      d.style.transform = ''
      d.style.transition = ''
      d.showModal()
      ;(d.querySelector<HTMLElement>('[data-foco]') ?? d.querySelector('h3'))?.focus()
    }
    if (!aberto && d.open) d.close()
  }, [aberto])

  // Arrastar para baixo para fechar.
  useEffect(() => {
    const d = ref.current
    if (!d || !aberto) return
    let inicio: { x: number; y: number } | null = null
    let ultimo = { y: 0, t: 0, v: 0 }
    let arrastando = false
    let soltando = 0

    const daFolha = (alvo: EventTarget | null): alvo is Element => alvo instanceof Element && alvo.closest('dialog') === d
    const aoTocar = (e: TouchEvent) => {
      inicio = null
      arrastando = false
      if (e.touches.length !== 1 || soltando || !daFolha(e.target)) return
      const t = e.touches[0]
      const topo = d.getBoundingClientRect().top
      const h3 = d.querySelector(':scope > h3')
      const naAlca = t.clientY < topo + FAIXA_ALCA || (!!h3 && t.clientY <= h3.getBoundingClientRect().bottom)
      const emCampo = !!e.target.closest(CAMPO)
      if (inicioDoArrasto({ emCampo, naAlca, rolagemNoTopo: rolagemNoTopo(e.target, d) }) === 'nao') return
      inicio = { x: t.clientX, y: t.clientY }
      ultimo = { y: t.clientY, t: e.timeStamp, v: 0 }
    }
    const aoMover = (e: TouchEvent) => {
      if (!inicio) return
      const t = e.touches[0]
      const dy = t.clientY - inicio.y
      if (!arrastando) {
        const m = primeiroMovimento(t.clientX - inicio.x, dy)
        if (m === 'esperar') return
        if (m === 'soltar') { inicio = null; return }
        arrastando = true
        // o teclado sairia na frente da folha descendo
        if (ehCampo(document.activeElement) && d.contains(document.activeElement)) document.activeElement.blur()
        d.style.transition = 'none'
      }
      e.preventDefault() // a folha anda no lugar da rolagem e do quique do iOS
      const ms = e.timeStamp - ultimo.t
      if (ms > 0) ultimo = { y: t.clientY, t: e.timeStamp, v: velocidade(t.clientY - ultimo.y, ms) }
      d.style.transform = `translateY(${deslocamentoDaFolha(dy)}px)`
    }
    const aoSoltar = (e: TouchEvent) => {
      if (!inicio || !arrastando) { inicio = null; return }
      const t = e.changedTouches[0]
      const desl = deslocamentoDaFolha(t.clientY - inicio.y)
      // dedo parado antes de soltar não conta como peteleco
      const v = e.timeStamp - ultimo.t > 100 ? 0 : ultimo.v
      inicio = null
      arrastando = false
      const fecha = deveFechar({ deslocamento: desl, altura: d.getBoundingClientRect().height, velocidade: v })
      const reduzido = movimentoReduzido()
      if (fecha && reduzido) { d.close(); return }
      d.style.transition = reduzido ? 'none' : `transform ${SOLTAR_MS}ms cubic-bezier(.2,.8,.2,1)`
      d.style.transform = fecha ? 'translateY(100%)' : ''
      soltando = window.setTimeout(() => {
        soltando = 0
        if (fecha && d.open) d.close() // dispara onClose: o mesmo caminho do Esc e do Cancelar
        d.style.transition = ''
        if (!fecha) d.style.transform = ''
      }, reduzido ? 0 : SOLTAR_MS)
    }
    const aoCancelar = () => {
      inicio = null
      if (!arrastando) return
      arrastando = false
      d.style.transition = ''
      d.style.transform = ''
    }
    d.addEventListener('touchstart', aoTocar, { passive: true })
    d.addEventListener('touchmove', aoMover, { passive: false })
    d.addEventListener('touchend', aoSoltar)
    d.addEventListener('touchcancel', aoCancelar)
    return () => {
      d.removeEventListener('touchstart', aoTocar)
      d.removeEventListener('touchmove', aoMover)
      d.removeEventListener('touchend', aoSoltar)
      d.removeEventListener('touchcancel', aoCancelar)
      if (soltando) window.clearTimeout(soltando)
    }
  }, [aberto])

  // Teclado: a folha sobe acima dele, cabe na área visível e o campo em foco fica à vista.
  useEffect(() => {
    const d = ref.current
    const vv = window.visualViewport
    if (!d || !aberto || !vv) return
    let quadro = 0
    let vivo = true
    const limpar = () => {
      delete d.dataset.teclado
      d.style.removeProperty('--teclado-baixo')
      d.style.removeProperty('--folha-max')
    }
    const ajustar = () => {
      quadro = 0
      janelaMax = Math.max(janelaMax, window.innerHeight)
      const foco = document.activeElement
      const campo = ehCampo(foco) && foco.closest('dialog') === d ? foco : null
      const a = ajusteDoTeclado({ janela: window.innerHeight, janelaMax, visivel: vv.height, topo: vv.offsetTop, campoEmFoco: !!campo })
      if (!a.teclado || !campo) return limpar()
      d.dataset.teclado = ''
      d.style.setProperty('--teclado-baixo', `${a.baixo}px`)
      d.style.setProperty('--folha-max', `${a.alturaMax}px`)
      // rola só a folha: o campo fica entre o topo e a barra de ações, que gruda no pé com o teclado aberto
      const caixa = d.getBoundingClientRect()
      const r = campo.getBoundingClientRect()
      const acoes = [...d.querySelectorAll<HTMLElement>('.acoes')].find((el) => getComputedStyle(el).position === 'sticky' && !el.contains(campo))
      const fundo = caixa.bottom - (acoes?.offsetHeight ?? 0) - 8
      const teto = caixa.top + 8
      if (r.bottom > fundo) d.scrollTop += r.bottom - fundo
      else if (r.top < teto) d.scrollTop -= teto - r.top
    }
    const agendar = () => { if (vivo && !quadro) quadro = requestAnimationFrame(ajustar) }
    // o teclado termina de subir depois do foco: mede de novo quando a área visível muda e um pouco depois
    const aoFocar = () => { agendar(); window.setTimeout(agendar, 350) }
    vv.addEventListener('resize', agendar)
    vv.addEventListener('scroll', agendar)
    d.addEventListener('focusin', aoFocar)
    d.addEventListener('focusout', aoFocar)
    agendar()
    return () => {
      vivo = false
      vv.removeEventListener('resize', agendar)
      vv.removeEventListener('scroll', agendar)
      d.removeEventListener('focusin', aoFocar)
      d.removeEventListener('focusout', aoFocar)
      if (quadro) cancelAnimationFrame(quadro)
      limpar()
    }
  }, [aberto])

  return (
    <dialog ref={ref} onClose={(e) => { if (e.target === e.currentTarget) aoFechar() }} aria-labelledby={idTitulo}>
      <h3 id={idTitulo} tabIndex={-1} style={{ outline: 'none' }}>{titulo}</h3>
      {aberto && children}
    </dialog>
  )
}
