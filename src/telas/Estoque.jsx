import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import FiltroData, { sufixoTitulo } from "./FiltroData.jsx";

export const fmtReais = (centavos) =>
  (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Aceita "1.500,00", "1500,00", "10,5" e "10.50" (ponto decimal do teclado numérico).
// Com vírgula: ela é o decimal e os pontos são milhar. Sem vírgula: ponto seguido de
// 3 dígitos é milhar ("1.500" = mil e quinhentos), senão é decimal ("10.50" = dez e cinquenta).
export const parseReais = (texto) => {
  const s = String(texto).trim();
  const limpo = s.includes(",")
    ? s.replace(/\./g, "").replace(",", ".")
    : s.replace(/\.(\d{3})(?=\D|$)/g, "$1");
  return Math.round(parseFloat(limpo) * 100);
};

// Código = 2 letras do tipo (nome) + 3 dígitos sequenciais daquele tipo: TE001.
// Prefixo já usado por outro tipo estende uma letra ("Capinha" pega CA, "Câmera"
// vira CAM). Se mesmo assim empatar, os dois tipos dividem a numeração — feio,
// mas o código continua único, que é o que importa.
const soLetras = (s) => s.normalize("NFD").replace(/[^a-z]/gi, "").toUpperCase();
const prefixoDe = (codigo) => codigo.replace(/\d+$/, "");

export const gerarCodigo = (nome, pecas) => {
  const comCodigo = pecas.filter((p) => p.codigo);
  const irmao = comCodigo.find((p) => p.nome === nome);
  let prefixo = irmao ? prefixoDe(irmao.codigo) : null;
  if (!prefixo) {
    const base = (soLetras(nome) || "XX").padEnd(2, "X");
    const tomado = () => comCodigo.some((p) => p.nome !== nome && prefixoDe(p.codigo) === prefixo);
    prefixo = base.slice(0, 2);
    for (let n = 3; n <= base.length && tomado(); n++) prefixo = base.slice(0, n);
  }
  const usados = comCodigo
    .filter((p) => prefixoDe(p.codigo) === prefixo)
    .map((p) => Number(p.codigo.slice(prefixo.length)) || 0);
  return `${prefixo}${String(Math.max(0, ...usados) + 1).padStart(3, "0")}`;
};

// Roda uma vez ao abrir: dá código aos produtos cadastrados antes do passo 10.
export const gerarCodigosFaltantes = async () => {
  const pecas = await window.api.query("SELECT id, nome, codigo FROM pecas ORDER BY id");
  const semCodigo = pecas.filter((p) => !p.codigo);
  if (!semCodigo.length) return;
  const comandos = [];
  for (const p of semCodigo) {
    const codigo = gerarCodigo(p.nome, pecas);
    p.codigo = codigo; // entra na lista para o próximo não repetir
    comandos.push(["UPDATE pecas SET codigo = ? WHERE id = ?", [codigo, p.id]]);
  }
  await window.api.tx(comandos);
};

const VAZIA = { nome: "", modelo: "", codigo: "", codigo_barras: "", quantidade: 0, preco_compra: "", preco_venda: "", estoque_minimo: 1 };
const FIXAVEIS = ["quantidade", "preco_compra", "preco_venda", "estoque_minimo"]; // campos com 📌 no cadastro em série

const inp = { padding: 10, fontSize: 16, borderRadius: 6, border: "1px solid #cbd5e1", width: "100%", boxSizing: "border-box" };
const btn = { padding: "12px 20px", fontSize: 16, fontWeight: "bold", border: "none", borderRadius: 8, cursor: "pointer" };

export default function Estoque({ dono = true }) {
  const [pecas, setPecas] = useState([]);
  const [busca, setBusca] = useState("");
  const [form, setForm] = useState(null); // null = lista; objeto = formulário
  const [entrada, setEntrada] = useState(null); // { peca, quantidade, preco, observacao }
  const [entradas, setEntradas] = useState([]);
  const [importacoes, setImportacoes] = useState([]); // levas de planilha, agrupadas p/ desfazer inteiras
  const [aberta, setAberta] = useState(null); // { id, itens } da importação expandida
  const [ordem, setOrdem] = useState(null); // { col, dir: 1 asc | -1 desc } | null = padrão
  const [adicionados, setAdicionados] = useState([]); // nomes salvos nesta sessão do formulário
  const [fixos, setFixos] = useState({}); // { chave: true } = valor continua após salvar
  const [flashId, setFlashId] = useState(null); // peça destacada após receber entrada
  const [[fSel, fDe, fAte], setFiltroData] = useState(["tudo", "", ""]);
  const [mostrarArquivados, setMostrarArquivados] = useState(false);
  const [tiposSel, setTiposSel] = useState([]); // tipos marcados; vazio = todos

  // O formulário ocupa o lugar da lista, que some e perderia a rolagem: guarda a
  // posição enquanto rola e devolve ao voltar, salvando ou cancelando.
  const caixaLista = useRef(null);
  const rolagem = useRef(0);
  const naLista = !form && !entrada;
  useLayoutEffect(() => {
    if (naLista) caixaLista.current.scrollTop = rolagem.current;
  }, [naLista]);

  const destacar = (id, block, behavior) => {
    setFlashId(id);
    setTimeout(() => document.getElementById(`peca-${id}`)?.scrollIntoView({ block, behavior }), 50);
    setTimeout(() => setFlashId((f) => (f === id ? null : f)), 700); // + 0,5s apagando = 1,2s
  };

  const carregar = () => {
    const pronto = window.api.query("SELECT * FROM pecas ORDER BY nome, modelo").then(setPecas);
    const conds = [];
    const params = [];
    if (fDe) { conds.push("date(e.criado_em) >= ?"); params.push(fDe); }
    if (fAte) { conds.push("date(e.criado_em) <= ?"); params.push(fAte); }
    const mais = conds.length ? `AND ${conds.join(" AND ")}` : "";
    window.api
      .query(
        // As de importação ficam de fora: uma planilha de 300 linhas afogaria a
        // lista. Elas aparecem agrupadas numa linha só, logo abaixo.
        `SELECT e.*, p.nome, p.modelo FROM entradas e JOIN pecas p ON p.id = e.peca_id
         WHERE e.importacao_id IS NULL ${mais} ORDER BY e.id DESC
         ${conds.length ? "" : "LIMIT 20"}`,
        params
      )
      .then(setEntradas);
    window.api
      .query(
        `SELECT e.importacao_id AS id, MIN(e.observacao) AS arquivo, MAX(e.criado_em) AS criado_em,
                COUNT(*) AS produtos, SUM(e.quantidade) AS unidades
           FROM entradas e WHERE e.importacao_id IS NOT NULL ${mais}
          GROUP BY e.importacao_id ORDER BY e.importacao_id DESC LIMIT 10`,
        params
      )
      .then(setImportacoes);
    if (aberta) abrirItens(aberta.id);
    return pronto;
  };

  // Lista item a item da leva aberta: mesmo formato das entradas soltas, então
  // desfazerEntrada serve pra apagar uma linha só sem tocar no resto.
  const abrirItens = (id) =>
    window.api
      .query(
        `SELECT e.*, p.nome, p.modelo FROM entradas e JOIN pecas p ON p.id = e.peca_id
          WHERE e.importacao_id = ? ORDER BY p.nome, p.modelo`,
        [id]
      )
      .then((itens) => setAberta({ id, itens }));

  useEffect(() => {
    carregar();
  }, [fDe, fAte]);

  const salvar = async () => {
    const compra = parseReais(form.preco_compra);
    const venda = parseReais(form.preco_venda);
    if (!form.nome.trim() || isNaN(compra) || isNaN(venda)) {
      alert("Preencha nome, preço de compra e preço de venda.");
      return;
    }
    const codigo = form.codigo.trim().toUpperCase();
    if (!codigo) {
      alert("O produto precisa de um código.");
      return;
    }
    if (pecas.some((p) => p.codigo === codigo && p.id !== form.id)) {
      alert(`O código ${codigo} já é de outro produto.`);
      return;
    }
    // Repetido faria a bipagem da venda cair no produto errado.
    const barras = (form.codigo_barras || "").trim();
    const jaTem = barras && pecas.find((p) => p.codigo_barras === barras && p.id !== form.id);
    if (jaTem) {
      alert(`O código de barras ${barras} já é do produto ${`${jaTem.nome} ${jaTem.modelo}`.trim()}.`);
      return;
    }
    const params = [form.nome.trim(), form.modelo.trim(), codigo, barras, Number(form.quantidade) || 0, compra, venda, Number(form.estoque_minimo) || 0];
    if (form.id) {
      await window.api.query(
        "UPDATE pecas SET nome=?, modelo=?, codigo=?, codigo_barras=?, quantidade=?, preco_compra=?, preco_venda=?, estoque_minimo=? WHERE id=?",
        [...params, form.id]
      );
      setForm(null);
      // "nearest": só rola se a peça mudou de lugar (nome novo) e saiu da tela.
      await carregar();
      destacar(form.id, "nearest", "instant");
      return;
    } else {
      const comandos = [
        ["INSERT INTO pecas (nome, modelo, codigo, codigo_barras, quantidade, preco_compra, preco_venda, estoque_minimo) VALUES (?,?,?,?,?,?,?,?)", params],
      ];
      const qtdInicial = Number(form.quantidade) || 0;
      if (qtdInicial > 0) {
        comandos.push([
          "INSERT INTO entradas (peca_id, quantidade, preco_compra, observacao) VALUES (last_insert_rowid(), ?, ?, 'cadastro inicial')",
          [qtdInicial, compra],
        ]);
      }
      await window.api.tx(comandos);
      // Cadastro em série: continua no formulário e lista o que já entrou.
      setAdicionados([`+${Number(form.quantidade) || 0} ${form.nome.trim()} ${form.modelo.trim()}`.trim(), ...adicionados]);
      const proximo = { ...VAZIA };
      FIXAVEIS.forEach((k) => { if (fixos[k]) proximo[k] = form[k]; });
      setForm(proximo);
    }
    carregar();
  };

  const confirmarEntrada = async () => {
    const qtd = Number(entrada.quantidade);
    const preco = parseReais(entrada.preco);
    if (!qtd || qtd < 1 || isNaN(preco)) return alert("Preencha quantidade e preço de compra.");
    // Custo médio ponderado móvel (padrão dos ERPs): média do estoque atual com a leva.
    const qtdAtual = Math.max(entrada.peca.quantidade, 0);
    const custoMedio = Math.round((qtdAtual * entrada.peca.preco_compra + qtd * preco) / (qtdAtual + qtd));
    await window.api.tx([
      ["UPDATE pecas SET quantidade = quantidade + ?, preco_compra = ? WHERE id = ?", [qtd, custoMedio, entrada.peca.id]],
      ["INSERT INTO entradas (peca_id, quantidade, preco_compra, observacao, custo_anterior) VALUES (?,?,?,?,?)",
        [entrada.peca.id, qtd, preco, entrada.observacao.trim(), entrada.peca.preco_compra]],
    ]);
    setEntrada(null);
    carregar();
    // Destaca a linha da peça que recebeu a entrada e rola até ela.
    destacar(entrada.peca.id, "center", "smooth");
  };

  // ponytail: restaura o custo gravado na entrada; entradas antigas (sem
  // snapshot) desfazem a média ponderada com os números atuais da peça.
  const desfazerEntrada = async (e) => {
    const [p] = await window.api.query("SELECT quantidade, preco_compra FROM pecas WHERE id = ?", [e.peca_id]);
    // Sem isto o estoque ficava negativo quando a leva já tinha sido vendida.
    if (p.quantidade < e.quantidade) {
      alert(`Não dá para desfazer: entraram ${e.quantidade}x ${e.nome} ${e.modelo}, mas só ${p.quantidade} continuam em estoque (o resto já saiu em venda ou troca).\n\nSe precisa acertar o estoque, edite a quantidade direto no produto.`);
      return;
    }
    if (!confirm(`Desfazer a entrada de +${e.quantidade}x ${e.nome} ${e.modelo}?`)) return;
    const qtdAntes = p.quantidade - e.quantidade;
    const reverso = qtdAntes > 0
      ? Math.round((p.quantidade * p.preco_compra - e.quantidade * e.preco_compra) / qtdAntes)
      : p.preco_compra;
    const custo = e.custo_anterior ?? Math.max(reverso, 0);
    await window.api.tx([
      ["UPDATE pecas SET quantidade = quantidade - ?, preco_compra = ? WHERE id = ?", [e.quantidade, custo, e.peca_id]],
      ["DELETE FROM entradas WHERE id = ?", [e.id]],
    ]);
    carregar();
  };

  // Importar errado uma planilha de centenas de linhas e desfazer de uma em uma
  // levaria a tarde inteira. Aqui a leva volta inteira ou não volta: desfazer só
  // parte deixaria estoque e custo médio num meio-termo que ninguém sabe explicar.
  const desfazerImportacao = async (imp) => {
    // Agrupado por peça: a mesma peça pode ter recebido duas linhas da planilha.
    const alvos = await window.api.query(
      `SELECT e.peca_id, SUM(e.quantidade) AS qtd, MIN(e.custo_anterior) AS custo_anterior,
              p.nome, p.modelo, p.quantidade AS em_estoque, p.preco_compra
         FROM entradas e JOIN pecas p ON p.id = e.peca_id
        WHERE e.importacao_id = ? GROUP BY e.peca_id`,
      [imp.id]
    );
    const vendidas = alvos.filter((a) => a.em_estoque < a.qtd);
    if (vendidas.length) {
      alert(`Não dá para desfazer esta importação: ${vendidas.length} produto(s) já saíram em venda ou troca depois dela.\n\n` +
        vendidas.slice(0, 5).map((a) => `• ${a.nome} ${a.modelo}: entraram ${a.qtd}, restam ${a.em_estoque}`).join("\n") +
        `\n\nDesfaça essas vendas primeiro, ou acerte o estoque editando os produtos.`);
      return;
    }
    if (!confirm(`Desfazer a ${imp.arquivo}?\n\n${imp.produtos} produto(s) e ${imp.unidades} unidades saem do estoque, e os produtos criados por ela são excluídos.`)) return;
    const comandos = alvos.map((a) => [
      "UPDATE pecas SET quantidade = quantidade - ?, preco_compra = ? WHERE id = ?",
      [a.qtd, a.custo_anterior ?? a.preco_compra, a.peca_id],
    ]);
    comandos.push(["DELETE FROM entradas WHERE importacao_id = ?", [imp.id]]);
    // Produto que nasceu nesta importação some — a não ser que já tenha movimento
    // ou outra entrada, aí ele fica com o estoque zerado e o dono decide.
    comandos.push([
      `DELETE FROM pecas WHERE importacao_id = ? AND id NOT IN (
         SELECT peca_id FROM vendas
         UNION SELECT peca_id FROM entradas
         UNION SELECT peca_id FROM trocas WHERE peca_id IS NOT NULL
         UNION SELECT nova_peca_id FROM trocas WHERE nova_peca_id IS NOT NULL
         UNION SELECT peca_id FROM perdas WHERE peca_id IS NOT NULL
         UNION SELECT peca_id FROM desfeitos)`,
      [imp.id],
    ]);
    await window.api.tx(comandos);
    carregar();
  };

  // Venda/troca é histórico: o banco barra o DELETE (FK) e antes disso o clique não
  // fazia nada. Entrada sozinha não é histórico — sai junto com a peça.
  const excluir = async (p) => {
    // perdas também aponta pra pecas: sem contar aqui, o DELETE passava do aviso
    // e morria na chave estrangeira. Vale pra perda de lote (passo 19), que nem
    // tem troca do lado.
    const [{ n }] = await window.api.query(
      `SELECT (SELECT COUNT(*) FROM vendas WHERE peca_id = ?)
            + (SELECT COUNT(*) FROM trocas WHERE peca_id = ? OR nova_peca_id = ?)
            + (SELECT COUNT(*) FROM perdas WHERE peca_id = ?)
            + (SELECT COUNT(*) FROM desfeitos WHERE peca_id = ?) AS n`,
      [p.id, p.id, p.id, p.id, p.id]
    );
    if (n) {
      alert(`"${p.nome} ${p.modelo}" tem ${n} movimento(s) registrado(s) (venda, troca ou perda) e não pode ser excluído — o histórico e o lucro do período seriam perdidos.\n\nSe a peça saiu de linha, use o botão Arquivar: ela some da lista e da busca da venda, sem mexer em nada do histórico.`);
      return;
    }
    if (!confirm(`Excluir "${p.nome} ${p.modelo}"?`)) return;
    await window.api.tx([
      ["DELETE FROM entradas WHERE peca_id = ?", [p.id]],
      ["DELETE FROM pecas WHERE id = ?", [p.id]],
    ]);
    carregar();
  };

  // Só esconde da lista: nada de estoque, faturamento, lucro ou perda muda.
  // A peça que sobrou continua contando no estoque — arquivar é organização de
  // tela, não baixa de mercadoria.
  const arquivar = async (p, valor) => {
    if (valor && !confirm(`Arquivar "${p.nome} ${p.modelo}"?\n\nSai da lista e da busca da venda. O histórico continua intacto, e dá pra desarquivar depois.`)) return;
    await window.api.query("UPDATE pecas SET arquivado = ? WHERE id = ?", [valor ? 1 : 0, p.id]);
    carregar();
  };

  if (entrada) {
    return (
      <div style={{ maxWidth: 480 }}>
        <h2>Entrada: {entrada.peca.nome} {entrada.peca.modelo}</h2>
        <label style={{ display: "block", marginBottom: 12 }}>
          <div style={{ fontWeight: "bold", marginBottom: 4 }}>Quantidade recebida</div>
          <input style={inp} type="number" min={1} autoFocus value={entrada.quantidade}
            onChange={(e) => setEntrada({ ...entrada, quantidade: e.target.value })} />
        </label>
        <label style={{ display: "block", marginBottom: 12 }}>
          <div style={{ fontWeight: "bold", marginBottom: 4 }}>Preço de compra desta leva (R$) — o custo da peça vira a média ponderada</div>
          <input style={inp} value={entrada.preco}
            onChange={(e) => setEntrada({ ...entrada, preco: e.target.value })} />
        </label>
        <label style={{ display: "block", marginBottom: 16 }}>
          <div style={{ fontWeight: "bold", marginBottom: 4 }}>Observação (opcional — fornecedor, crédito usado…)</div>
          <input style={inp} value={entrada.observacao}
            onChange={(e) => setEntrada({ ...entrada, observacao: e.target.value })} />
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={{ ...btn, background: "#22c55e", color: "white", flex: 1 }} onClick={confirmarEntrada}>
            Confirmar entrada
          </button>
          <button style={{ ...btn, background: "#e2e8f0" }} onClick={() => setEntrada(null)}>Cancelar</button>
        </div>
      </div>
    );
  }

  if (form) {
    // Digitar o tipo regera o código sozinho — até o dono editar o código na mão.
    const atualiza = (chave, valor) => {
      const novo = { ...form, [chave]: valor };
      if (chave === "codigo") novo.codigoManual = true;
      if (chave === "nome" && !form.codigoManual && !form.id)
        novo.codigo = valor.trim() ? gerarCodigo(valor.trim(), pecas) : "";
      setForm(novo);
    };
    const campo = (label, chave, type = "text", lista) => {
      const fixavel = !form.id && FIXAVEIS.includes(chave);
      return (
        <label style={{ display: "block", marginBottom: 12 }}>
          <div style={{ fontWeight: "bold", marginBottom: 4 }}>{label}</div>
          <div style={{ position: "relative" }}>
            <input
              style={{ ...inp, paddingRight: fixavel ? 40 : 10 }}
              type={type}
              list={lista}
              autoFocus={chave === "nome"}
              onFocus={(e) => e.target.select()}
              value={form[chave]}
              onChange={(e) => atualiza(chave, e.target.value)}
            />
            {fixavel && (
              <button
                type="button"
                title={fixos[chave] ? "Fixado: o valor continua após salvar" : "Clique pra manter o valor após salvar"}
                onClick={(e) => { e.preventDefault(); setFixos({ ...fixos, [chave]: !fixos[chave] }); }}
                style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", border: "none",
                  background: "transparent", cursor: "pointer", fontSize: 18, opacity: fixos[chave] ? 1 : 0.3 }}
              >
                📌
              </button>
            )}
          </div>
        </label>
      );
    };
    return (
      <div style={{ display: "flex", gap: 32, alignItems: "flex-start" }}>
        <div style={{ maxWidth: 480, flex: 1 }}>
        <h2 style={{ marginTop: 0 }}>{form.id ? "Editar produto" : "Novo produto"}</h2>
        {campo("Produto", "nome", "text", "lista-produtos")}
        {campo("Modelo", "modelo", "text", "lista-modelos")}
        {campo("Código (gerado pelo tipo — pode editar)", "codigo")}
        {/* Pistola de código de barras é teclado: clicar aqui e bipar já preenche. */}
        {campo("Código de barras (opcional — clique aqui e bipe com a pistola)", "codigo_barras")}
        {/* sugestões vêm do que já existe: digitou algo novo, entra na lista no próximo cadastro */}
        <datalist id="lista-produtos">
          {[...new Set(pecas.map((p) => p.nome))].map((n) => <option key={n} value={n} />)}
        </datalist>
        <datalist id="lista-modelos">
          {[...new Set(pecas.map((p) => p.modelo))].filter(Boolean).map((m) => <option key={m} value={m} />)}
        </datalist>
        {campo("Quantidade", "quantidade", "number")}
        {campo("Preço de compra (R$)", "preco_compra")}
        {campo("Preço de venda (R$)", "preco_venda")}
        {campo("Estoque mínimo", "estoque_minimo", "number")}
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button style={{ ...btn, background: "#22c55e", color: "white", flex: 1 }} onClick={salvar}>
            Salvar
          </button>
          <button style={{ ...btn, background: "#e2e8f0" }} onClick={() => setForm(null)}>
            {adicionados.length ? "Concluir" : "Cancelar"}
          </button>
        </div>
        </div>
        {adicionados.length > 0 && (
          <div style={{ minWidth: 240 }}>
            <h3 style={{ marginTop: 0 }}>Adicionados agora</h3>
            {adicionados.map((n, i) => (
              <div key={i} style={{ color: "#16a34a", fontWeight: "bold", padding: "4px 0", fontSize: 15 }}>
                ✔ {n} adicionado
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const filtro = busca.trim().toLowerCase();
  const arquivados = pecas.filter((p) => p.arquivado).length;
  const base = mostrarArquivados ? pecas : pecas.filter((p) => !p.arquivado);
  const tipos = [...new Set(base.map((p) => p.nome))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  let visiveis = base
    .filter((p) => !tiposSel.length || tiposSel.includes(p.nome))
    .filter((p) => !filtro || `${p.codigo} ${p.codigo_barras} ${p.nome} ${p.modelo}`.toLowerCase().includes(filtro));

  if (ordem) {
    const val = (p) => (ordem.col === "margem" ? p.preco_venda - p.preco_compra : p[ordem.col]);
    visiveis = [...visiveis].sort((a, b) => {
      const x = val(a), y = val(b);
      return (typeof x === "string" ? x.localeCompare(y, "pt-BR") : x - y) * ordem.dir;
    });
  }

  const clicarColuna = (col) => {
    if (!ordem || ordem.col !== col) setOrdem({ col, dir: 1 }); // 1º clique: crescente
    else if (ordem.dir === 1) setOrdem({ col, dir: -1 });       // 2º: decrescente
    else setOrdem(null);                                         // 3º: padrão
  };

  // Totais do que está na tela (respeita busca e "mostrar arquivados"): quanto tem,
  // quanto custou, quanto vale vendido. Margem é a do conjunto — média simples das
  // margens deixaria 1 capinha de 300% pesar igual a 50 telas de 40%.
  const t = visiveis.reduce(
    (a, p) => ({
      itens: a.itens + p.quantidade,
      compra: a.compra + p.quantidade * p.preco_compra,
      venda: a.venda + p.quantidade * p.preco_venda,
    }),
    { itens: 0, compra: 0, venda: 0 }
  );
  const margemTotal = t.venda - t.compra;

  // Sai exatamente o que está na tela: tipos marcados, busca e ordenação já valem
  // aqui. Preço em reais (não centavos), igual à planilha de importação.
  const exportar = () => {
    const marca = tiposSel.length === 1 ? tiposSel[0].replace(/[\\/:*?"<>|]/g, "")
      : tiposSel.length ? `${tiposSel.length}-tipos` : "";
    return window.api.salvarPlanilha(
      `estoque-${marca && `${marca}-`}${new Date().toLocaleDateString("sv")}.xlsx`,
      [
        ["Código", "Tipo", "Modelo", "Qtd", "Preço de compra", "Preço de venda", "Margem"],
        ...visiveis.map((p) => [p.codigo, p.nome, p.modelo, p.quantidade,
          p.preco_compra / 100, p.preco_venda / 100, (p.preco_venda - p.preco_compra) / 100]),
      ]
    );
  };

  const COLUNAS = dono
    ? [["Código", "codigo"], ["Produto", "nome"], ["Modelo", "modelo"], ["Qtd", "quantidade"],
       ["Compra", "preco_compra"], ["Venda", "preco_venda"], ["Margem", "margem"], ["", null]]
    : [["Código", "codigo"], ["Produto", "nome"], ["Modelo", "modelo"], ["Qtd", "quantidade"], ["Venda", "preco_venda"]];

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", gap: 12, marginBottom: 16, alignItems: "center" }}>
        <input
          style={{ ...inp, flex: 1 }}
          placeholder="Buscar peça por código, nome ou modelo…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        {/* <details> abre e fecha sozinho — nada de popover na mão. Marcar mais de
            um tipo soma: telas + baterias saem na mesma lista e na mesma planilha. */}
        <details style={{ position: "relative" }}>
          <summary style={{ ...inp, width: "auto", cursor: "pointer", whiteSpace: "nowrap", userSelect: "none" }}>
            {/* a seta é a do próprio <details> (vira ▾ ao abrir) — não desenhar outra */}
            {tiposSel.length === 0 ? "Todos os tipos"
              : tiposSel.length <= 2 ? tiposSel.join(", ")
              : `${tiposSel.length} tipos`}
          </summary>
          <div style={{ position: "absolute", zIndex: 10, marginTop: 4, background: "white", padding: 8,
            border: "1px solid #cbd5e1", borderRadius: 6, boxShadow: "0 4px 12px #00000022",
            maxHeight: 300, overflow: "auto", minWidth: 200 }}>
            {tipos.map((n) => (
              <label key={n} style={{ display: "flex", gap: 8, alignItems: "center", padding: "4px 2px", cursor: "pointer" }}>
                <input type="checkbox" style={{ width: 18, height: 18 }}
                  checked={tiposSel.includes(n)}
                  onChange={(e) => setTiposSel(e.target.checked ? [...tiposSel, n] : tiposSel.filter((x) => x !== n))} />
                {n}
              </label>
            ))}
            {tiposSel.length > 0 && (
              <button style={{ ...btn, width: "100%", marginTop: 6, padding: "6px 10px", fontSize: 14, background: "#e2e8f0" }}
                onClick={() => setTiposSel([])}>
                Limpar
              </button>
            )}
          </div>
        </details>
        {arquivados > 0 && (
          <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 15, whiteSpace: "nowrap", cursor: "pointer" }}>
            <input type="checkbox" style={{ width: 18, height: 18 }}
              checked={mostrarArquivados} onChange={(e) => setMostrarArquivados(e.target.checked)} />
            mostrar arquivados ({arquivados})
          </label>
        )}
        {dono && (
          <button style={{ ...btn, background: "#e2e8f0", whiteSpace: "nowrap" }}
            onClick={exportar} disabled={!visiveis.length}>
            ⬇ Exportar Excel
          </button>
        )}
        {dono && (
          <button style={{ ...btn, background: "#38bdf8", color: "#0f172a" }} onClick={() => { setForm(VAZIA); setAdicionados([]); }}>
            + Novo produto
          </button>
        )}
      </div>

      {/* 60% produtos / 40% últimas entradas, cada um com rolagem própria */}
      <div ref={caixaLista} onScroll={(e) => { rolagem.current = e.currentTarget.scrollTop; }}
        style={{ flex: "6 1 0", overflow: "auto", minHeight: 0 }}>
      <table aria-label="Produtos" style={{ width: "100%", borderCollapse: "collapse", fontSize: 16 }}>
        <thead>
          <tr style={{ textAlign: "left", borderBottom: "2px solid #cbd5e1" }}>
            {COLUNAS.map(([h, col]) => (
              <th key={h} onClick={() => col && clicarColuna(col)}
                style={{ padding: 8, cursor: col ? "pointer" : "default", userSelect: "none", whiteSpace: "nowrap" }}>
                {h}{ordem?.col === col && (ordem.dir === 1 ? " ▲" : " ▼")}
              </th>
            ))}
          </tr>
          {dono && visiveis.length > 0 && (
            <tr aria-label="Totais do estoque" style={{ background: "#f1f5f9", fontWeight: "bold", borderBottom: "2px solid #cbd5e1" }}>
              <td />
              <td style={{ padding: 8, whiteSpace: "nowrap" }}>
                Totais ({visiveis.length} produto{visiveis.length === 1 ? "" : "s"})
              </td>
              <td />
              <td style={{ padding: 8 }}>{t.itens}</td>
              <td style={{ padding: 8 }}>{fmtReais(t.compra)}</td>
              <td style={{ padding: 8 }}>{fmtReais(t.venda)}</td>
              <td style={{ padding: 8, whiteSpace: "nowrap" }}>
                {fmtReais(margemTotal)}{t.compra > 0 && ` (${Math.round((margemTotal / t.compra) * 100)}%)`}
              </td>
              <td />
            </tr>
          )}
        </thead>
        <tbody>
          {visiveis.map((p) => {
            const margem = p.preco_venda - p.preco_compra;
            const baixo = p.quantidade <= p.estoque_minimo;
            return (
              <tr
                key={p.id}
                id={`peca-${p.id}`}
                onClick={dono ? () => setForm({ ...p, preco_compra: (p.preco_compra / 100).toFixed(2).replace(".", ","), preco_venda: (p.preco_venda / 100).toFixed(2).replace(".", ",") }) : undefined}
                style={{ borderBottom: "1px solid #e2e8f0", cursor: dono ? "pointer" : "default", transition: flashId === p.id ? "none" : "background .5s",
                  color: p.arquivado ? "#94a3b8" : undefined, // arquivado fica apagado na lista
                  background: flashId === p.id ? "#86efac" : p.arquivado ? "#f8fafc" : baixo ? "#fef2f2" : undefined }}
              >
                <td style={{ padding: 8, color: "#64748b", fontFamily: "monospace", whiteSpace: "nowrap" }}>
                  {p.codigo}
                  {/* embaixo do código interno: é assim que o dono vê quem ainda falta bipar */}
                  {p.codigo_barras && <div style={{ fontSize: 12, color: "#94a3b8" }}>{p.codigo_barras}</div>}
                </td>
                <td style={{ padding: 8, fontWeight: "bold" }}>
                  {p.nome} {baixo && <span style={{ color: "#dc2626" }} title="Estoque baixo">⚠</span>}
                </td>
                <td style={{ padding: 8 }}>{p.modelo}</td>
                <td style={{ padding: 8, color: baixo ? "#dc2626" : undefined, fontWeight: baixo ? "bold" : undefined }}>{p.quantidade}</td>
                {dono && <td style={{ padding: 8 }}>{fmtReais(p.preco_compra)}</td>}
                <td style={{ padding: 8 }}>{fmtReais(p.preco_venda)}</td>
                {dono && (
                  <td style={{ padding: 8 }}>
                    {fmtReais(margem)}{p.preco_compra > 0 && ` (${Math.round((margem / p.preco_compra) * 100)}%)`}
                  </td>
                )}
                {dono && (
                  <td style={{ padding: 8, whiteSpace: "nowrap" }}>
                    <button
                      style={{ ...btn, padding: "6px 12px", fontSize: 14, background: "#dcfce7", color: "#16a34a", marginRight: 6 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEntrada({ peca: p, quantidade: 1, preco: (p.preco_compra / 100).toFixed(2).replace(".", ","), observacao: "" });
                      }}
                    >
                      + Entrada
                    </button>
                    <button
                      style={{ ...btn, padding: "6px 12px", fontSize: 14, background: "#fee2e2", color: "#dc2626" }}
                      onClick={(e) => { e.stopPropagation(); excluir(p); }}
                    >
                      Excluir
                    </button>
                    <button
                      style={{ ...btn, padding: "6px 12px", fontSize: 14, marginLeft: 6,
                        background: p.arquivado ? "#dcfce7" : "#e2e8f0", color: p.arquivado ? "#16a34a" : "#334155" }}
                      onClick={(e) => { e.stopPropagation(); arquivar(p, !p.arquivado); }}
                    >
                      {p.arquivado ? "Desarquivar" : "Arquivar"}
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
          {visiveis.length === 0 && (
            <tr><td colSpan={COLUNAS.length} style={{ padding: 24, color: "#64748b" }}>Nenhuma peça {filtro ? "encontrada" : "cadastrada"}.</td></tr>
          )}
        </tbody>
      </table>
      </div>

      {dono && (
      <div style={{ flex: "4 1 0", overflow: "auto", minHeight: 0, borderTop: "2px solid #cbd5e1", marginTop: 12 }}>
      <h3 style={{ margin: "12px 0 8px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {fSel === "tudo" ? "Últimas entradas" : `Entradas ${sufixoTitulo(fSel)}`}
        {importacoes.length > 0 && <span style={{ fontWeight: "normal", fontSize: 14, color: "#64748b" }}>e importações</span>}
        <FiltroData sel={fSel} aoEscolher={(chave, d, a) => setFiltroData([chave, d, a])} />
      </h3>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
        <tbody>
          {/* Importações primeiro, sempre: é o que o dono corre pra desfazer quando
              percebe que subiu a planilha errada. */}
          {importacoes.map((im) => {
            const expandida = aberta?.id === im.id;
            return (
            <React.Fragment key={`i${im.id}`}>
            <tr style={{ borderBottom: "1px solid #e2e8f0", background: "#f8fafc", cursor: "pointer" }}
              onClick={() => (expandida ? setAberta(null) : abrirItens(im.id))}>
              <td style={{ padding: 8, color: "#64748b" }}>{im.criado_em.slice(8, 10)}/{im.criado_em.slice(5, 7)} {im.criado_em.slice(11, 16)}</td>
              <td style={{ padding: 8, fontWeight: "bold" }}>
                <span aria-hidden style={{ color: "#64748b", marginRight: 6 }}>{expandida ? "▾" : "▸"}</span>
                📦 {im.arquivo}
              </td>
              <td style={{ padding: 8 }}>{im.produtos} produto{im.produtos === 1 ? "" : "s"}</td>
              <td style={{ padding: 8, color: "#64748b" }}>+{im.unidades} unidades</td>
              <td style={{ padding: 8, textAlign: "right" }}>
                <button style={{ ...btn, padding: "6px 12px", fontSize: 14, background: "#fee2e2", color: "#dc2626" }}
                  onClick={(ev) => { ev.stopPropagation(); desfazerImportacao(im); }}>
                  Desfazer importação
                </button>
              </td>
            </tr>
            {expandida && aberta.itens.map((e) => (
              <tr key={e.id} style={{ borderBottom: "1px solid #f1f5f9", background: "#fbfdff", fontSize: 14 }}>
                <td />
                <td style={{ padding: "4px 8px 4px 30px" }}>+{e.quantidade}x {e.nome} {e.modelo}</td>
                <td style={{ padding: "4px 8px" }}>compra {fmtReais(e.preco_compra)}</td>
                <td />
                <td style={{ padding: "4px 8px", textAlign: "right" }}>
                  <button style={{ ...btn, padding: "4px 10px", fontSize: 13, background: "#fee2e2", color: "#dc2626" }}
                    onClick={() => desfazerEntrada(e)}>
                    Desfazer
                  </button>
                </td>
              </tr>
            ))}
            {expandida && aberta.itens.length === 0 && (
              <tr><td colSpan={5} style={{ padding: 8, paddingLeft: 30, color: "#64748b", fontSize: 14 }}>Nada nesta importação.</td></tr>
            )}
            </React.Fragment>
            );
          })}
          {entradas.map((e) => (
            <tr key={e.id} style={{ borderBottom: "1px solid #e2e8f0" }}>
              <td style={{ padding: 8, color: "#64748b" }}>{e.criado_em.slice(8, 10)}/{e.criado_em.slice(5, 7)} {e.criado_em.slice(11, 16)}</td>
              <td style={{ padding: 8, fontWeight: "bold" }}>+{e.quantidade}x {e.nome} {e.modelo}</td>
              <td style={{ padding: 8 }}>compra {fmtReais(e.preco_compra)}</td>
              <td style={{ padding: 8, color: "#64748b" }}>{e.observacao}</td>
              <td style={{ padding: 8, textAlign: "right" }}>
                <button style={{ ...btn, padding: "6px 12px", fontSize: 14, background: "#fee2e2", color: "#dc2626" }} onClick={() => desfazerEntrada(e)}>
                  Desfazer
                </button>
              </td>
            </tr>
          ))}
          {entradas.length === 0 && importacoes.length === 0 && (
            <tr><td style={{ padding: 16, color: "#64748b" }}>Nenhuma entrada registrada.</td></tr>
          )}
        </tbody>
      </table>
      </div>
      )}
    </div>
  );
}
