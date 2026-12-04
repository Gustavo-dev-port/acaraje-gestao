// Links de e-mail (recuperação de senha, confirmação) que não funcionam precisam avisar a pessoa, em vez de só
// mostrar a tela inicial. E o programa de Windows pede a recuperação pelo navegador comum, com "#recuperar".

export const LINK_INVALIDO = 'Este link venceu, já foi usado ou não é válido. Peça um novo em "Esqueci minha senha".'
// um código sem troca também acontece ao confirmar o cadastro em outro navegador, e aí a conta já está confirmada
export const LINK_OUTRO_NAVEGADOR = 'Se você estava confirmando o cadastro, entre com seu e-mail e senha. Se estava recuperando a senha, peça um novo link em "Esqueci minha senha" e abra no mesmo aparelho e navegador.'

function parametros(url: URL): URLSearchParams {
  const todos = new URLSearchParams(url.search)
  const hash = url.hash.replace(/^#/, '')
  // "#/contas" é uma rota do app; só o hash com pares chave=valor veio do servidor de login
  if (hash.includes('=') && !hash.startsWith('/')) for (const [k, v] of new URLSearchParams(hash)) todos.set(k, v)
  return todos
}

/**
 * O que dizer quando o pedido do link falha de verdade (limite de envios, sem internet).
 * Devolve null para os outros erros: a tela responde igual para conta que existe ou não.
 */
export function msgFalhaEnvio(erro: { status?: number; code?: string; message: string }): string | null {
  if (erro.status === 429 || /rate limit/i.test(erro.message)) {
    const segundos = /after (\d+) seconds?/i.exec(erro.message)?.[1]
    if (segundos) return `Acabamos de receber um pedido. Espere ${segundos} segundos e tente de novo.`
    if (erro.code === 'over_email_send_rate_limit') return 'O limite de e-mails do sistema foi atingido. Espere cerca de 1 hora e tente de novo, clicando uma vez só.'
    return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.'
  }
  if (erro.status === 0 || /fetch|network/i.test(erro.message)) return 'Não consegui falar com o sistema. Confira a internet e tente de novo.'
  return null
}

/** O endereço trouxe resposta do servidor de login? */
export function veioDeLink(href: string): boolean {
  const p = parametros(new URL(href))
  return ['code', 'error', 'error_code', 'error_description', 'access_token'].some((k) => p.has(k))
}

/**
 * Decide o aviso depois que o supabase-js terminou de ler o endereço.
 * `hrefDepois` é o endereço nesse momento: o supabase-js só tira o `code` quando a troca dá certo.
 */
export function avisoDoLink(hrefInicial: string, hrefDepois: string): string | null {
  const antes = parametros(new URL(hrefInicial))
  // erro do servidor, ou link no formato antigo (token no endereço), que este app não aceita (PKCE)
  if (antes.has('error') || antes.has('error_code') || antes.has('error_description') || antes.has('access_token')) return LINK_INVALIDO
  if (antes.has('code') && parametros(new URL(hrefDepois)).has('code')) return LINK_OUTRO_NAVEGADOR
  return null
}

/** O endereço como a página abriu (lido antes de qualquer limpeza). */
export const HREF_INICIAL = typeof window === 'undefined' ? 'http://localhost/' : window.location.href

export const pediuRecuperacao = () => typeof window !== 'undefined' && window.location.hash === '#recuperar'

/** Está rodando dentro do programa de Windows? (ele se identifica no user agent) */
export const noProgramaWindows = () => typeof navigator !== 'undefined' && navigator.userAgent.includes('CantinhoDesktop')
