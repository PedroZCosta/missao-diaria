const CAMINHOS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  week: '<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2v4M16 2v4M3 10h18"/>',
  calendar: '<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2v4M16 2v4M3 10h18"/><path d="M8 14.5h.01M12 14.5h.01M16 14.5h.01M8 17.5h.01M12 17.5h.01"/>',
  repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 014-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 01-4 4H4"/>',
  wallet: '<path d="M3 7a2 2 0 012-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="3"/><circle cx="16.5" cy="13.5" r="1.2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
  moon: '<path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/>',
  flame: '<path d="M12 3c1 4 5 5.5 5 10a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  star: '<path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1-5.4-2.9-5.4 2.9 1.1-6.1-4.5-4.3 6.1-.8z"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z"/>',
  bottle: '<path d="M10 2h4M10 2v3L8 8v12a2 2 0 002 2h4a2 2 0 002-2V8l-2-3V2"/><path d="M8 13h8"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
  upload: '<path d="M12 15V3M7 8l5-5 5 5M4 20h16"/>',
  chat: '<path d="M20 4H4a1 1 0 00-1 1v11a1 1 0 001 1h3v4l5-4h8a1 1 0 001-1V5a1 1 0 00-1-1z"/><path d="M8 9h8M8 12.5h5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
  // estados da sincronização: a forma muda em cada um, não só a cor (RN173)
  nuvem_ok: '<path d="M6.5 19a4.5 4.5 0 01-.7-8.95A6 6 0 0117.4 8.6 5.2 5.2 0 0117.5 19z"/><path d="M9 13.4l2.2 2.2 4-4.2"/>',
  nuvem_seta: '<path d="M6.5 19a4.5 4.5 0 01-.7-8.95A6 6 0 0117.4 8.6 5.2 5.2 0 0117.5 19z"/><path d="M12 16.6v-5M9.8 13.6l2.2-2.2 2.2 2.2"/>',
  nuvem_off: '<path d="M6.5 19a4.5 4.5 0 01-.7-8.95A6 6 0 0117.4 8.6 5.2 5.2 0 0117.5 19z"/><path d="M4 4l16 17"/>',
  nuvem_alerta: '<path d="M6.5 19a4.5 4.5 0 01-.7-8.95A6 6 0 0117.4 8.6 5.2 5.2 0 0117.5 19z"/><path d="M12 10.8v3.2M12 16.4h.01"/>',
  nuvem_cadeado: '<path d="M6.5 19a4.5 4.5 0 01-.7-8.95A6 6 0 0117.4 8.6 5.2 5.2 0 0117.5 19z"/><rect x="9.2" y="13" width="5.6" height="4" rx="1"/><path d="M10.3 13v-1.1a1.7 1.7 0 013.4 0V13"/>',
} as const
export type NomeIcone = keyof typeof CAMINHOS

export function Icone({ nome, className = '' }: { nome: NomeIcone; className?: string }) {
  return <svg className={`ico ${className}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CAMINHOS[nome] }} />
}
