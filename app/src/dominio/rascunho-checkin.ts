// Rascunho do check-in (H5.1): o que foi preenchido e ainda não salvo fica guardado em memória,
// por tipo e por dia, para voltar ao reabrir a tela. Some ao salvar, ao descartar e ao recarregar o app.

export type TipoCheckin = 'manha' | 'noite'

const rascunhos = new Map<TipoCheckin, { dia: string; form: unknown }>()

const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// guarda o formulário só se ele mudou em relação ao estado inicial; igual ao inicial, apaga
export function guardarRascunho<T>(tipo: TipoCheckin, dia: string, inicial: T, atual: T) {
  if (igual(inicial, atual)) rascunhos.delete(tipo)
  else rascunhos.set(tipo, { dia, form: atual })
}

// rascunho do mesmo tipo e do mesmo dia; o de outro dia é ignorado e apagado
export function lerRascunho<T>(tipo: TipoCheckin, dia: string): T | null {
  const r = rascunhos.get(tipo)
  if (!r) return null
  if (r.dia !== dia) {
    rascunhos.delete(tipo)
    return null
  }
  return r.form as T
}

export function limparRascunho(tipo: TipoCheckin) {
  rascunhos.delete(tipo)
}
