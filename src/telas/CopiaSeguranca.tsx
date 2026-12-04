import { Download } from 'lucide-react'
import { useApp } from '@/lib/ctx'
import { iniciarCopia, lerHistorico, useCopia } from '@/lib/copiaExecucao'
import { Button } from '@/ui/Button'
import { Aviso } from '@/ui/kit'

const DIAS_PARA_AVISAR = 7
const diasDesde = (quando: number) => Math.floor((Date.now() - quando) / 86_400_000)
const haQuanto = (dias: number) => (dias <= 0 ? 'nas últimas 24 horas' : dias === 1 ? 'há 1 dia' : `há ${dias} dias`)

export default function CopiaSeguranca() {
  const { companyId, userId } = useApp()
  const { andamento, resultado, usuario } = useCopia() // atualiza a tela também quando a cópia termina
  const { completa, parcial } = lerHistorico(companyId)
  const dias = completa ? diasDesde(completa) : null

  return (
    <section className="rounded-cartao border border-border bg-card p-6 shadow-suave">
      <h2 className="text-secao font-bold">Cópia de segurança</h2>
      <p className="mt-1 text-corpo text-muted-foreground">Baixa um arquivo .zip com os dados e as fotos das notas. O arquivo não tem senha: guarde num pendrive ou numa pasta privada.</p>
      <div className="mt-4 space-y-4">
        {dias === null
          ? <Aviso tipo="atencao" className="py-3">Nenhuma cópia completa foi feita neste aparelho.</Aviso>
          : dias >= DIAS_PARA_AVISAR
            ? <Aviso tipo="atencao" className="py-3">A última cópia completa neste aparelho foi há {dias} dias. Faça uma nova.</Aviso>
            : <p className="text-corpo">Última cópia completa neste aparelho: <strong>{haQuanto(dias)}</strong>.</p>}
        {parcial && <p className="text-corpo">Houve uma cópia {haQuanto(diasDesde(parcial.quando))} que saiu sem {parcial.faltando} anexo(s).</p>}
        <Button onClick={() => iniciarCopia(companyId, userId)} disabled={andamento !== null}><Download /> {andamento ? 'Aguarde…' : 'Baixar cópia agora'}</Button>
        {andamento && <p role="status" className="text-corpo text-muted-foreground">{andamento} Não feche o sistema e evite lançar dados até terminar.</p>}
        {resultado && usuario === userId && <Aviso tipo={resultado.tipo} className="py-3">{resultado.texto}</Aviso>}
      </div>
    </section>
  )
}
