// Testes das regras de link de e-mail e de senha. Rodar: node scripts/testa-login.mts
import assert from 'node:assert/strict'
import { avisoDoLink, LINK_INVALIDO, LINK_OUTRO_NAVEGADOR, veioDeLink } from '../src/lib/linkLogin.ts'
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
console.log(`\n${n} testes de login passaram.`)
