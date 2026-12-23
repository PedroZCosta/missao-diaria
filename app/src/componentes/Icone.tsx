// Linguagem visual: traço fino (espessura vem do CSS, 1,6 px), cantos suaves e dois tons.
// Contrato com o CSS: class="d" é o preenchimento suave (opacidade baixa) e class="p" é ponto sólido.
// duo repete a forma principal: primeiro como preenchimento suave, depois como traço.
const duo = (forma: string, resto = '') => forma.replace(/^<(\w+) /, '<$1 class="d" ') + forma + resto

const NUVEM = '<path d="M6.5 19a4.5 4.5 0 01-.7-8.95A6 6 0 0117.4 8.6 5.2 5.2 0 0117.5 19z"/>'

const CAMINHOS = {
  home: duo('<path d="M4.5 10.4L12 4.2l7.5 6.2v8.1a2 2 0 01-2 2h-11a2 2 0 01-2-2z"/>', '<path d="M9.75 20.5v-4.75a1.25 1.25 0 011.25-1.25h2a1.25 1.25 0 011.25 1.25v4.75"/>'),
  // semana em barras, para não confundir com o calendário
  week: '<rect class="d" x="10" y="4.5" width="4" height="15.5" rx="2"/><rect x="3.5" y="11" width="4" height="9" rx="2"/><rect x="10" y="4.5" width="4" height="15.5" rx="2"/><rect x="16.5" y="14" width="4" height="6" rx="2"/>',
  calendar: duo('<rect x="3.5" y="5" width="17" height="15.5" rx="4"/>', '<path d="M8 3.2v3.3M16 3.2v3.3M3.5 10h17"/><circle class="p" cx="8.3" cy="14.6" r="1"/><circle class="p" cx="12" cy="14.6" r="1"/>'),
  repeat: '<rect class="d" x="4.5" y="6" width="15" height="12" rx="4"/><path d="M4.5 11.5V10a4 4 0 014-4h11"/><path d="M16.5 3l3 3-3 3"/><path d="M19.5 12.5V14a4 4 0 01-4 4h-11"/><path d="M7.5 21l-3-3 3-3"/>',
  wallet: duo('<rect x="3" y="6.75" width="18" height="13.25" rx="3.75"/>', '<path d="M6.5 6.75v-.5A2.75 2.75 0 019.25 3.5h6.5a2.75 2.75 0 012.75 2.75v.5"/><path d="M21 11.25h-3.75a2.1 2.1 0 000 4.2H21"/>'),
  // Ajustes como controles deslizantes
  gear: '<circle class="d" cx="15" cy="7.5" r="2.4"/><circle class="d" cx="9" cy="16.5" r="2.4"/><path d="M4 7.5h8.6M17.4 7.5H20M4 16.5h2.6M11.4 16.5H20"/><circle cx="15" cy="7.5" r="2.4"/><circle cx="9" cy="16.5" r="2.4"/>',
  // glifos simples só em traço: precisam ler bem em caixas de 14 a 18 px
  check: '<path d="M5.5 12.6l4.2 4.1 8.8-9.2"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.5 12h13"/>',
  sun: duo('<circle cx="12" cy="12" r="4"/>', '<path d="M12 2.8v1.7M12 19.5v1.7M2.8 12h1.7M19.5 12h1.7M5.5 5.5l1.2 1.2M17.3 17.3l1.2 1.2M5.5 18.5l1.2-1.2M17.3 6.7l1.2-1.2"/>'),
  moon: duo('<path d="M20.2 14.2A8.3 8.3 0 019.8 3.8a8.3 8.3 0 1010.4 10.4z"/>', '<path d="M16.5 3.5v3M15 5h3"/>'),
  flame: duo('<path d="M12 21a6 6 0 006-6c0-3.1-1.9-5.3-3.4-7.1-.4 1.6-1.2 2.6-2.3 3.2.2-2.9-.8-5.6-3.1-7.5.1 3-1.3 4.7-2.5 6.3C5.9 11.2 6 13 6 15a6 6 0 006 6z"/>', '<path d="M12 21a2.7 2.7 0 002.7-2.7c0-1.5-1.1-2.5-2.7-4.3-1.6 1.8-2.7 2.8-2.7 4.3A2.7 2.7 0 0012 21z"/>'),
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  clock: duo('<circle cx="12" cy="12" r="8.5"/>', '<path d="M12 7.5V12l3 2"/>'),
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  star: duo('<path d="M12 3.6l2.5 5.3 5.8.7-4.3 4 1.1 5.8L12 16.6l-5.1 2.8L8 13.6l-4.3-4 5.8-.7z"/>'),
  bolt: duo('<path d="M13 3L5 13.5h6.5L10.5 21 19 10.5h-6.5z"/>'),
  shield: duo('<path d="M12 3.5l6.8 2.6a1 1 0 01.7.9v4.8c0 4.4-3 7.6-7.5 8.9-4.5-1.3-7.5-4.5-7.5-8.9V7a1 1 0 01.7-.9z"/>'),
  drop: duo('<path d="M12 3.5c3 3.4 5.75 6.6 5.75 10.25a5.75 5.75 0 01-11.5 0C6.25 10.1 9 6.9 12 3.5z"/>', '<path d="M9.4 14.3a2.7 2.7 0 002.1 2.5"/>'),
  bottle: duo('<path d="M10 3.5h4v2.3c0 .5.2 1 .5 1.4l1.1 1.4c.6.7.9 1.6.9 2.5V19a2 2 0 01-2 2h-5a2 2 0 01-2-2v-7.9c0-.9.3-1.8.9-2.5l1.1-1.4c.3-.4.5-.9.5-1.4z"/>', '<path d="M7.5 13.5h9"/>'),
  alert: duo('<path d="M10.3 4.6a2 2 0 013.4 0l7 12.2a2 2 0 01-1.7 3H5a2 2 0 01-1.7-3z"/>', '<path d="M12 9.5v4"/><circle class="p" cx="12" cy="16.6" r="1"/>'),
  download: duo('<path d="M4 15v2.5A2.5 2.5 0 006.5 20h11a2.5 2.5 0 002.5-2.5V15"/>', '<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5"/>'),
  upload: duo('<path d="M4 15v2.5A2.5 2.5 0 006.5 20h11a2.5 2.5 0 002.5-2.5V15"/>', '<path d="M12 14.5v-11M7.5 8L12 3.5 16.5 8"/>'),
  chat: duo('<path d="M12 20.2a8.2 8.2 0 10-7.3-4.45L3.8 20.2l4.45-.9A8.2 8.2 0 0012 20.2z"/>', '<path d="M8.7 10.5h6.6M8.7 13.7h4"/>'),
  camera: duo('<path d="M3.5 9a2.5 2.5 0 012.5-2.5h1.9l1.4-2.2h5.4l1.4 2.2H18A2.5 2.5 0 0120.5 9v8.5A2.5 2.5 0 0118 20H6a2.5 2.5 0 01-2.5-2.5z"/>', '<circle cx="12" cy="13.2" r="3.6"/>'),
  mic: duo('<rect x="9" y="3" width="6" height="11.5" rx="3"/>', '<path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3"/>'),
  // estados da sincronização: a forma muda em cada um, não só a cor (RN173)
  nuvem_ok: duo(NUVEM, '<path d="M9 13.4l2.2 2.2 4-4.2"/>'),
  nuvem_seta: duo(NUVEM, '<path d="M12 16.6v-5M9.8 13.6l2.2-2.2 2.2 2.2"/>'),
  nuvem_off: duo(NUVEM, '<path d="M4.5 4.5l15 16"/>'),
  nuvem_alerta: duo(NUVEM, '<path d="M12 10.8v3"/><circle class="p" cx="12" cy="16.3" r="1"/>'),
  nuvem_cadeado: duo(NUVEM, '<rect x="9.2" y="13" width="5.6" height="4" rx="1"/><path d="M10.3 13v-1.1a1.7 1.7 0 013.4 0V13"/>'),
  // Dieta
  fwd: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  prato: duo('<circle cx="12" cy="12.5" r="7.5"/>', '<circle cx="12" cy="12.5" r="4"/><path d="M3 4v4.5a1.5 1.5 0 003 0V4M4.5 9v11M21 4c-1.5 1-2 3-2 5v3h2V20"/>'),
  folha: duo('<path d="M5 19c0-8 5-13.5 14.5-14.5C19 14 13.5 19 5.5 19z"/>', '<path d="M5 19l8-8"/>'),
  info: duo('<circle cx="12" cy="12" r="8.5"/>', '<path d="M12 11v5.5"/><circle class="p" cx="12" cy="7.9" r="1"/>'),
  naoachei: duo('<circle cx="10.5" cy="10.5" r="6"/>', '<path d="M15 15l5 5M8.4 8.4l4.2 4.2M12.6 8.4l-4.2 4.2"/>'),
  balanca: duo('<rect x="3.5" y="4" width="17" height="16.5" rx="4"/>', '<path d="M8 9.5a5 5 0 018 0"/><path d="M12 9.5l1.6-2"/>'),
  grafico: duo('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/>', '<path d="M7 15.5l3.5-3.5 2.5 2.5 4-5"/>'),
  doc: duo('<path d="M6.5 3.5h7l4 4v11a2 2 0 01-2 2h-9a2 2 0 01-2-2v-13a2 2 0 012-2z"/>', '<path d="M13.5 3.5v4h4M8.5 12.5h7M8.5 16h5"/>'),
  mais: '<circle class="p" cx="6" cy="12" r="1.6"/><circle class="p" cx="12" cy="12" r="1.6"/><circle class="p" cx="18" cy="12" r="1.6"/>',
  lapis: duo('<path d="M4.5 19.5l1-4.2L15.7 5.1a2 2 0 012.8 0l.4.4a2 2 0 010 2.8L8.7 18.5z"/>', '<path d="M13.5 7.3l3.2 3.2"/>'),
  // estados da refeição: troca de alimento (setas opostas) e saída do caminho (seta que desvia)
  troca: '<path d="M4.5 9h13l-3.5-3.5M19.5 15h-13l3.5 3.5"/>',
  desvio: '<path d="M6 20v-6.5a5 5 0 015-5h7.5"/><path d="M15.5 5.5l3 3-3 3"/><circle class="p" cx="6" cy="20" r="1.4"/>',
}
export type NomeIcone = keyof typeof CAMINHOS

export function Icone({ nome, className = '' }: { nome: NomeIcone; className?: string }) {
  return <svg className={`ico ${className}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CAMINHOS[nome] }} />
}
