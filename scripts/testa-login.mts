// Testes das regras de link de e-mail e de senha. Rodar: node scripts/testa-login.mts
import assert from 'node:assert/strict'
import { avisoDoLink, LINK_INVALIDO, LINK_OUTRO_NAVEGADOR, msgFalhaEnvio, veioDeLink } from '../src/lib/linkLogin.ts'
import { msgSenhaFraca, SENHA_MSG, senhaValida } from '../src/lib/validar.ts'

const base = 'https://site.example/'
let n = 0
const t = (nome: string, fn: () => void) => { fn(); n++; console.log('ok', nome) }

t('endereço comum e rota do app não são link', () => {
  for (const u of [base, base + '#/contas', base + '#recuperar']) { assert.equal(veioDeLink(u), false); assert.equal(avisoDoLink(u, u), null) }
})
t('link antigo, com token no endereço', () => assert.equal(avisoDoLink(base + '#access_token=x&type=recovery', base), LINK_INVALIDO))
t('link vencido (erro no hash e na busca)', () => {
  assert.equal(avisoDoLink(base + '#error=access_denied&error_code=otp_expired', base), LINK_INVALIDO)
  assert.equal(avisoDoLink(base + '?error=access_denied&error_description=x', base), LINK_INVALIDO)
})
t('código que deu certo some do endereço', () => assert.equal(avisoDoLink(base + '?code=abc', base), null))
t('código que não deu certo continua no endereço', () => assert.equal(avisoDoLink(base + '?code=abc', base + '?code=abc'), LINK_OUTRO_NAVEGADOR))
t('senha: tamanho e quatro grupos', () => {
  assert.equal(senhaValida('Abcdefg1!x'), true)
  for (const s of ['Abc1!', 'abcdefgh1!', 'ABCDEFGH1!', 'Abcdefghi!', 'Abcdefgh12', 'Abcdefgh1 ', 'Ábcdefgh1é']) assert.equal(senhaValida(s), false, s)
  for (const c of "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~") assert.equal(senhaValida('Abcdefgh1' + c), true, c)
})
t('senha recusada pelo servidor: vazada ou fora das regras', () => {
  assert.match(msgSenhaFraca({ reasons: ['pwned'] }), /vazamentos/)
  assert.equal(msgSenhaFraca({ reasons: ['characters'] }), SENHA_MSG)
  assert.equal(msgSenhaFraca(null), SENHA_MSG)
})
t('falha ao pedir o link: limite por hora, intervalo, internet e conta inexistente', () => {
  assert.match(msgFalhaEnvio({ status: 429, code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' })!, /1 hora/)
  assert.match(msgFalhaEnvio({ status: 429, code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 47 seconds.' })!, /47 segundos/)
  assert.match(msgFalhaEnvio({ status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' })!, /alguns minutos/)
  assert.match(msgFalhaEnvio({ status: 0, message: 'Failed to fetch' })!, /internet/)
  assert.equal(msgFalhaEnvio({ status: 400, code: 'user_not_found', message: 'User not found' }), null)
})
console.log(`\n${n} testes de login passaram.`)
