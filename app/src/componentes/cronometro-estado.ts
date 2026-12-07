// Início do check-in aberto. Gravado ao navegar (evento), lido ao salvar e pelo cronômetro.
export const cronometro = { inicio: 0 }
export const segundosDecorridos = () => Math.round((Date.now() - cronometro.inicio) / 1000)
