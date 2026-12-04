// Testes da cópia de segurança, sem banco. Rodar: node scripts/testa-copia.mts
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { baixarAnexos, caminhoSeguro, criarZip, csv, lerDados, nomeDaCopia, nomeNoZip, planilhas, situacaoDaSessao, TABELAS, type Cliente, type Linha } from '../src/lib/copia.ts'

const E = 'empresa-1', U = 'u1'
const base = { companies: [{ id: E }], company_members: [{ user_id: U, role: 'dono' }] }
function falso(tabelas: Record<string, Linha[]>, quebrada = '', arquivos: Record<string, string> = {}, limite = 1000) {
  const pedidos: { tabela: string; filtro: unknown[]; ordem: string[]; de: number; depois?: unknown }[] = []
  const cliente: Cliente = {
    from: (tabela) => ({
      select: () => {
        const p: { tabela: string; filtro: unknown[]; ordem: string[]; de: number; depois?: number } = { tabela, filtro: [], ordem: [], de: 0 }
        const api = {
          eq: (c: string, v: unknown) => { p.filtro = [c, v]; return api },
          in: (c: string, v: unknown[]) => { p.filtro = [c, v]; return api },
          gt: (_c: string, v: unknown) => { p.depois = v as number; return api },
          order: (c: string) => { p.ordem.push(c); return api },
          range: async (de: number, ate: number) => {
            pedidos.push({ ...p, de })
            if (tabela === quebrada) return { data: null, error: { message: 'x' } }
            const todas = (tabelas[tabela] ?? []).filter((l) => p.depois === undefined || (l.id as number) > p.depois)
            return { data: todas.slice(de, Math.min(ate + 1, de + limite)), error: null }
          },
        }
        return api
      },
    }),
    storage: { from: () => ({ download: async (c) => (c in arquivos ? { data: new Blob([arquivos[c]]), error: null } : { data: null, error: { message: 'x' } }) }) },
  }
  return { cliente, pedidos }
}

let n = 0
const t = async (nome: string, fn: () => unknown) => { await fn(); n++; console.log('ok', nome) }

await t('lê todas as tabelas, em partes, filtrando pela empresa', async () => {
  const muitas = Array.from({ length: 2345 }, (_, i) => ({ id: i }))
  const metas = Array.from({ length: 1200 }, (_, i) => ({ category_id: i }))
  const { cliente, pedidos } = falso({ ...base, expenses: muitas, category_goals: metas, profiles: [{ id: 1 }] })
  const d = await lerDados(cliente, E, U)
  assert.equal(d.expenses.length, 2345)
  assert.equal(d.category_goals.length, 1200)
  assert.deepEqual(Object.keys(d).sort(), [...Object.keys(TABELAS), 'profiles'].sort())
  assert.deepEqual(pedidos.filter((p) => p.tabela === 'expenses').map((p) => p.depois), [undefined, 999, 1999, 2344])
  assert.deepEqual(pedidos.find((p) => p.tabela === 'companies')!.filtro, ['id', E])
  assert.deepEqual(pedidos.find((p) => p.tabela === 'settings')!.filtro, ['company_id', E])
  assert.deepEqual(pedidos.find((p) => p.tabela === 'profiles')!.filtro, ['id', [U]])
  assert.ok(pedidos.every((p) => p.ordem.length > 0))
  assert.ok(!pedidos.some((p) => p.tabela === 'member_invites'))
})
await t('servidor com limite menor que a página não corta nada', async () => {
  const d = await lerDados(falso({ ...base, expenses: Array.from({ length: 250 }, (_, i) => ({ id: i })) }, '', {}, 100).cliente, E, U)
  assert.equal(d.expenses.length, 250)
})
await t('uma tabela que falha cancela a cópia', async () => {
  await assert.rejects(lerDados(falso(base, 'revenues').cliente, E, U), /revenues/)
})
await t('sem permissão de dono não há cópia', async () => {
  await assert.rejects(lerDados(falso({}).cliente, E, U), /permissão/)
  await assert.rejects(lerDados(falso({ ...base, company_members: [{ user_id: U, role: 'socio' }] }).cliente, E, U), /permissão/)
})
await t('anexo que falha ou tem caminho estranho é listado, sem parar', async () => {
  const dados = { attachments: [{ path: `${E}/a.jpg` }, { path: `${E}/sumiu.pdf` }, { path: `${E}/../x.jpg` }, { path: 'outra/a.jpg' }] }
  const recebidos: string[] = []
  const arquivos = { [`${E}/a.jpg`]: 'foto', [`${E}/../x.jpg`]: 'n', 'outra/a.jpg': 'n' }
  const r = await baixarAnexos(falso({}, '', arquivos).cliente, dados, E, (c) => recebidos.push(c))
  assert.deepEqual(recebidos, [`${E}/a.jpg`])
  assert.equal(r.copiados, 1)
  assert.equal(r.falhas.length, 3)
  assert.equal(caminhoSeguro(`${E}/a?b.jpg`, E), false)
})
await t('cancelamento interrompe os downloads', async () => {
  await assert.rejects(baixarAnexos(falso({}).cliente, { attachments: [{ path: `${E}/a.jpg` }] }, E, () => {}, () => {}, async () => { throw new Error('saiu') }), /saiu/)
})
await t('nomes no zip não escapam da pasta de anexos', () => {
  assert.equal(nomeNoZip(`${E}/2026/12/a.jpg`, E), 'anexos/2026/12/a.jpg')
  assert.equal(nomeNoZip('../../windows/x.exe', E), 'anexos/windows/x.exe.bin')
  assert.equal(nomeNoZip(String.raw`C:\x\..\y.PDF`, E), 'anexos/C_/x/y.PDF')
  assert.equal(nomeNoZip('..', E), 'anexos/sem-nome.bin')
  assert.equal(nomeNoZip(`${E}/x.hta. `, E), 'anexos/x.hta.bin')
})
await t('planilha: aspas, fórmulas e números', () => {
  const s = csv(['a'], [['=SOMA(A1)'], ['diz "oi"'], [-3.5], [null]])
  assert.ok(s.startsWith('\ufeff"a"'))
  assert.deepEqual(s.split('\r\n').slice(1), ['"\'=SOMA(A1)"', '"diz ""oi"""', '"-3,5"', '""'])
})
await t('lançamentos com nomes, valores, total e lixeira', () => {
  const excluido = new Date(2026, 11, 4, 23, 30)
  const p = planilhas({
    categories: [{ id: 'p', name: 'Bebidas', parent_id: null }, { id: 'c', name: 'Cervejas', parent_id: 'p' }],
    suppliers: [{ id: 's', nickname: 'Distribuidora', cnpj: '01234567000189' }],
    expenses: [{ date: '2026-12-04', supplier_id: 's', category_id: 'c', amount_cents: 168000, payment_method: 'BankSlip', status: 'Paid', invoice_number: '000123', deleted_at: excluido.toISOString() }],
  })
  assert.ok(p['lancamentos.csv'].includes('"04/12/2026";"Distribuidora";"Bebidas";"Cervejas";"1680";"não";"Boleto";"Pago";"";"\'000123"'))
  assert.ok(p['lancamentos.csv'].endsWith('"04/12/2026"'))
  assert.ok(p['fornecedores.csv'].includes('"01.234.567/0001-89"'))
})
await t('zip abre e traz tudo', async () => {
  const quando = new Date(2026, 11, 4, 12)
  const zip = criarZip(E, quando)
  zip.anexo(`${E}/a.jpg`, new Uint8Array([1, 2]))
  zip.anexo(`${E}/A.jpg`, new Uint8Array([3]))
  const blob = zip.fechar({ expenses: [{ id: 'e1', date: '2026-12-01', amount_cents: 500, notes: 'acarajé' }], attachments: [{ path: 'x.pdf', expense_id: 'e1' }] }, { copiados: 2, falhas: ['x.pdf'] })
  const f = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  assert.equal(nomeDaCopia(quando), 'copia-cantinho-2026-12-04.zip')
  assert.equal(JSON.parse(strFromU8(f['dados-completos.json'])).tabelas.expenses[0].notes, 'acarajé')
  assert.match(strFromU8(f['LEIA-ME.txt']), /NÃO foram copiados: 1[\s\S]*01\/12\/2026[\s\S]*5,00 - x\.pdf/)
  assert.deepEqual([...f['anexos/a.jpg']], [1, 2])
  assert.deepEqual([...f['anexos/A-2.jpg']], [3])
  assert.ok('planilhas/lancamentos.csv' in f)
})
await t('sessão: sair da conta é diferente de não conseguir confirmar', () => {
  assert.equal(situacaoDaSessao({ data: { session: { user: { id: U } } }, error: null }, U), 'ok')
  assert.equal(situacaoDaSessao({ data: { session: null }, error: null }, U), 'saiu')
  assert.equal(situacaoDaSessao({ data: { session: { user: { id: 'outro' } } }, error: null }, U), 'saiu')
  assert.equal(situacaoDaSessao({ data: { session: null }, error: { message: 'Failed to fetch' } }, U), 'sem-confirmacao')
})
await t('para antes de passar do que cabe num zip', () => {
  const pequeno = criarZip(E, new Date(), { bytes: 3, arquivos: 10 })
  pequeno.anexo(`${E}/a.jpg`, new Uint8Array(3))
  assert.throws(() => pequeno.anexo(`${E}/b.jpg`, new Uint8Array(1)), /tamanho/)
  const poucos = criarZip(E, new Date(), { bytes: 100, arquivos: 1 })
  poucos.anexo(`${E}/a.jpg`, new Uint8Array(1))
  assert.throws(() => poucos.anexo(`${E}/b.jpg`, new Uint8Array(1)), /tamanho/)
})
console.log(`\n${n} testes da cópia passaram.`)
