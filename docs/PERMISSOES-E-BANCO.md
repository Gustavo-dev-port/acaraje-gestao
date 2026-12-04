# Permissões e banco de dados

Projeto Supabase: **acaraje-gestao** (ref `sirhttnpwcoptezpxneb`). É separado do Booking Chef e do Cardápio Digital. Não misture os três.

## Cargos

| Cargo | Valor no banco | O que pode |
|---|---|---|
| Dono | `dono` | Tudo. É o único que gerencia a equipe e convites e altera os dados da empresa. |
| Sócio | `socio` | Ver tudo, lançar, editar e apagar. Não gerencia equipe. |
| Cargo de confiança | `confianca` | Ver tudo e **lançar** gastos, faturamento e anexos. Não apaga nem edita cadastros. |

Quem não é membro da empresa não vê nada. Os cargos são verificados **no banco** (regras RLS), não só na tela.

As regras usam quatro funções no schema `private`, todas `SECURITY DEFINER` com `search_path` vazio:

- `is_member`: tem qualquer cargo.
- `can_log`: dono, sócio ou confiança.
- `can_write`: dono ou sócio.
- `is_owner`: só dono.

## Matriz por tabela

Leitura: qualquer membro. Escrita:

| Tabela | Inserir | Editar | Apagar |
|---|---|---|---|
| expenses (gastos) | dono, sócio, confiança | dono, sócio, confiança (ver observações) | dono, sócio |
| revenues (faturamento) | dono, sócio, confiança | dono, sócio, confiança | dono, sócio |
| attachments e arquivos do bucket `attachments` | dono, sócio, confiança | dono, sócio, confiança | dono, sócio |
| import_batches | dono, sócio, confiança | dono, sócio, confiança | dono, sócio |
| suppliers (fornecedores) | dono, sócio, confiança | dono, sócio | dono, sócio |
| categories, category_goals, categorization_rules, csv_mappings | dono, sócio | dono, sócio | dono, sócio |
| ingredients, ingredient_prices, products, recipe_items (ficha técnica) | dono, sócio | dono, sócio | dono, sócio |
| recurrences (contas fixas), settings | dono, sócio | dono, sócio | dono, sócio |
| companies | — | só dono | — |
| company_members, member_invites | só dono | só dono | só dono |
| profiles | — | — | — |

`profiles`: cada pessoa lê o próprio perfil e o de quem divide a mesma empresa.

## Observações de segurança

- **Apagar é lógico** (`deleted_at`). O gatilho `guard_soft_delete` controla quem pode marcar como apagado. Cargo de confiança só desfaz um gasto **seu** nos primeiros 10 minutos.
- **Campos imutáveis**: `created_by` e `created_at` são carimbados pelo banco (`stamp_insert`) e não podem ser alterados (`guard_immutable`). Ninguém forja autoria.
- **Cadastro só por convite**: o gatilho `block_uninvited_signup` impede criar conta sem convite do dono. O convite só é aceito depois da confirmação do e-mail (`accept_invites`).
- **Valores em centavos** (`bigint`). Nunca use decimal para dinheiro.
- **Anexos**: bucket privado `attachments`, até 10 MB; aceita jpeg, png, webp, heic, heif e pdf. A pasta do arquivo começa pelo id da empresa, e as regras do Storage conferem isso.
- O papel `anon` não tem acesso às tabelas.
- A chave `sb_publishable_...` é pública por desenho (vai dentro do site). **Nunca** coloque a chave `service_role` no site ou no repositório.

## Funções (RPC) usadas pelo app

| Função | Para quê |
|---|---|
| `generate_recurrences` / `generate_recurrences_range` | Cria as contas fixas do mês (ou de um período) sem duplicar (índice único `ux_expenses_recurrence_month`). |
| `save_recipe` | Salva uma ficha técnica inteira de uma vez (tudo ou nada). |
| `accept_invites` | Vincula quem entrou à empresa conforme o convite. |
| `set_expenses_status` | Confirma (ou desfaz a confirmação de) várias contas de uma vez, com status e valor de cada uma, numa só transação: todas mudam ou nenhuma. Usada pela tela Contas. |
| `import_statement` | Grava um extrato importado de uma vez (tudo ou nada). Usada pela tela Importar extrato. |
| `record_stock_counts` | Grava a contagem de estoque. Usada pela tela Estoque. |

Outros gatilhos de integridade: `guard_ingredient_unit` (impede trocar a unidade de um insumo já usado) e `guard_category_depth` (categoria só tem 2 níveis).

## Migrações aplicadas

São 24, todas aplicadas no banco. Os arquivos `.sql` ficam em `supabase/migrations/` do repositório principal (privado), e não neste. Em 04/12/2026 eles foram comparados com o texto guardado no banco e conferiam (sem contar comentários, espaços e pontos e vírgulas).

1. `20261118011945_gestao_core`
2. `20261118012718_guard_soft_delete`
3. `20261118164858_convites_e_perfis`
4. `20261118165143_gerar_contas_fixas`
5. `20261118170709_guard_soft_delete_desfazer`
6. `20261118172500_auditoria_seguranca_banco`
7. `20261118173331_auditoria_integridade_dados`
8. `20261119181742_set_expenses_status_atomic`
9. `20261119181753_integridade_empresa_fks`
10. `20261119181807_autoria_set_null`
11. `20261119181810_indices_fks`
12. `20261119181825_convites_expiracao`
13. `20261119181827_proteger_ultimo_dono`
14. `20261119181843_trilha_auditoria`
15. `20261119181845_restricoes_dominio`
16. `20261119181847_bootstrap_primeiro_dono`
17. `20261119181903_rls_politicas_separadas`
18. `20261119181905_nomes_unicos`
19. `20261119181908_storage_politicas_seguras`
20. `20261119181921_gerar_contas_agendado`
21. `20261119181924_guard_edicao_valores`
22. `20261119182023_validar_constraints`
23. `20261119182834_estoque`
24. `20261120023927_rpc_import_statement`

A fonte de verdade continua sendo o banco: Supabase → *Database → Migrations*, ou `select * from supabase_migrations.schema_migrations;`.

O rascunho antigo `20261112000000_gestao_core.sql` foi removido em 19/11/2026, porque repetia a migração `20261118011945_gestao_core.sql` e quebraria um `supabase db push` ou uma recriação do banco a partir dos arquivos.

## Como mudar o banco com segurança

1. Mude por migração (nunca editando tabela solta), com o nome no formato `assunto_curto`.
2. Teste a regra com os três cargos antes de publicar.
3. Rode *Advisors* (Supabase → Advisors) e corrija avisos de segurança.
4. Guarde uma cópia do SQL novo em `supabase/migrations/`, no repositório principal.

## Pendências conhecidas (opcionais)

- Tela para consultar o histórico de alterações: o banco já grava em `audit_log` as mudanças e exclusões de gastos e faturamento (leitura só por dono e sócio).
- Testes automáticos das regras por cargo.
- A tela "Estoque" usa `stock_movements`, `stock_balance` e `record_stock_counts` (migration `estoque`, aplicada no banco): todos veem o saldo e lançam entrada, saída e perda; só dono e sócio fazem contagem (ajuste) e definem o mínimo.
