// Regras de entrada que valem em mais de uma tela.
// Atenção: isto melhora a experiência e barra erros de digitação. A proteção de verdade dos dados é do banco.

/** Tamanho mínimo da senha ao criar ou trocar. A política real (complexidade, senhas vazadas) é a do Supabase Auth. */
export const SENHA_MIN = 10
export const SENHA_MSG = `A senha precisa ter pelo menos ${SENHA_MIN} caracteres, com letra minúscula, letra maiúscula, número e símbolo (como ! @ #).`

/** Os mesmos quatro grupos que o Supabase Auth exige neste projeto (Password requirements). */
const GRUPOS_SENHA = [/[a-z]/, /[A-Z]/, /[0-9]/, /[!@#$%^&*()_+\-=[\]{};'\\:"|<>?,./`~]/]
export const senhaValida = (s: string) => s.length >= SENHA_MIN && GRUPOS_SENHA.every((g) => g.test(s))

/** Limites de texto (também usados em maxLength dos campos). */
export const LIMITE = { email: 254, nome: 120, nota: 60, observacao: 500, texto: 2000 } as const

/** E-mail em formato razoável (não prova que existe). */
export const emailValido = (s: string) => s.length <= LIMITE.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

/** CNPJ com dígitos verificadores corretos. Aceita só os 14 números. */
export function cnpjValido(digitos: string): boolean {
  if (!/^\d{14}$/.test(digitos) || /^(\d)\1{13}$/.test(digitos)) return false
  const calc = (base: string) => {
    let peso = base.length - 7
    let soma = 0
    for (const ch of base) {
      soma += Number(ch) * peso--
      if (peso < 2) peso = 9
    }
    const r = soma % 11
    return r < 2 ? 0 : 11 - r
  }
  const d1 = calc(digitos.slice(0, 12))
  const d2 = calc(digitos.slice(0, 12) + d1)
  return digitos.endsWith(`${d1}${d2}`)
}

/** O servidor recusou a senha: diz se foi por vazamento ou pelas regras. */
export const msgSenhaFraca = (erro: unknown) =>
  (erro as { reasons?: string[] } | null)?.reasons?.includes('pwned') ? 'Essa senha apareceu em vazamentos na internet. Escolha outra.' : SENHA_MSG
