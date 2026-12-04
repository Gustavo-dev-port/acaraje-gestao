// Cópia de segurança: lê todos os dados da empresa, monta planilhas e um .zip no próprio aparelho.
// Só leitura. O cliente do Supabase entra por parâmetro para dar para testar sem banco (scripts/testa-copia.mts).
import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate'

export type Linha = Record<string, unknown>
export type Dados = Record<string, Linha[]>

// tabela -> colunas que dão uma ordem fixa (a chave dela), para as páginas não se misturarem.
// member_invites fica de fora de propósito (convites pendentes não são dados do negócio).
export const TABELAS: Record<string, string[]> = {
  companies: ['id'], company_members: ['user_id'], categories: ['id'], category_goals: ['category_id'], suppliers: ['id'],
  recurrences: ['id'], expenses: ['id'], attachments: ['id'], revenues: ['id'], categorization_rules: ['id'], csv_mappings: ['id'],
  import_batches: ['id'], settings: ['key'], ingredients: ['id'], ingredient_prices: ['id'], products: ['id'], recipe_items: ['id'],
  stock_movements: ['id'], audit_log: ['id'],
}
const PAGINA = 1000

interface Consulta {
  eq: (coluna: string, valor: unknown) => Consulta
  in: (coluna: string, valores: unknown[]) => Consulta
  gt: (coluna: string, valor: unknown) => Consulta
  order: (coluna: string) => Consulta
  range: (de: number, ate: number) => PromiseLike<{ data: Linha[] | null; error: unknown }>
}
export interface Cliente {
  from: (tabela: string) => { select: (colunas: string) => unknown }
  storage: { from: (bucket: string) => { download: (caminho: string) => Promise<{ data: Blob | null; error: unknown }> } }
}

export class ErroDeLeitura extends Error {}
export class SemPermissao extends Error {}
export class CopiaGrandeDemais extends Error {}

/**
 * O que a resposta do getSession significa no meio da cópia. Sem internet com o login vencido, ela vem sem sessão e com
 * erro: isso não é a pessoa ter saído, e precisa ser avisado.
 */
export function situacaoDaSessao(resposta: { data: { session: { user: { id: string } } | null }; error?: unknown }, usuario: string): 'ok' | 'saiu' | 'sem-confirmacao' {
  if (!resposta.data.session && resposta.error) return 'sem-confirmacao'
  return resposta.data.session?.user.id === usuario ? 'ok' : 'saiu'
}

/**
 * Lê uma tabela inteira, só parando numa página vazia (assim um limite menor no servidor não corta nada).
 * Quando a chave é "id", continua a partir do último id lido: alguém apagando uma linha no meio não faz pular outra.
 */
async function lerTabela(cliente: Cliente, tabela: string, ordem: string[], filtrar: (c: Consulta) => Consulta): Promise<Linha[]> {
  const porId = ordem.length === 1 && ordem[0] === 'id'
  const todas: Linha[] = []
  let ultimo: unknown
  for (;;) {
    let c = filtrar(cliente.from(tabela).select('*') as Consulta)
    for (const coluna of ordem) c = c.order(coluna)
    if (porId && ultimo !== undefined) c = c.gt('id', ultimo)
    const de = porId ? 0 : todas.length
    const { data, error } = await c.range(de, de + PAGINA - 1)
    if (error) throw error
    if (!data?.length) return todas
    todas.push(...data)
    if (porId) {
      const novo = data[data.length - 1].id
      if (novo === ultimo) throw new Error('a leitura não avançou')
      ultimo = novo
    }
  }
}

/** Lê todas as tabelas. Se qualquer uma falhar, lança: cópia pela metade passaria a impressão de estar completa. */
export async function lerDados(cliente: Cliente, empresa: string, usuario: string, aviso: (texto: string) => void = () => {}): Promise<Dados> {
  const dados: Dados = {}
  const ler = async (tabela: string, ordem: string[], filtrar: (c: Consulta) => Consulta) => {
    try {
      dados[tabela] = await lerTabela(cliente, tabela, ordem, filtrar)
    } catch (causa) {
      throw new ErroDeLeitura(`Não consegui ler a tabela "${tabela}".`, { cause: causa })
    }
  }
  const nomes = Object.keys(TABELAS)
  for (const [i, tabela] of nomes.entries()) {
    aviso(`Lendo os dados (${i + 1} de ${nomes.length + 1})…`)
    await ler(tabela, TABELAS[tabela], (c) => c.eq(tabela === 'companies' ? 'id' : 'company_id', empresa))
  }
  // sem permissão o banco responde vazio, sem erro: confere antes de dizer que a cópia está completa
  if (dados.companies.length !== 1 || !dados.company_members.some((m) => m.user_id === usuario && m.role === 'dono')) {
    throw new SemPermissao('Esta conta não tem mais permissão de dono para fazer a cópia completa.')
  }
  aviso(`Lendo os dados (${nomes.length + 1} de ${nomes.length + 1})…`)
  const pessoas = dados.company_members.map((m) => m.user_id)
  await ler('profiles', ['id'], (c) => c.in('id', pessoas))
  return dados
}

// ---------- anexos ----------
/** O caminho gravado no banco precisa ser um arquivo da pasta da empresa, sem truques de endereço. */
export const caminhoSeguro = (caminho: string, empresa: string) =>
  caminho.startsWith(`${empresa}/`) && !/[?#%\\]/.test(caminho) && !caminho.split('/').some((p) => p === '' || p === '.' || p === '..')

const ESPERA_MAXIMA = 60_000
async function comPrazo<T>(promessa: Promise<T>, ms: number): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promessa, new Promise<never>((_, falhar) => { relogio = setTimeout(() => falhar(new Error('demorou demais')), ms) })])
  } finally { clearTimeout(relogio) }
}

/**
 * Baixa os arquivos das notas, um por vez, entregando cada um a `receber`. O que falhar (depois de uma segunda tentativa)
 * fica listado, sem parar a cópia. `conferir` lança se a cópia precisa ser cancelada (a pessoa saiu da conta).
 */
export async function baixarAnexos(cliente: Cliente, dados: Dados, empresa: string, receber: (caminho: string, bytes: Uint8Array) => void,
  aviso: (texto: string) => void = () => {}, conferir: () => Promise<void> = async () => {}) {
  const caminhos = [...new Set((dados.attachments ?? []).map((a) => String(a.path)))]
  const falhas: string[] = []
  let copiados = 0
  for (const [i, caminho] of caminhos.entries()) {
    await conferir()
    aviso(`Baixando anexos (${i + 1} de ${caminhos.length})…`)
    let bytes: Uint8Array | null = null
    for (let tentativa = 0; tentativa < 2 && !bytes && caminhoSeguro(caminho, empresa); tentativa++) {
      try {
        const { data, error } = await comPrazo(cliente.storage.from('attachments').download(caminho), ESPERA_MAXIMA)
        if (data && !error) bytes = new Uint8Array(await data.arrayBuffer())
      } catch { /* tenta de novo */ }
    }
    if (bytes) { receber(caminho, bytes); copiados++ } else falhas.push(caminho)
  }
  return { copiados, falhas }
}

const EXTENSOES = /\.(jpe?g|png|webp|heic|heif|pdf)$/i

/** Nome dentro do .zip: sem a pasta da empresa, sem nada que escape de "anexos" e só com extensão de foto ou PDF. */
export function nomeNoZip(caminho: string, empresa: string): string {
  const partes = caminho.split(/[\\/]+/).map((p) => p.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '')).filter(Boolean)
  if (partes[0] === empresa && partes.length > 1) partes.shift()
  const nome = partes.join('/') || 'sem-nome'
  return `anexos/${nome}${EXTENSOES.test(nome) ? '' : '.bin'}`
}

// ---------- planilhas ----------
const celula = (v: unknown): string => {
  if (v === null || v === undefined) return '""'
  let s = typeof v === 'number' ? String(v).replace('.', ',') : typeof v === 'boolean' ? (v ? 'sim' : 'não') : typeof v === 'object' ? JSON.stringify(v) : String(v)
  // texto vindo de cadastros não pode virar fórmula na planilha: prefixa com apóstrofo
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}
export const csv = (cabecalho: string[], linhas: unknown[][]) => '﻿' + [cabecalho, ...linhas].map((l) => l.map(celula).join(';')).join('\r\n')

const dinheiro = (c: unknown) => (typeof c === 'number' ? c / 100 : null)
// coluna só de data: "AAAA-MM-DD", sem fuso
const data = (iso: unknown) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : '')
// coluna com data e hora (vem em UTC): o dia é o do fuso deste aparelho
const dia = (instante: unknown) => (typeof instante === 'string' && instante ? new Date(instante).toLocaleDateString('pt-BR') : '')
const cnpj = (v: unknown) => (typeof v === 'string' && /^\d{14}$/.test(v) ? v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : v)
// número comprido ou com zero na frente: o apóstrofo impede o Excel de estragar
const numeroComoTexto = (v: unknown) => (typeof v === 'string' && /^(0\d+|\d{12,})$/.test(v) ? `'${v}` : v)
const FORMA: Record<string, string> = { Pix: 'Pix', Cash: 'Dinheiro', Card: 'Cartão', Debit: 'Débito', Credit: 'Crédito', BankSlip: 'Boleto', Transfer: 'Transferência' }
const SITUACAO: Record<string, string> = { Paid: 'Pago', Pending: 'A pagar', AwaitingConfirmation: 'Aguardando confirmação' }
const traduz = (mapa: Record<string, string>, v: unknown) => mapa[String(v)] ?? v

const indice = (dados: Dados, t: string) => new Map((dados[t] ?? []).map((l) => [l.id, l]))
const nomeFornecedor = (s: Linha | undefined) => (s ? s.nickname || s.trade_name || s.legal_name : '')

export function planilhas(dados: Dados): Record<string, string> {
  const cats = indice(dados, 'categories'), sups = indice(dados, 'suppliers'), ings = indice(dados, 'ingredients'), prods = indice(dados, 'products')
  const nomeSup = (id: unknown) => nomeFornecedor(sups.get(id))
  const nomeDe = (m: Map<unknown, Linha>, id: unknown) => m.get(id)?.name ?? ''
  const grupo = (id: unknown) => { const c = cats.get(id); return c ? (c.parent_id ? nomeDe(cats, c.parent_id) : c.name) : '' }
  const porData = (t: string, campo = 'date') => [...(dados[t] ?? [])].sort((a, b) => String(a[campo]).localeCompare(String(b[campo])))
  const tabela = (t: string) => dados[t] ?? []

  return {
    'lancamentos.csv': csv(['Data', 'Fornecedor', 'Grupo', 'Categoria', 'Valor (R$)', 'Entra no total', 'Forma', 'Situação', 'Vencimento', 'Nota', 'Observação', 'Excluído em'],
      porData('expenses').map((e) => [data(e.date), nomeSup(e.supplier_id), grupo(e.category_id), nomeDe(cats, e.category_id), dinheiro(e.amount_cents),
        !e.deleted_at && e.status !== 'AwaitingConfirmation', traduz(FORMA, e.payment_method ?? ''), traduz(SITUACAO, e.status), data(e.due_date),
        numeroComoTexto(e.invoice_number), e.notes, dia(e.deleted_at)])),
    'faturamento.csv': csv(['Data', 'Bruto (R$)', 'Descontos (R$)', 'Pedidos'],
      porData('revenues').map((r) => [data(r.date), dinheiro(r.gross_cents), dinheiro(r.discounts_cents), r.orders])),
    'fornecedores.csv': csv(['Apelido', 'Nome fantasia', 'Razão social', 'CNPJ', 'Cidade', 'Estado', 'Categoria usual'],
      tabela('suppliers').map((s) => [s.nickname, s.trade_name, s.legal_name, cnpj(s.cnpj), s.city, s.state, nomeDe(cats, s.default_category_id)])),
    'categorias.csv': csv(['Grupo', 'Categoria', 'Tipo de custo', 'Ativa'],
      tabela('categories').map((c) => [grupo(c.id), c.name, c.cost_group, c.active])),
    'estoque.csv': csv(['Data', 'Insumo', 'Unidade', 'Movimento', 'Quantidade', 'Observação'],
      porData('stock_movements', 'occurred_on').map((m) => [data(m.occurred_on), nomeDe(ings, m.ingredient_id), ings.get(m.ingredient_id)?.unit, m.kind, m.delta, m.notes])),
    'precos-dos-insumos.csv': csv(['Data', 'Insumo', 'Quantidade', 'Pago (R$)', 'Custo por unidade (R$)', 'Fornecedor'],
      porData('ingredient_prices').map((p) => [data(p.date), nomeDe(ings, p.ingredient_id), p.quantity, dinheiro(p.paid_cents), dinheiro(p.unit_cost_cents), nomeSup(p.supplier_id)])),
    'fichas-tecnicas.csv': csv(['Produto', 'Preço de venda (R$)', 'Insumo', 'Quantidade', 'Unidade'],
      tabela('recipe_items').map((i) => [nomeDe(prods, i.product_id), dinheiro(prods.get(i.product_id)?.sale_price_cents), nomeDe(ings, i.ingredient_id), i.quantity, i.unit])),
  }
}

/** De qual lançamento é o anexo, em palavras (o caminho do arquivo sozinho não diz nada). */
function descreverAnexo(dados: Dados, caminho: string): string {
  const anexo = (dados.attachments ?? []).find((a) => a.path === caminho)
  const gasto = anexo && indice(dados, 'expenses').get(anexo.expense_id)
  if (!gasto) return caminho
  const valor = typeof gasto.amount_cents === 'number' ? ` R$ ${(gasto.amount_cents / 100).toFixed(2).replace('.', ',')}` : ''
  return `${data(gasto.date)} ${nomeFornecedor(indice(dados, 'suppliers').get(gasto.supplier_id)) ?? ''}${valor} - ${caminho}`
}

// ---------- arquivo final ----------
const doisDigitos = (n: number) => String(n).padStart(2, '0')
export const nomeDaCopia = (d: Date) => `copia-cantinho-${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}.zip`

/**
 * Monta o .zip aos pedaços: cada anexo entra assim que chega e vira um Blob, sem juntar tudo na memória.
 * Usa só as versões sem Worker (a política de segurança do site não permite Worker).
 * O formato .zip comum para em 4 GB e 65.535 arquivos: antes disso a cópia para com aviso, em vez de sair corrompida.
 */
export function criarZip(empresa: string, quando: Date, limite = { bytes: 3.5 * 1024 ** 3, arquivos: 60_000 }) {
  let total = 0
  const partes: Blob[] = []
  const nomes = new Set<string>()
  let falha: Error | null = null
  const zip = new Zip((erro, pedaco) => { if (erro) falha = erro; else partes.push(new Blob([pedaco as BlobPart])) })

  function por(nome: string, bytes: Uint8Array, comprimir: boolean) {
    const arquivo = comprimir ? new ZipDeflate(nome) : new ZipPassThrough(nome)
    arquivo.mtime = quando
    zip.add(arquivo)
    arquivo.push(bytes, true)
    if (falha) throw falha
  }

  return {
    anexo(caminho: string, bytes: Uint8Array) {
      total += bytes.length
      if (total > limite.bytes || nomes.size >= limite.arquivos) throw new CopiaGrandeDemais('Os anexos passaram do tamanho que cabe num único arquivo. Peça ajuda para dividir a cópia.')
      const base = nomeNoZip(caminho, empresa)
      let nome = base
      for (let n = 2; nomes.has(nome.toLowerCase()); n++) nome = base.replace(/(\.[^./]*)$/, `-${n}$1`)
      nomes.add(nome.toLowerCase())
      por(nome, bytes, false) // foto e PDF já são comprimidos
    },
    fechar(dados: Dados, anexos: { copiados: number; falhas: string[] }): Blob {
      const leia = [
        'Cópia de segurança - Cantinho do Acarajé',
        `Feita em: ${quando.toLocaleString('pt-BR')}`,
        '',
        'planilhas/             tabelas para abrir no Excel',
        'dados-completos.json   todos os registros, inclusive os da lixeira',
        'anexos/                fotos e PDFs das notas',
        '',
        'Em lancamentos.csv, some só as linhas com "Entra no total" = sim',
        '(as outras estão na lixeira ou aguardando confirmação).',
        'Lançamentos feitos enquanto a cópia rodava podem não estar nela.',
        '',
        'Este arquivo tem dados financeiros e não tem senha: guarde em lugar protegido.',
        'Ele não restaura o sistema sozinho.',
        '',
        'Registros por tabela:',
        ...Object.entries(dados).map(([t, l]) => `  ${t}: ${l.length}`),
        '',
        `Anexos copiados: ${anexos.copiados}`,
        anexos.falhas.length ? `ATENÇÃO - anexos que NÃO foram copiados: ${anexos.falhas.length}` : 'Nenhum anexo ficou de fora.',
        ...anexos.falhas.map((f) => `  ${descreverAnexo(dados, f)}`),
      ].join('\r\n')
      por('LEIA-ME.txt', strToU8('﻿' + leia), true)
      por('dados-completos.json', strToU8(JSON.stringify({ formato: 1, feita_em: quando.toISOString(), empresa, tabelas: dados }, null, 1)), true)
      for (const [nome, texto] of Object.entries(planilhas(dados))) por(`planilhas/${nome}`, strToU8(texto), true)
      zip.end()
      if (falha) throw falha
      return new Blob(partes, { type: 'application/zip' })
    },
  }
}
