import { useState } from 'react'
import { supabase } from '@/supabase'
import { Button } from '@/ui/Button'
import { Logo } from '@/ui/Logo'
import { Aviso, campoCls, Rotulo } from '@/ui/kit'
import { LIMITE, msgSenhaFraca, SENHA_MSG, senhaValida } from '@/lib/validar'
import { noProgramaWindows } from '@/lib/linkLogin'

// dica para o gerenciador de senhas do navegador
const DICA_SENHA = { novo: 'new-password', atual: 'current-password' }

interface Props {
  /** abre direto em "Esqueci minha senha" */
  recuperar?: boolean
  /** aviso vindo de um link de e-mail que não funcionou */
  aviso?: string | null
  onVoltar?: () => void
}

export default function Login({ recuperar = false, aviso = null, onVoltar }: Props) {
  const [primeiro, setPrimeiro] = useState(false) // primeiro acesso: criar a senha
  const [esqueci, setEsqueci] = useState(recuperar) // recuperar a senha por e-mail
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ texto: string; tipo: 'erro' | 'ok' } | null>(aviso ? { texto: aviso, tipo: 'erro' } : null)

  async function enviar(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    if (esqueci) {
      if (!email.trim()) { setBusy(false); return setMsg({ texto: 'Digite o seu e-mail.', tipo: 'erro' }) }
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin + window.location.pathname })
      // falha de verdade (limite de envios, sem internet): avisa. Conta que não existe responde igual a uma que existe, para não revelar quem tem acesso.
      if (error && (error.status === 429 || error.status === 0 || /rate|fetch|network/i.test(error.message))) setMsg({ texto: 'Não consegui enviar agora. Espere alguns minutos e tente de novo.', tipo: 'erro' })
      else setMsg({ texto: 'Se este e-mail tem acesso, enviamos um link para criar uma nova senha. Abra o link neste mesmo aparelho e navegador. Confira também o spam.', tipo: 'ok' })
    } else if (primeiro) {
      if (!senhaValida(senha)) {
        setBusy(false)
        return setMsg({ texto: SENHA_MSG, tipo: 'erro' })
      }
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password: senha })
      // Mensagem única de propósito: dizer "não foi convidado" revelaria quais e-mails têm convite.
      if (error?.code === 'weak_password') setMsg({ texto: msgSenhaFraca(error), tipo: 'erro' })
      else if (error) setMsg({ texto: 'Não consegui criar o acesso. Confira o e-mail e a senha e peça ao dono para conferir o convite.', tipo: 'erro' })
      else if (!data.session) setMsg({ texto: 'Quase lá! Abra o e-mail que enviamos e confirme. Depois volte aqui e entre com seu e-mail e senha.', tipo: 'ok' })
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })
      if (error) setMsg({ texto: 'E-mail ou senha incorretos.', tipo: 'erro' })
    }
    setBusy(false)
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background px-4 py-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <Logo className="size-20" />
        <p className="font-script text-5xl leading-none text-laranja">Cantinho do Acarajé</p>
        <p className="text-corpo text-muted-foreground">Gestão do bar, no celular e no computador.</p>
      </div>
      <form onSubmit={enviar} className="w-full max-w-[26rem] space-y-5 rounded-cartao border border-border bg-card p-7 shadow-suave" noValidate>
        <h1 className="font-display text-secao font-semibold">{esqueci ? 'Esqueci minha senha' : primeiro ? 'Primeiro acesso' : 'Entrar'}</h1>
        <div className="pesponto" aria-hidden />
        {esqueci && <p className="text-legenda text-muted-foreground">Digite o seu e-mail e enviaremos um link para criar uma nova senha.</p>}
        {primeiro && <p className="text-legenda text-muted-foreground">Use o e-mail que o dono convidou e crie uma senha. {SENHA_MSG}</p>}
        <div>
          <Rotulo htmlFor="email">E-mail</Rotulo>
          <input id="email" type="email" autoComplete="username" required maxLength={LIMITE.email} value={email} onChange={(e) => setEmail(e.target.value)} className={`${campoCls} mt-2`} />
        </div>
        {!esqueci && <div>
          <Rotulo htmlFor="senha">{primeiro ? 'Crie uma senha' : 'Senha'}</Rotulo>
          <input id="senha" type="password" autoComplete={DICA_SENHA[primeiro ? 'novo' : 'atual']} required value={senha} onChange={(e) => setSenha(e.target.value)} className={`${campoCls} mt-2`} />
        </div>}
        {msg && <Aviso tipo={msg.tipo === 'erro' ? 'erro' : 'ok'} className="py-3">{msg.texto}</Aviso>}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? 'Aguarde…' : esqueci ? 'Enviar link' : primeiro ? 'Criar acesso' : 'Entrar'}</Button>
        <button type="button" className="mx-auto block h-12 text-legenda font-semibold text-primary underline underline-offset-4" onClick={() => { setPrimeiro(esqueci ? false : !primeiro); setEsqueci(false); setMsg(null); if (esqueci) onVoltar?.() }}>
          {esqueci || primeiro ? 'Voltar para entrar' : 'Primeiro acesso'}
        </button>
        {!primeiro && !esqueci && (
          <button type="button" className="mx-auto block h-10 text-legenda font-semibold text-muted-foreground underline underline-offset-4" onClick={() => {
            // no programa de Windows o link do e-mail abre no navegador comum, então o pedido também tem de ser feito lá
            if (noProgramaWindows()) {
              window.open(window.location.origin + window.location.pathname + '#recuperar', '_blank')
              return setMsg({ texto: 'Abri o seu navegador. Peça o link e crie a senha nova por lá; depois volte e entre aqui.', tipo: 'ok' })
            }
            setEsqueci(true); setMsg(null)
          }}>
            Esqueci minha senha
          </button>
        )}
      </form>
    </div>
  )
}
