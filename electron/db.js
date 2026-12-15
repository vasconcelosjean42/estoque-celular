const Database = require("better-sqlite3");
const path = require("path");
const { app } = require("electron");

const db = new Database(path.join(app.getPath("userData"), "estoque.db"));
db.pragma("journal_mode = WAL");

// Preços sempre em CENTAVOS (INTEGER). Margem e totais são derivados por query.
db.exec(`
CREATE TABLE IF NOT EXISTS pecas (
  id             INTEGER PRIMARY KEY,
  nome           TEXT NOT NULL,
  modelo         TEXT NOT NULL DEFAULT '',
  quantidade     INTEGER NOT NULL DEFAULT 0,
  preco_compra   INTEGER NOT NULL,
  preco_venda    INTEGER NOT NULL,
  estoque_minimo INTEGER NOT NULL DEFAULT 1,
  criado_em      TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS vendas (
  id           INTEGER PRIMARY KEY,
  peca_id      INTEGER NOT NULL REFERENCES pecas(id),
  quantidade   INTEGER NOT NULL DEFAULT 1,
  preco_venda  INTEGER NOT NULL,
  preco_compra INTEGER NOT NULL, -- custo congelado na hora da venda
  mao_de_obra  INTEGER NOT NULL DEFAULT 0,
  criado_em    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS lotes (
  id         INTEGER PRIMARY KEY,
  status     TEXT NOT NULL DEFAULT 'aberto', -- aberto | enviado | resolvido
  enviado_em TEXT
);

CREATE TABLE IF NOT EXISTS trocas (
  id          INTEGER PRIMARY KEY,
  modelo      TEXT NOT NULL,
  defeito     TEXT NOT NULL,
  observacao  TEXT NOT NULL DEFAULT '',
  recebido_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  lote_id     INTEGER REFERENCES lotes(id) -- NULL = ainda na prateleira
);

CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS entradas (
  id           INTEGER PRIMARY KEY,
  peca_id      INTEGER NOT NULL REFERENCES pecas(id),
  quantidade   INTEGER NOT NULL,
  preco_compra INTEGER NOT NULL,
  observacao   TEXT NOT NULL DEFAULT '',
  criado_em    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS creditos (
  id        INTEGER PRIMARY KEY,
  valor     INTEGER NOT NULL, -- centavos; + entrada (lote retornou), - abate
  descricao TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS usuarios (
  id    INTEGER PRIMARY KEY,
  nome  TEXT NOT NULL,
  pin   TEXT NOT NULL, -- texto puro de propósito: controle operacional, não segurança
  papel TEXT NOT NULL DEFAULT 'funcionario' -- dono | funcionario
);

-- Livro único de perdas: sempre a preço de CUSTO, nunca de venda. Perder um cabo
-- custa o que foi pago nele. Os passos 19 e 20 gravam aqui também.
CREATE TABLE IF NOT EXISTS perdas (
  id        INTEGER PRIMARY KEY,
  troca_id  INTEGER REFERENCES trocas(id),
  peca_id   INTEGER REFERENCES pecas(id),
  valor     INTEGER NOT NULL, -- centavos, preço de compra
  motivo    TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS clientes (
  id        INTEGER PRIMARY KEY,
  codigo    TEXT NOT NULL DEFAULT '', -- C001, C002… sequencial e editável
  nome      TEXT NOT NULL,
  contato   TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- Pedido pago em mais de uma forma (entrada em dinheiro + resto no cartão).
-- Só existe linha aqui quando o pagamento foi DIVIDIDO: pagamento único continua
-- em vendas.forma_pagamento, e o histórico antigo não precisa de migração.
CREATE TABLE IF NOT EXISTS pagamentos (
  id        INTEGER PRIMARY KEY,
  pedido_id INTEGER NOT NULL,
  forma     TEXT NOT NULL,
  valor     INTEGER NOT NULL, -- centavos; a soma do pedido bate com o total
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pagamentos_pedido ON pagamentos(pedido_id);

-- Passo 29: item desfeito de um pedido (ou parte da quantidade dele). A linha de
-- vendas diminui (ou some) e o item volta ao estoque; esta tabela guarda o que
-- saiu, pra view movimentos devolver ao dia da venda exatamente o que a linha
-- perdeu e tirar o dinheiro no Pix do dia em que desfez (decisão do cliente).
CREATE TABLE IF NOT EXISTS desfeitos (
  id          INTEGER PRIMARY KEY,
  pedido_id   INTEGER NOT NULL,
  venda_id    INTEGER,              -- sem FK: a linha de vendas some quando zera
  peca_id     INTEGER NOT NULL REFERENCES pecas(id),
  quantidade  INTEGER NOT NULL,
  valor       INTEGER NOT NULL,     -- centavos devolvidos = preço × qtd − desconto que saiu
  lucro       INTEGER NOT NULL,     -- lucro que saiu = (preço − custo) × qtd − desconto que saiu
  forma_venda TEXT,                 -- forma do pedido na venda; NULL se foi dividido
  vendido_em  TEXT NOT NULL,        -- criado_em da venda original
  usuario_id  INTEGER REFERENCES usuarios(id),
  criado_em   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_desfeitos_pedido ON desfeitos(pedido_id);

CREATE TABLE IF NOT EXISTS notas (
  id              INTEGER PRIMARY KEY,
  venda_id        INTEGER REFERENCES vendas(id),
  numero          INTEGER NOT NULL,        -- sequencial legível (0001, 0002…)
  cliente_nome    TEXT NOT NULL DEFAULT '',
  cliente_contato TEXT NOT NULL DEFAULT '', -- email ou telefone
  descricao       TEXT NOT NULL,           -- "1x Tela iPhone 13"
  valor_total     INTEGER NOT NULL,        -- centavos
  criado_em       TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`);

// Primeiro uso: garante um administrador pra conseguir logar (trocar PIN na Config).
db.exec("INSERT INTO usuarios (nome, pin, papel) SELECT 'Administrador', '1234', 'dono' WHERE NOT EXISTS (SELECT 1 FROM usuarios)");
db.exec("UPDATE usuarios SET nome = 'Administrador' WHERE nome = 'Dono' AND papel = 'dono'"); // renomeia o seed antigo

// Migrações idempotentes: ALTER falha se a coluna já existe — ignorar.
for (const sql of [
  "ALTER TABLE vendas ADD COLUMN forma_pagamento TEXT NOT NULL DEFAULT 'especie'",
  "ALTER TABLE trocas ADD COLUMN valor_compra INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE trocas ADD COLUMN peca_id INTEGER REFERENCES pecas(id)",
  "ALTER TABLE lotes ADD COLUMN resolvido_em TEXT",
  "ALTER TABLE vendas ADD COLUMN cliente TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE trocas ADD COLUMN venda_id INTEGER REFERENCES vendas(id)",
  "ALTER TABLE trocas ADD COLUMN nova_peca_id INTEGER REFERENCES pecas(id)",
  "ALTER TABLE entradas ADD COLUMN custo_anterior INTEGER", // p/ desfazer entrada revertendo o custo médio
  "ALTER TABLE trocas ADD COLUMN fornecedor TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE pecas ADD COLUMN codigo TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE vendas ADD COLUMN usuario_id INTEGER REFERENCES usuarios(id)", // NULL = venda anterior ao passo 11
  // Passo 12: vendas continua uma linha por item; pedido_id agrupa o carrinho.
  // Venda antiga vira um pedido de 1 item, então as telas podem agrupar sempre.
  "ALTER TABLE vendas ADD COLUMN pedido_id INTEGER",
  "UPDATE vendas SET pedido_id = id WHERE pedido_id IS NULL",
  "ALTER TABLE notas ADD COLUMN pedido_id INTEGER",
  "UPDATE notas SET pedido_id = venda_id WHERE pedido_id IS NULL",
  // Parcial: os produtos ainda sem código ('') não colidem entre si.
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_pecas_codigo ON pecas(codigo) WHERE codigo != ''",
  // Passo 13: desconto do pedido, gravado em uma linha só (igual mão de obra).
  "ALTER TABLE vendas ADD COLUMN desconto INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE vendas ADD COLUMN desconto_por INTEGER REFERENCES usuarios(id)", // quem autorizou
  // PIN de permissão: diferente do PIN de login, e é ele que identifica quem
  // liberou o desconto — parcial, porque quem não tem fica com '' e não colide.
  "ALTER TABLE usuarios ADD COLUMN pin_permissao TEXT NOT NULL DEFAULT ''",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_pin_permissao ON usuarios(pin_permissao) WHERE pin_permissao != ''",
  // Passo 14: vendas.cliente (texto) fica pro histórico antigo; cliente_id é o vínculo.
  "ALTER TABLE vendas ADD COLUMN cliente_id INTEGER REFERENCES clientes(id)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_clientes_codigo ON clientes(codigo) WHERE codigo != ''",
  // Passo 15: peça devolvida funcionando volta ao estoque e não vai pra prateleira.
  // Default 1 porque toda troca até aqui era defeito.
  "ALTER TABLE trocas ADD COLUMN defeituosa INTEGER NOT NULL DEFAULT 1",
  // Passo 17: dinheiro da troca bate no caixa. Positivo = a loja recebeu,
  // negativo = a loja devolveu. Troca antiga fica em 0 e não mexe em total nenhum.
  "ALTER TABLE trocas ADD COLUMN diferenca INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE trocas ADD COLUMN forma_pagamento TEXT",
  // Custo da peça de REPOSIÇÃO, congelado na hora da troca (valor_compra é o da
  // peça que voltou). Sem os dois lados não dá pra saber quanto da diferença é
  // margem e quanto é só o custo a mais. NULL = troca anterior a esta coluna.
  "ALTER TABLE trocas ADD COLUMN nova_preco_compra INTEGER",
  // Passo 18: estorno — devolveu o dinheiro em vez de repor a peça. Usa o
  // forma_pagamento do passo 17 (por onde o dinheiro saiu).
  "ALTER TABLE trocas ADD COLUMN estorno INTEGER NOT NULL DEFAULT 0",
  // Passo 19: o fornecedor não aceita o lote inteiro. creditada = 1 quando ele
  // aceitou aquela peça; o resto vira perda. modo/credito/perda guardam como o
  // lote foi fechado, pro histórico não depender de recalcular depois.
  "ALTER TABLE trocas ADD COLUMN creditada INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE lotes ADD COLUMN modo TEXT",
  "ALTER TABLE lotes ADD COLUMN credito INTEGER",
  "ALTER TABLE lotes ADD COLUMN perda INTEGER",
  // Passo 21: produto com venda não pode ser excluído (o histórico iria junto),
  // então arquivar é o jeito de tirar da frente. Só esconde da lista — nenhum
  // efeito em estoque, faturamento, lucro ou perda.
  "ALTER TABLE pecas ADD COLUMN arquivado INTEGER NOT NULL DEFAULT 0",
  // Passo 25: código do FABRICANTE, lido pela pistola. Separado do codigo
  // (TE001), que a loja gera e a importação usa pra casar produto. Parcial:
  // os muitos produtos sem código de barras ('') não colidem entre si.
  "ALTER TABLE pecas ADD COLUMN codigo_barras TEXT NOT NULL DEFAULT ''",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_pecas_codigo_barras ON pecas(codigo_barras) WHERE codigo_barras != ''",
  // Passo 26: uma importação inteira é desfeita de uma vez. O id marca a leva nas
  // entradas que ela criou, e nos produtos que nasceram nela (esses somem no
  // desfazer). NULL = entrada/produto que não veio de planilha.
  "ALTER TABLE entradas ADD COLUMN importacao_id INTEGER",
  "ALTER TABLE pecas ADD COLUMN importacao_id INTEGER",
  // Pedido vendido e ainda não cobrado (o cliente paga no fim do dia). É do
  // pedido, gravado em todas as linhas dele, igual forma_pagamento. Default 1:
  // todo o histórico e toda venda nova nascem pagos.
  "ALTER TABLE vendas ADD COLUMN pago INTEGER NOT NULL DEFAULT 1",
]) {
  try {
    db.exec(sql);
  } catch {}
}

// Faturamento e lucro num lugar só. Três telas liam isso — Fechamento, cards e
// gráfico do Dashboard — e cada uma somando por conta própria uma hora divergia.
// valor = dinheiro que passou pela gaveta. lucro = o que sobrou depois do custo.
// DROP + CREATE porque o IF NOT EXISTS guardaria a definição velha.
// Raciocínio completo dos números da troca: specs/passo-17b-lucro-exato-da-troca.md
db.exec(`
DROP VIEW IF EXISTS movimentos_caixa;
DROP VIEW IF EXISTS movimentos;
CREATE VIEW movimentos AS
  -- Pago numa forma só: a própria venda diz por onde o dinheiro entrou.
  SELECT 'venda' AS tipo, criado_em, forma_pagamento,
         preco_venda * quantidade + mao_de_obra - desconto AS valor,
         (preco_venda - preco_compra) * quantidade + mao_de_obra - desconto AS lucro
    FROM vendas v
   WHERE NOT EXISTS (SELECT 1 FROM pagamentos g WHERE g.pedido_id = v.pedido_id)
  UNION ALL
  -- Pedido dividido: quem diz por onde o dinheiro entrou é a tabela pagamentos,
  -- então a venda entra só com o lucro (valor 0) — senão o mesmo dinheiro seria
  -- contado duas vezes na gaveta. O tipo continua 'venda' porque é ele que o
  -- fechamento usa pra contar quantas vendas o dia teve.
  SELECT 'venda', criado_em, NULL, 0,
         (preco_venda - preco_compra) * quantidade + mao_de_obra - desconto
    FROM vendas v
   WHERE EXISTS (SELECT 1 FROM pagamentos g WHERE g.pedido_id = v.pedido_id)
  UNION ALL
  SELECT 'pagamento', criado_em, forma, valor, 0 FROM pagamentos
  UNION ALL
  -- A diferença cobrada não é margem inteira: parte dela só cobre a peça de
  -- reposição ser mais cara. Margem = diferença − (custo que saiu − custo que voltou).
  -- Vale mesmo com diferença 0: trocar por peça de custo maior de graça é prejuízo.
  -- Troca antiga (sem o custo da reposição congelado) continua valendo 0 de lucro.
  -- Estorno sai da gaveta (valor negativo). No lucro ele devolve o dinheiro mas
  -- recupera a peça: -estorno + valor_compra. Com a peça voltando inteira a
  -- venda se anula; se ela virar perda, a linha de perda tira o resto.
  SELECT 'troca', recebido_em, forma_pagamento, diferenca - estorno,
         CASE WHEN estorno > 0 THEN valor_compra - estorno
              WHEN nova_preco_compra IS NULL THEN 0
              ELSE diferenca - (nova_preco_compra - valor_compra) END
    FROM trocas WHERE diferenca != 0 OR estorno != 0 OR nova_preco_compra IS NOT NULL
  UNION ALL
  -- Perda não passa pela gaveta (valor 0), mas come lucro: é peça comprada que
  -- virou lixo. Sem isto o Dashboard erra PRA CIMA, que é o lado perigoso.
  SELECT 'perda', criado_em, NULL, 0, -valor
    FROM perdas
  UNION ALL
  -- Item desfeito (passo 29). A linha de vendas perdeu o item; este ramo devolve
  -- ao DIA DA VENDA exatamente o que ela perdeu, então aquele dia não muda nem
  -- no caixa nem no lucro. Pedido dividido tem o dinheiro em pagamentos, que
  -- ficou intocado: aqui volta só o lucro. Tipo 'ajuste' e não 'venda', senão o
  -- "N vendas hoje" do fechamento contaria o item duas vezes.
  SELECT 'ajuste', vendido_em, forma_venda,
         CASE WHEN forma_venda IS NULL THEN 0 ELSE valor END, lucro
    FROM desfeitos
  UNION ALL
  -- E a saída de verdade: no dia em que desfez, sempre no Pix (quem devolve é o
  -- administrador, e ele controla pelo Pix).
  SELECT 'desfeito', criado_em, 'pix', -valor, -lucro
    FROM desfeitos;
`);

// Passo 14: os nomes soltos em vendas.cliente viram cadastro. Roda uma vez só —
// repetindo a cada boot, um cliente excluído voltaria do histórico de venda.
if (!db.prepare("SELECT 1 FROM config WHERE chave = 'migrou_clientes'").get()) {
  db.transaction(() => {
    db.prepare(`INSERT INTO clientes (nome) SELECT DISTINCT TRIM(cliente) FROM vendas
                WHERE TRIM(cliente) != ''
                  AND TRIM(cliente) NOT IN (SELECT nome FROM clientes)`).run();
    db.prepare(`UPDATE vendas SET cliente_id = (SELECT id FROM clientes WHERE nome = TRIM(vendas.cliente))
                WHERE cliente_id IS NULL AND TRIM(cliente) != ''`).run();
    db.prepare("INSERT INTO config (chave, valor) VALUES ('migrou_clientes','1')").run();
  })();
}

// Código sequencial C001 pros clientes que ainda não têm (migrados ou importados).
for (const { id } of db.prepare("SELECT id FROM clientes WHERE codigo = '' ORDER BY id").all()) {
  db.prepare(`UPDATE clientes SET codigo = 'C' || printf('%03d',
                (SELECT COALESCE(MAX(CAST(substr(codigo,2) AS INTEGER)),0)+1 FROM clientes WHERE codigo GLOB 'C[0-9]*'))
              WHERE id = ?`).run(id);
}

// Passo 27 — trava de estoque. Com dois PCs, a tela do balcão pode estar mostrando
// estoque de três minutos atrás: o UPDATE cru baixava pra -1 e a mesma peça saía
// vendida duas vezes. Trava no banco e não na tela porque são seis lugares que
// baixam estoque (venda, troca, desfazer entrada) e dois PCs mandando os dois.
db.exec(`
CREATE TRIGGER IF NOT EXISTS pecas_estoque_nao_negativo
BEFORE UPDATE OF quantidade ON pecas
WHEN NEW.quantidade < 0
BEGIN
  SELECT RAISE(ABORT, 'O estoque desta peça acabou (pode ter sido vendida no outro PC). Atualize a tela e refaça.');
END;

-- Passo 29: o mesmo item desfeito nos dois PCs (ou duas vezes numa tela velha)
-- devolveria o estoque e o Pix em dobro. O INSERT em desfeitos vem primeiro na
-- transação, então é ele que confere se a linha ainda tem essa quantidade.
CREATE TRIGGER IF NOT EXISTS desfeitos_confere_venda
BEFORE INSERT ON desfeitos
WHEN NOT EXISTS (SELECT 1 FROM vendas WHERE id = NEW.venda_id AND quantidade >= NEW.quantidade)
BEGIN
  SELECT RAISE(ABORT, 'Este item já foi desfeito (pode ter sido no outro PC). Atualize a tela e refaça.');
END;
`);

module.exports = db;
