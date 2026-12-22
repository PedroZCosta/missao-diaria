// Fase do céu de fundo pela hora local. Só a hora: o app não tem dados de clima.
export type FaseDoCeu = 'amanhecer' | 'dia' | 'entardecer' | 'noite'

/** Amanhecer de 5h a 8h, dia de 8h a 17h, entardecer de 17h a 19h30 e noite no resto. O início de cada faixa já é dela. */
export function faseDoCeu(data: Date): FaseDoCeu {
  const min = data.getHours() * 60 + data.getMinutes()
  if (min >= 5 * 60 && min < 8 * 60) return 'amanhecer'
  if (min >= 8 * 60 && min < 17 * 60) return 'dia'
  if (min >= 17 * 60 && min < 19 * 60 + 30) return 'entardecer'
  return 'noite'
}
