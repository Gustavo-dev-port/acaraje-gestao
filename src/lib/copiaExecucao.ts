// A cópia em andamento vive aqui, fora da tela: assim ela continua se a pessoa mudar de tela, o resultado não se perde
// e não dá para começar uma segunda ao mesmo tempo.
import { useSyncExternalStore } from 'react'
import { supabase } from '@/supabase'
import { baixarAnexos, CopiaGrandeDemais, criarZip, ErroDeLeitura, lerDados, nomeDaCopia, SemPermissao, situacaoDaSessao, type Cliente } from '@/lib/copia'
import { toast } from '@/lib/toast'

export interface Resultado { tipo: 'ok' | 'atencao' | 'erro'; texto: string }
interface Estado { andamento: string | null; resultado: Resultado | null; usuario: string | null }
/** Datas (neste aparelho) da última cópia completa e da última que saiu faltando anexo. É só um lembrete. */
export interface Historico { completa?: number; parcial?: { quando: number; faltando: number } }

let estado: Estado = { andamento: null, resultado: null, usuario: null }
const ouvintes = new Set<() => void>()
const mudar = (parte: Partial<Estado>) => { estado = { ...estado, ...parte }; ouvintes.forEach((f) => f()) }
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f) } }

export const useCopia = () => useSyncExternalStore(assinar, () => estado)

const chave = (empresa: string) => `ca-copias:${empresa}`
export const lerHistorico = (empresa: string): Historico => {
  try { return (JSON.parse(localStorage.getItem(chave(empresa)) ?? '{}') as Historico) ?? {} } catch { return {} }
}
const guardarHistorico = (empresa: string, h: Historico) => { try { localStorage.setItem(chave(empresa), JSON.stringify(h)) } catch { /* sem armazenamento */ } }

class Cancelada extends Error {}
class SemConfirmacao extends Error {}
const naoFechar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }

export async function iniciarCopia(empresa: string, usuario: string) {
  if (estado.andamento !== null) return
  mudar({ andamento: 'Começando…', resultado: null, usuario })
  window.addEventListener('beforeunload', naoFechar)
  // se a pessoa sair da conta no meio, nenhum arquivo é gerado
  const situacao = async () => situacaoDaSessao(await supabase.auth.getSession(), usuario)
  const conferir = async () => {
    const s = await situacao()
    if (s === 'saiu') throw new Cancelada()
    if (s === 'sem-confirmacao') throw new SemConfirmacao()
  }
  const avisar = (andamento: string) => mudar({ andamento })
  try {
    const cliente = supabase as unknown as Cliente
    const dados = await lerDados(cliente, empresa, usuario, avisar)
    const quando = new Date()
    const zip = criarZip(empresa, quando)
    const anexos = await baixarAnexos(cliente, dados, empresa, zip.anexo, avisar, conferir)
    avisar('Montando o arquivo…')
    await new Promise((r) => setTimeout(r, 50)) // deixa a mensagem aparecer antes do trabalho pesado
    const arquivo = zip.fechar(dados, anexos)
    await conferir()
    const nome = nomeDaCopia(quando)
    const url = URL.createObjectURL(arquivo)
    const a = document.createElement('a')
    a.href = url
    a.download = nome
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)

    const faltando = anexos.falhas.length
    const historico = lerHistorico(empresa)
    guardarHistorico(empresa, faltando ? { ...historico, parcial: { quando: quando.getTime(), faltando } } : { completa: quando.getTime() })
    if (faltando) {
      mudar({ resultado: { tipo: 'atencao', texto: `Cópia gerada, mas ${faltando} anexo(s) ficaram de fora. O LEIA-ME.txt dentro do arquivo diz de quais lançamentos são.` } })
      toast.erro('Cópia gerada sem alguns anexos.', 'Veja os detalhes em Configurações.')
    } else {
      mudar({ resultado: { tipo: 'ok', texto: `Pronto: ${nome}. Confira se ele está na pasta de downloads e guarde num lugar protegido.` } })
      toast.ok('Cópia de segurança gerada.')
    }
  } catch (erro) {
    // quem saiu da conta no meio (em qualquer etapa) não precisa de mensagem de erro
    if (erro instanceof Cancelada || await situacao().catch(() => null) === 'saiu') return
    console.error(erro)
    const texto = erro instanceof ErroDeLeitura ? `${erro.message} Confira a internet e tente de novo.`
      : erro instanceof SemPermissao || erro instanceof CopiaGrandeDemais ? erro.message
      : erro instanceof SemConfirmacao ? 'Não consegui confirmar a sua sessão. Confira a internet e tente de novo.'
      : 'Não consegui montar o arquivo neste aparelho. Tente de novo num computador.'
    mudar({ resultado: { tipo: 'erro', texto: `${texto} Nenhuma cópia foi gerada.` } })
    toast.erro('A cópia de segurança não foi gerada.', texto)
  } finally {
    window.removeEventListener('beforeunload', naoFechar)
    mudar({ andamento: null })
  }
}
