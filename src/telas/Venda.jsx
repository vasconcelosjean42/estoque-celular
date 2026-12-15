import React, { useEffect, useState } from "react";
import { fmtReais, parseReais } from "./Estoque.jsx";
import FiltroData, { calcAtalho, sufixoTitulo } from "./FiltroData.jsx";
import { NotaModal, reimprimirNota } from "./Nota.jsx";
import { resolverCliente } from "./Clientes.jsx";

export const FORMAS = {
  especie: "Espécie",
  pix: "Pix",
  debito: "Débito",
  credito_avista: "Crédito à vista",
  credito_parcelado: "Crédito parcelado",
};

// Dia e hora na lista de vendas. Com os filtros (ontem, esta semana, este mês,
// tudo) a lista mistura dias, e só a hora não diz em qual deles a venda caiu.
export const quandoBR = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;

// Rótulo da forma na lista de pedidos. Pedido dividido tem linhas em `pagamentos`
// e mostra as duas ("Espécie + Débito"); vendas.forma_pagamento fica 'dividido',
// que não é forma de caixa nenhuma — o dinheiro real está em `pagamentos`.
export const rotuloForma = (forma, pagos) =>
  pagos?.length
    ? pagos.map((p) => FORMAS[p.forma] || p.forma).join(" + ")
    : FORMAS[forma] || (forma === "dividido" ? "Dividido" : forma);

// Formas do pedido no formato do recibo. Pagamento único vale o total inteiro.
export const pagamentosNota = (forma, pagos, total) =>
  pagos?.length
    ? pagos.map((p) => ({ rotulo: FORMAS[p.forma] || p.forma, valor: p.valor }))
    : [{ rotulo: rotuloForma(forma), valor: total }];

// Uma linha por item no banco; as telas agrupam por pedido. Recebe as vendas em
// ordem decrescente de id e devolve [[pedido_id, itens na ordem em que entraram]].
export const agruparPedidos = (vendas) => {
  const ordem = [];
  const por = {};
  vendas.forEach((v) => {
    const pid = v.pedido_id ?? v.id;
    if (!por[pid]) { por[pid] = []; ordem.push(pid); }
    por[pid].push(v);
  });
  return ordem.map((pid) => [pid, por[pid].slice().reverse()]);
};

// Totais do pedido num lugar só: mão de obra e desconto ficam gravados em uma
// linha do pedido, então somar item a item por fora sempre erra em alguma tela.
export const totalPedido = (itens) =>
  itens.reduce((s, v) => s + v.preco_venda * v.quantidade + v.mao_de_obra - v.desconto, 0);
export const lucroPedido = (itens) =>
  itens.reduce((s, v) => s + (v.preco_venda - v.preco_compra) * v.quantidade + v.mao_de_obra - v.desconto, 0);
export const descontoPedido = (itens) => itens.reduce((s, v) => s + v.desconto, 0);

// Etiqueta do pedido com desconto — a mesma na Venda e no Dashboard.
export const tagDesconto = (valor) => (
  <span style={{ background: "#fef3c7", color: "#b45309", borderRadius: 4, padding: "1px 6px", fontSize: 12, fontWeight: "bold", marginLeft: 6 }}>
    desconto {fmtReais(valor)}
  </span>
);

// Próximo número de pedido. Não basta olhar vendas: pedido com todos os itens
// desfeitos some de lá, mas os desfeitos, pagamentos e a nota dele continuam com
// o número — reusar faria o pedido novo herdar tudo isso.
export const SQL_PROXIMO_PEDIDO = `SELECT COALESCE(MAX(n),0)+1 AS n FROM (
  SELECT MAX(pedido_id) AS n FROM vendas UNION ALL SELECT MAX(pedido_id) FROM desfeitos
  UNION ALL SELECT MAX(pedido_id) FROM pagamentos UNION ALL SELECT MAX(pedido_id) FROM notas)`;

// Pedido que teve item desfeito (passo 29) — a Venda e o Dashboard marcam igual.
export const tagDesfeito = (n) => (
  <span style={{ background: "#fee2e2", color: "#dc2626", borderRadius: 4, padding: "1px 6px", fontSize: 12, fontWeight: "bold", marginLeft: 6 }}>
    {n} {n === 1 ? "item desfeito" : "itens desfeitos"}
  </span>
);

export const tagEstorno = (valor) => (
  <span style={{ background: "#fee2e2", color: "#dc2626", borderRadius: 4, padding: "1px 6px", fontSize: 12, fontWeight: "bold", marginLeft: 6 }}>
    estornada {fmtReais(valor)}
  </span>
);

// Mesma seta no Dashboard e na Venda: o pedido abre e fecha igual nos dois.
export const setaPedido = (aberto) => (
  <span style={{ display: "inline-block", width: 16, color: "#64748b", fontSize: 12 }}>{aberto ? "▼" : "▶"}</span>
);

// Guarda o que o operador escolheu (% ou valor final) e deriva os centavos na
// hora — mexer na mão de obra depois do desconto não deixa o valor desatualizado.
export const calcDesconto = (desc, bruto) => {
  if (!desc) return 0;
  const d = desc.pct != null ? Math.round((bruto * desc.pct) / 100) : bruto - desc.final;
  return Math.min(Math.max(d, 0), bruto);
};

// Passo 29 — desfazer n unidades de um item do pedido. Uma conta só, usada pela
// prévia na tela e pelo que é gravado, pra os dois nunca divergirem.
//
// O desconto é do pedido e sai proporcional ao que saiu do bruto (itens + mão de
// obra, a mesma base do calcDesconto). Mão de obra e desconto vivem numa linha
// só: se ela zerar, os dois mudam pra uma linha que sobrou. Se não sobrar
// nenhuma, sai tudo — inclusive a mão de obra — e o pedido fica vazio.
//
// Conta que os testes conferem: linhas que sobraram + (valor, lucro) do
// desfeito = o que o pedido valia antes, ao centavo.
export const calcDesfazerItem = (itens, vendaId, n) => {
  const v = itens.find((x) => x.id === vendaId);
  const bruto = itens.reduce((s, x) => s + x.preco_venda * x.quantidade + x.mao_de_obra, 0);
  const desc = descontoPedido(itens);
  const mo = itens.reduce((s, x) => s + x.mao_de_obra, 0);
  const restantes = itens.filter((x) => x.id !== vendaId || x.quantidade > n);
  const vazio = restantes.length === 0;
  const brutoSai = v.preco_venda * n + (vazio ? mo : 0);
  const descNovo = vazio ? 0 : Math.round((desc * (bruto - brutoSai)) / bruto);
  const descSai = desc - descNovo;
  return {
    v, restantes, mo, descNovo,
    valor: brutoSai - descSai,
    lucro: (v.preco_venda - v.preco_compra) * n + (vazio ? mo : 0) - descSai,
  };
};

const inp = { padding: 10, fontSize: 16, borderRadius: 6, border: "1px solid #cbd5e1", width: "100%", boxSizing: "border-box" };
const btn = { padding: "12px 20px", fontSize: 16, fontWeight: "bold", border: "none", borderRadius: 8, cursor: "pointer" };
const btnMini = { ...btn, padding: "6px 12px", fontSize: 14 };

export default function Venda({ maoDeObraOn = true, dono = true, cfg = {}, usuario = null, aoTrocar }) {
  const notaOn = cfg.nota_ativa === "1";
  const [pecas, setPecas] = useState([]);
  const [vendasHoje, setVendasHoje] = useState([]);
  const [trocasVenda, setTrocasVenda] = useState([]); // trocas vinculadas a vendas (cadeia A → B → C)
  const [clientes, setClientes] = useState([]);
  const [notasPorPedido, setNotasPorPedido] = useState({}); // pedido_id → nota (p/ reimprimir)
  const [pagosPorPedido, setPagosPorPedido] = useState({}); // pedido_id → formas, só nos pedidos divididos
  const [notaVenda, setNotaVenda] = useState(null); // pedido recém-confirmado aguardando nota
  const [flashId, setFlashId] = useState(null); // pedido destacado após confirmar
  const [busca, setBusca] = useState("");
  const [buscaVenda, setBuscaVenda] = useState(""); // filtra a lista de vendas (cliente ou produto)
  // ponytail: carrinho vive nesta tela, então trocar de aba no meio da venda o
  // esvazia. Subir o estado pro App resolve, se o cliente reclamar.
  const [carrinho, setCarrinho] = useState([]); // [{ peca, qtd, preco }]
  const [fechando, setFechando] = useState(null); // { maoDeObra, forma, cliente, desc, descontoPor }
  const [descUI, setDescUI] = useState(null); // painel de desconto aberto: { modo, valor, pin }
  const [abertos, setAbertos] = useState(new Set()); // pedidos expandidos na lista
  const [desfeitosPorPedido, setDesfeitosPorPedido] = useState({}); // pedido_id → itens desfeitos
  const [desfazendo, setDesfazendo] = useState(null); // { id, qtd } — painel "Desfazer item" aberto
  const [editandoForma, setEditandoForma] = useState(null); // { pid, sel: [forma], valores: { forma: "0,00" } }
  const [soNaoPagos, setSoNaoPagos] = useState(false); // filtro: só os pedidos a cobrar
  const [[fSel, fDe, fAte], setFiltroData] = useState(() => ["hoje", ...calcAtalho("hoje")]);

  const carregar = () => {
    // Arquivado sai da busca da venda: é pra isso que serve o arquivar.
    window.api.query("SELECT * FROM pecas WHERE arquivado = 0 ORDER BY nome, modelo").then(setPecas);
    window.api.query("SELECT id, codigo, nome FROM clientes ORDER BY nome").then(setClientes);
    const conds = [];
    const params = [];
    if (fDe) { conds.push("date(v.criado_em) >= ?"); params.push(fDe); }
    if (fAte) { conds.push("date(v.criado_em) <= ?"); params.push(fAte); }
    window.api
      .query(
        `SELECT v.*, p.nome, p.modelo, p.codigo FROM vendas v JOIN pecas p ON p.id = v.peca_id
         ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""} ORDER BY v.id DESC`,
        params
      )
      .then(setVendasHoje);
    window.api
      .query(
        // LEFT JOIN: com JOIN interno, troca cuja peça de reposição sumiu (o
        // desativar demo zera nova_peca_id) desaparecia da tela — e é essa lista
        // que esconde o botão Desfazer. A venda parecia livre e o DELETE batia na FK.
        `SELECT t.*, COALESCE(p.nome, '(peça removida)') AS nova_nome,
                COALESCE(p.modelo, '') AS nova_modelo,
                COALESCE(p.preco_compra, 0) AS nova_compra, COALESCE(p.preco_venda, 0) AS nova_preco
         FROM trocas t LEFT JOIN pecas p ON p.id = t.nova_peca_id
         WHERE t.venda_id IS NOT NULL ORDER BY t.id`
      )
      .then(setTrocasVenda);
    // Só os pedidos divididos têm linha aqui, então a tabela é pequena por definição.
    window.api.query("SELECT * FROM pagamentos ORDER BY id").then((rows) => {
      const m = {};
      rows.forEach((p) => (m[p.pedido_id] ||= []).push(p));
      setPagosPorPedido(m);
    });
    window.api.query(
      `SELECT d.*, p.nome, p.modelo, u.nome AS quem FROM desfeitos d
       JOIN pecas p ON p.id = d.peca_id LEFT JOIN usuarios u ON u.id = d.usuario_id ORDER BY d.id`
    ).then((rows) => {
      const m = {};
      rows.forEach((d) => (m[d.pedido_id] ||= []).push(d));
      setDesfeitosPorPedido(m);
    });
    // ponytail: varre notas inteiro (tabela pequena numa loja); filtrar por pedido se crescer.
    if (notaOn) {
      window.api.query("SELECT * FROM notas").then((rows) => {
        const m = {};
        rows.forEach((n) => { m[n.pedido_id ?? n.venda_id] = n; });
        setNotasPorPedido(m);
      });
    }
  };

  useEffect(() => {
    carregar();
  }, [fDe, fAte]);

  // --- carrinho --------------------------------------------------------------

  const adicionar = (p) => {
    // O botão da lista já vem desabilitado sem estoque; a bipagem não passa por ele.
    if (p.quantidade < 1) {
      alert(`${p.nome} ${p.modelo} está sem estoque.`.replace(/\s+/g, " "));
      return;
    }
    const item = carrinho.find((x) => x.peca.id === p.id);
    if (item) {
      if (item.qtd >= p.quantidade) {
        alert(`Só tem ${p.quantidade} em estoque de ${p.nome} ${p.modelo}.`.replace(/\s+/g, " "));
        return;
      }
      setCarrinho(carrinho.map((x) => (x.peca.id === p.id ? { ...x, qtd: x.qtd + 1 } : x)));
      return;
    }
    // Entra no topo: o último bipado fica na vista, sem rolar o carrinho.
    setCarrinho([{ peca: p, qtd: 1, preco: (p.preco_venda / 100).toFixed(2).replace(".", ",") }, ...carrinho]);
  };

  const mudarItem = (id, campo, valor) =>
    setCarrinho(carrinho.map((x) => (x.peca.id === id ? { ...x, [campo]: valor } : x)));
  const removerItem = (id) => setCarrinho(carrinho.filter((x) => x.peca.id !== id));

  const subtotal = (it) => (parseReais(it.preco) || 0) * (Number(it.qtd) || 0);
  const totalCarrinho = carrinho.reduce((s, it) => s + subtotal(it), 0);

  const finalizar = async () => {
    const maoDeObra = fechando.maoDeObra.trim() === "" ? 0 : parseReais(fechando.maoDeObra);
    if (isNaN(maoDeObra)) {
      alert("Mão de obra inválida.");
      return;
    }
    for (const it of carrinho) {
      const qtd = Number(it.qtd);
      const nome = `${it.peca.nome} ${it.peca.modelo}`.trim();
      if (isNaN(parseReais(it.preco))) {
        alert(`Preço inválido em ${nome}.`);
        return;
      }
      if (!qtd || qtd < 1 || qtd > it.peca.quantidade) {
        alert(`Quantidade inválida em ${nome} (disponível: ${it.peca.quantidade}).`);
        return;
      }
    }
    const desconto = calcDesconto(fechando.desc, totalCarrinho + maoDeObra);
    // Pagamento dividido: as formas têm que fechar o total na bala. Aceitar sobra
    // ou falta jogaria dinheiro que não existe (ou some) dentro do fechamento do dia.
    const total = totalCarrinho + maoDeObra - desconto;
    let pagos = null;
    if (fechando.pagos) {
      pagos = fechando.pagos.map((p) => ({ forma: p.forma, valor: parseReais(p.valor) }));
      if (pagos.some((p) => isNaN(p.valor) || p.valor <= 0)) {
        alert("Cada forma de pagamento precisa de um valor maior que zero.");
        return;
      }
      const soma = pagos.reduce((s, p) => s + p.valor, 0);
      if (soma !== total) {
        alert(`As formas de pagamento somam ${fmtReais(soma)}, mas o total do pedido é ${fmtReais(total)}.`);
        return;
      }
    }
    // Nome novo vira cadastro aqui mesmo; nome já conhecido volta com o id dele.
    const cli = await resolverCliente(fechando.cliente, clientes);
    const [{ n: pedidoId }] = await window.api.query(SQL_PROXIMO_PEDIDO);
    const comandos = [];
    carrinho.forEach((it, i) => {
      comandos.push(["UPDATE pecas SET quantidade = quantidade - ? WHERE id = ?", [Number(it.qtd), it.peca.id]]);
      comandos.push([
        `INSERT INTO vendas (peca_id, quantidade, preco_venda, preco_compra, mao_de_obra,
                             forma_pagamento, cliente, cliente_id, usuario_id, pedido_id, desconto, desconto_por)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        // Mão de obra e desconto são do pedido: gravam numa linha só pra não somar duas vezes.
        [it.peca.id, Number(it.qtd), parseReais(it.preco), it.peca.preco_compra, i === 0 ? maoDeObra : 0,
         pagos ? "dividido" : fechando.forma, cli.nome, cli.id, usuario?.id ?? null, pedidoId,
         i === 0 ? desconto : 0, i === 0 ? fechando.descontoPor : null],
      ]);
    });
    pagos?.forEach((p) =>
      comandos.push(["INSERT INTO pagamentos (pedido_id, forma, valor) VALUES (?,?,?)", [pedidoId, p.forma, p.valor]]));
    await window.api.tx(comandos);
    if (notaOn) {
      setNotaVenda({
        pedido_id: pedidoId,
        cliente: cli.nome, // nome do cadastro, não o que foi digitado (pode ter vindo por código)
        descricao: carrinho.map((it) => `${it.qtd}x ${it.peca.nome} ${it.peca.modelo}`.trim()).join("\n")
          + (desconto ? `\nDesconto: -${fmtReais(desconto)}` : ""),
        valor_total: total,
        pagamentos: pagamentosNota(fechando.forma, pagos, total),
      });
    }
    setCarrinho([]);
    setFechando(null);
    setDescUI(null);
    setBusca("");
    carregar();
    setFlashId(pedidoId);
    setTimeout(() => document.getElementById(`pedido-${pedidoId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
    setTimeout(() => setFlashId(null), 1600);
  };

  // Administrador aplica direto; colaborador precisa do PIN de permissão de um
  // administrador, e é esse administrador que fica gravado como autorizador.
  const aplicarDesconto = async (bruto) => {
    const desc = descUI.modo === "pct"
      ? { pct: Number(String(descUI.valor).replace(",", ".")) }
      : { final: parseReais(descUI.valor) };
    if (descUI.modo === "pct" && (!(desc.pct > 0) || desc.pct > 100)) {
      alert("Porcentagem inválida (entre 0 e 100).");
      return;
    }
    if (descUI.modo === "final" && (isNaN(desc.final) || desc.final < 0 || desc.final > bruto)) {
      alert(`Valor final inválido (no máximo ${fmtReais(bruto)}).`);
      return;
    }
    let autorizador = usuario?.id ?? null;
    if (!dono) {
      const [admin] = await window.api.query(
        "SELECT id FROM usuarios WHERE papel = 'dono' AND pin_permissao = ? AND pin_permissao != ''",
        [descUI.pin.trim()]
      );
      if (!admin) {
        alert("PIN de permissão inválido. Desconto não aplicado.");
        return;
      }
      autorizador = admin.id;
    }
    setFechando({ ...fechando, desc, descontoPor: autorizador });
    setDescUI(null);
  };

  // --- vendas já registradas -------------------------------------------------

  const notaClick = (pid, itens) => {
    const total = totalPedido(itens);
    const pagamentos = pagamentosNota(itens[0].forma_pagamento, pagosPorPedido[pid], total);
    const existente = notasPorPedido[pid];
    if (existente) return reimprimirNota(existente, cfg, pagamentos);
    const desconto = descontoPedido(itens);
    setNotaVenda({
      pedido_id: pid,
      cliente: itens[0].cliente || "",
      descricao: itens.map((v) => `${v.quantidade}x ${v.nome} ${v.modelo}`.trim()).join("\n")
        + (desconto ? `\nDesconto: -${fmtReais(desconto)}` : ""),
      valor_total: total,
      pagamentos,
    });
  };

  const desfazerTroca = async (t) => {
    const boa = !t.defeituosa; // peça devolvida funcionando tinha voltado ao estoque
    if (!confirm(`Desfazer a troca? ${t.nova_nome} ${t.nova_modelo} volta ao estoque${
      boa ? " e a peça devolvida sai dele de novo" : " e a peça sai da aba Trocas"}.`)) return;
    const comandos = [
      ["DELETE FROM perdas WHERE troca_id = ?", [t.id]], // antes da troca: a FK aponta pra ela
      ["DELETE FROM trocas WHERE id = ?", [t.id]],
      ["UPDATE pecas SET quantidade = quantidade + 1 WHERE id = ?", [t.nova_peca_id]],
    ];
    // Desfazer reverte os dois movimentos, senão a devolvida boa fica somada pra sempre.
    if (boa && t.peca_id) comandos.push(["UPDATE pecas SET quantidade = quantidade - 1 WHERE id = ?", [t.peca_id]]);
    await window.api.tx(comandos);
    carregar();
  };

  // Desfazer do pedido inteiro: apaga a venda como se não tivesse existido (o dia
  // da venda muda). Pedido que já teve item desfeito não passa por aqui — a
  // devolução dele saiu no Pix de outro dia, e as duas regras não se misturam.
  const desfazer = async (itens) => {
    const desc = itens.map((v) => `${v.quantidade}x ${v.nome} ${v.modelo}`.trim()).join(", ");
    if (!confirm(`Desfazer a venda de ${desc}?`)) return;
    const pid = itens[0].pedido_id ?? itens[0].id;
    if ((await window.api.query("SELECT 1 FROM desfeitos WHERE pedido_id = ?", [pid])).length) {
      alert("Este pedido já teve item desfeito (pode ter sido no outro PC). Desfaça item por item.");
      return carregar();
    }
    // As formas do pedido dividido saem junto, senão o dinheiro fica no caixa sem venda.
    const comandos = [["DELETE FROM pagamentos WHERE pedido_id = ?", [itens[0].pedido_id ?? itens[0].id]]];
    itens.forEach((v) => {
      comandos.push(["DELETE FROM vendas WHERE id = ?", [v.id]]);
      comandos.push(["UPDATE pecas SET quantidade = quantidade + ? WHERE id = ?", [v.quantidade, v.peca_id]]);
    });
    await window.api.tx(comandos);
    carregar();
  };

  // Passo 29: desfaz n unidades de um item. O item volta ao estoque, o resto do
  // pedido continua valendo e a devolução sai no Pix de hoje (via view movimentos).
  const desfazerItem = async (vendaId, n) => {
    // Relê o pedido do banco: a conta do desconto não pode partir da tela velha.
    const [linha] = await window.api.query("SELECT pedido_id FROM vendas WHERE id = ?", [vendaId]);
    if (!linha) { alert("Este item já foi desfeito (pode ter sido no outro PC)."); setDesfazendo(null); return carregar(); }
    const itens = await window.api.query("SELECT * FROM vendas WHERE pedido_id = ? ORDER BY id", [linha.pedido_id]);
    const dividido = (await window.api.query("SELECT 1 FROM pagamentos WHERE pedido_id = ?", [linha.pedido_id])).length > 0;
    const { v, restantes, mo, descNovo, valor, lucro } = calcDesfazerItem(itens, vendaId, n);
    const descPor = itens.find((x) => x.desconto > 0)?.desconto_por ?? null;

    const comandos = [
      // Primeiro: o trigger desfeitos_confere_venda recusa se a linha já não tem n.
      [`INSERT INTO desfeitos (pedido_id, venda_id, peca_id, quantidade, valor, lucro, forma_venda, vendido_em, usuario_id)
        VALUES (?,?,?,?,?,?,?,?,?)`,
       [v.pedido_id, v.id, v.peca_id, n, valor, lucro, dividido ? null : v.forma_pagamento, v.criado_em, usuario?.id ?? null]],
    ];
    if (restantes.length) {
      // Mão de obra e desconto numa linha só, como a venda grava: fica na que já
      // carregava, se ela sobrou; senão na primeira que sobrou.
      const dona = restantes.find((x) => x.mao_de_obra || x.desconto) || restantes[0];
      itens.filter((x) => x.id !== dona.id && (x.mao_de_obra || x.desconto)).forEach((x) =>
        comandos.push(["UPDATE vendas SET mao_de_obra = 0, desconto = 0, desconto_por = NULL WHERE id = ?", [x.id]]));
      comandos.push(["UPDATE vendas SET mao_de_obra = ?, desconto = ?, desconto_por = ? WHERE id = ?",
        [mo, descNovo, descNovo ? descPor : null, dona.id]]);
    }
    if (v.quantidade > n) {
      comandos.push(["UPDATE vendas SET quantidade = quantidade - ? WHERE id = ?", [n, v.id]]);
    } else {
      // Nota de antes do carrinho aponta pra linha; solta antes, senão a FK barra.
      comandos.push(["UPDATE notas SET venda_id = NULL WHERE venda_id = ?", [v.id]]);
      comandos.push(["DELETE FROM vendas WHERE id = ?", [v.id]]);
    }
    comandos.push(["UPDATE pecas SET quantidade = quantidade + ? WHERE id = ?", [n, v.peca_id]]);
    try {
      await window.api.tx(comandos);
    } catch (e) {
      // Trigger recusou (desfeito no outro PC) ou o banco barrou: nada foi gravado.
      alert(`Não deu para desfazer o item.\n\n${e.message}`);
    }
    setDesfazendo(null);
    carregar();
  };

  // Pago / não pago é do pedido: marca todas as linhas dele.
  const alternarPago = async (pid, pago) => {
    await window.api.tx([["UPDATE vendas SET pago = ? WHERE pedido_id = ?", [pago ? 0 : 1, pid]]]);
    carregar();
  };

  // Valor que entrou no dia da venda: o total de hoje + o que já foi desfeito
  // (o desfeito volta ao dia da venda e sai no Pix do dia em que desfez). É
  // esse valor que as formas têm que fechar, igual ao pedido dividido original.
  const totalNaVenda = (pid, itens) =>
    totalPedido(itens) + (desfeitosPorPedido[pid] || []).reduce((s, d) => s + d.valor, 0);

  const abrirForma = (pid, itens) => {
    const pagos = pagosPorPedido[pid];
    setEditandoForma(pagos?.length
      ? { pid, sel: pagos.map((p) => p.forma), valores: Object.fromEntries(pagos.map((p) => [p.forma, (p.valor / 100).toFixed(2).replace(".", ",")])) }
      : { pid, sel: [itens[0].forma_pagamento], valores: {} });
  };

  // Troca a forma de um pedido já vendido (ex.: ia pagar em espécie e acabou no
  // Pix). Uma forma só: fica em vendas.forma_pagamento, como na venda. Mais de
  // uma: vira pedido dividido, com o valor de cada forma fechando o total.
  // Os pagamentos ficam com a data da VENDA: o dinheiro continua no dia em que
  // a venda caiu, igual acontece quando a forma é uma só.
  const salvarForma = async (pid, itens) => {
    const { sel, valores } = editandoForma;
    if (!sel.length) return alert("Escolha pelo menos uma forma de pagamento.");
    const comandos = [["DELETE FROM pagamentos WHERE pedido_id = ?", [pid]]];
    if (sel.length === 1) {
      comandos.push(["UPDATE vendas SET forma_pagamento = ? WHERE pedido_id = ?", [sel[0], pid]]);
      comandos.push(["UPDATE desfeitos SET forma_venda = ? WHERE pedido_id = ?", [sel[0], pid]]);
    } else {
      const pagos = sel.map((forma) => ({ forma, valor: parseReais(valores[forma] || "") }));
      if (pagos.some((p) => isNaN(p.valor) || p.valor <= 0))
        return alert("Cada forma de pagamento precisa de um valor maior que zero.");
      const soma = pagos.reduce((s, p) => s + p.valor, 0);
      const total = totalNaVenda(pid, itens);
      if (soma !== total)
        return alert(`As formas de pagamento somam ${fmtReais(soma)}, mas o pedido é ${fmtReais(total)}.`);
      pagos.forEach((p) => comandos.push([
        "INSERT INTO pagamentos (pedido_id, forma, valor, criado_em) VALUES (?,?,?,?)",
        [pid, p.forma, p.valor, itens[0].criado_em]]));
      comandos.push(["UPDATE vendas SET forma_pagamento = 'dividido' WHERE pedido_id = ?", [pid]]);
      // Dividido: o dinheiro do dia da venda está nos pagamentos, o desfeito devolve só o lucro.
      comandos.push(["UPDATE desfeitos SET forma_venda = NULL WHERE pedido_id = ?", [pid]]);
    }
    await window.api.tx(comandos);
    setEditandoForma(null);
    carregar();
  };

  // --- tela de fechamento do pedido -----------------------------------------

  if (fechando) {
    const maoDeObra = parseReais(fechando.maoDeObra) || 0;
    const bruto = totalCarrinho + maoDeObra;
    const desconto = calcDesconto(fechando.desc, bruto);
    // Quanto ainda falta dividir entre as formas: >0 falta, <0 passou do total.
    const falta = bruto - desconto - (fechando.pagos || []).reduce((s, p) => s + (parseReais(p.valor) || 0), 0);
    const mudarPago = (i, campo, valor) =>
      setFechando({ ...fechando, pagos: fechando.pagos.map((p, j) => (j === i ? { ...p, [campo]: valor } : p)) });
    return (
      <div style={{ maxWidth: 520 }}>
        <h2 style={{ marginTop: 0 }}>Confirmar venda</h2>
        <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, marginBottom: 16 }}>
          {carrinho.map((it) => (
            <div key={it.peca.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 16 }}>
              <span>{it.qtd}x {it.peca.nome} {it.peca.modelo}</span>
              <strong>{fmtReais(subtotal(it))}</strong>
            </div>
          ))}
          {maoDeObraOn && maoDeObra > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 16, color: "#64748b" }}>
              <span>Mão de obra</span>
              <strong>{fmtReais(maoDeObra)}</strong>
            </div>
          )}
        </div>
        <label style={{ display: "block", marginBottom: 12 }}>
          <div style={{ fontWeight: "bold", marginBottom: 4 }}>Cliente (opcional)</div>
          {/* datalist é a sugestão nativa do próprio input — sem componente de autocomplete */}
          <input style={inp} list="clientes-cadastrados" placeholder="Nome do cliente ou código (C001)"
            value={fechando.cliente} onChange={(e) => setFechando({ ...fechando, cliente: e.target.value })} />
          <datalist id="clientes-cadastrados">
            {clientes.map((c) => <option key={c.id} value={c.nome} label={c.codigo} />)}
          </datalist>
          <div style={{ fontSize: 13, color: "#64748b", marginTop: 4 }}>
            Nome novo vira cadastro automático.
          </div>
        </label>
        {maoDeObraOn && (
          <label style={{ display: "block", marginBottom: 12 }}>
            <div style={{ fontWeight: "bold", marginBottom: 4 }}>Mão de obra (R$, opcional)</div>
            <input style={inp} placeholder="0,00" value={fechando.maoDeObra}
              onChange={(e) => setFechando({ ...fechando, maoDeObra: e.target.value })} />
          </label>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
          <div style={{ fontWeight: "bold" }}>Forma de pagamento</div>
          {/* Entrada em dinheiro e o resto no cartão: começa com a forma escolhida em cima. */}
          {!fechando.pagos && (
            <button style={{ ...btnMini, background: "#e0f2fe", color: "#0369a1", marginLeft: "auto" }}
              onClick={() => setFechando({ ...fechando, pagos: [{ forma: fechando.forma, valor: "" }, { forma: "credito_avista", valor: "" }] })}>
              Dividir em mais de uma forma
            </button>
          )}
        </div>
        {fechando.pagos ? (
          <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12, marginBottom: 16 }}>
            {fechando.pagos.map((p, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8, alignItems: "center" }}>
                <select style={{ ...inp, flex: 1 }} aria-label={`Forma de pagamento ${i + 1}`} value={p.forma}
                  onChange={(e) => mudarPago(i, "forma", e.target.value)}>
                  {Object.entries(FORMAS).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
                </select>
                <input style={{ ...inp, width: 110 }} placeholder="0,00" aria-label={`Valor da forma ${i + 1}`}
                  value={p.valor} onChange={(e) => mudarPago(i, "valor", e.target.value)} />
                {fechando.pagos.length > 2 && (
                  <button aria-label={`Remover forma ${i + 1}`} style={{ border: "none", background: "transparent", cursor: "pointer", color: "#dc2626", fontSize: 18 }}
                    onClick={() => setFechando({ ...fechando, pagos: fechando.pagos.filter((_, j) => j !== i) })}>
                    ✕
                  </button>
                )}
              </div>
            ))}
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button style={{ ...btnMini, background: "#e2e8f0", color: "#334155" }}
                onClick={() => setFechando({ ...fechando, pagos: [...fechando.pagos, { forma: "especie", valor: "" }] })}>
                + outra forma
              </button>
              <button style={{ ...btnMini, background: "#e2e8f0", color: "#334155" }}
                onClick={() => setFechando({ ...fechando, pagos: null })}>
                Pagar numa forma só
              </button>
              {/* o operador tem que ver na hora quanto ainda falta pra fechar o total */}
              <strong style={{ marginLeft: "auto", color: falta === 0 ? "#16a34a" : "#dc2626" }}>
                {falta === 0 ? "confere" : falta > 0 ? `falta ${fmtReais(falta)}` : `passou ${fmtReais(-falta)}`}
              </strong>
            </div>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12 }}>
            {Object.entries(FORMAS).map(([valor, rotulo]) => (
              <button key={valor} onClick={() => setFechando({ ...fechando, forma: valor })}
                style={{ ...btn, background: fechando.forma === valor ? "#38bdf8" : "#e2e8f0", color: fechando.forma === valor ? "#0f172a" : "#334155" }}>
                {rotulo}
              </button>
            ))}
          </div>
        )}
        {desconto > 0 ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, color: "#b45309", fontSize: 17, fontWeight: "bold" }}>
            <span>Desconto: −{fmtReais(desconto)}</span>
            {fechando.desc.pct != null && <span style={{ fontWeight: "normal", color: "#64748b" }}>({fechando.desc.pct}%)</span>}
            <button style={{ ...btnMini, background: "#e2e8f0", color: "#334155" }}
              onClick={() => setFechando({ ...fechando, desc: null, descontoPor: null })}>
              Remover desconto
            </button>
          </div>
        ) : descUI ? (
          <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 10, padding: 12, marginBottom: 12 }}>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              {[["pct", "Porcentagem"], ["final", "Valor final"]].map(([modo, rotulo]) => (
                <button key={modo} onClick={() => setDescUI({ ...descUI, modo, valor: "" })}
                  style={{ ...btnMini, background: descUI.modo === modo ? "#38bdf8" : "#e2e8f0", color: descUI.modo === modo ? "#0f172a" : "#334155" }}>
                  {rotulo}
                </button>
              ))}
            </div>
            <input style={{ ...inp, marginBottom: 8 }} autoFocus
              aria-label={descUI.modo === "pct" ? "Porcentagem de desconto" : "Valor final do pedido"}
              placeholder={descUI.modo === "pct" ? "ex.: 10" : `ex.: ${fmtReais(bruto).replace("R$ ", "")}`}
              value={descUI.valor} onChange={(e) => setDescUI({ ...descUI, valor: e.target.value })} />
            {!dono && (
              <input style={{ ...inp, marginBottom: 8 }} type="password" inputMode="numeric" maxLength={4}
                aria-label="PIN de permissão" placeholder="PIN de permissão do administrador"
                value={descUI.pin} onChange={(e) => setDescUI({ ...descUI, pin: e.target.value.replace(/\D/g, "") })} />
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <button style={{ ...btn, background: "#22c55e", color: "white", flex: 1 }} onClick={() => aplicarDesconto(bruto)}>
                Aplicar
              </button>
              <button style={{ ...btn, background: "#e2e8f0" }} onClick={() => setDescUI(null)}>Cancelar</button>
            </div>
          </div>
        ) : (
          <button style={{ ...btnMini, background: "#fef3c7", color: "#b45309", marginBottom: 12 }}
            onClick={() => setDescUI({ modo: "pct", valor: "", pin: "" })}>
            Aplicar desconto
          </button>
        )}
        <div style={{ fontSize: 22, fontWeight: "bold", marginBottom: 16 }}>Total: {fmtReais(bruto - desconto)}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={{ ...btn, background: "#22c55e", color: "white", flex: 1, fontSize: 20 }} onClick={finalizar}>
            Confirmar venda
          </button>
          <button style={{ ...btn, background: "#e2e8f0" }} onClick={() => setFechando(null)}>Voltar</button>
          <button style={{ ...btn, background: "#fee2e2", color: "#dc2626" }}
            onClick={() => { setFechando(null); setDescUI(null); setCarrinho([]); }}>
            Cancelar venda
          </button>
        </div>
      </div>
    );
  }

  // --- lista de produtos + carrinho + vendas ---------------------------------

  const filtro = busca.trim().toLowerCase();
  const visiveis = filtro
    ? pecas.filter((p) => `${p.codigo} ${p.codigo_barras} ${p.nome} ${p.modelo}`.toLowerCase().includes(filtro))
    : pecas;

  // A pistola é um teclado: digita o código no campo e manda Enter. No Enter o
  // produto vai direto pro carrinho — bipou, entrou, campo limpo pro próximo.
  // Casamento exato (barras ou código interno) ou, se o filtro deixou um produto
  // só na tela, esse mesmo. Nada disso: não faz nada, a lista já mostra o vazio.
  // ponytail: depende do sufixo Enter, padrão de fábrica das pistolas. Medir o
  // tempo entre teclas pra "adivinhar" a pistola erra em máquina lenta.
  const bipar = () => {
    if (!filtro) return;
    const achada =
      pecas.find((p) => (p.codigo_barras || "").toLowerCase() === filtro || p.codigo.toLowerCase() === filtro) ||
      (visiveis.length === 1 ? visiveis[0] : null);
    if (!achada) return;
    adicionar(achada);
    setBusca("");
  };

  const trocasPorVenda = {};
  trocasVenda.forEach((t) => (trocasPorVenda[t.venda_id] ||= []).push(t));

  // Filtra o PEDIDO inteiro, não o item: casando item a item, um carrinho de 3
  // peças apareceria pela metade e o total da linha ficaria errado.
  const alvo = buscaVenda.trim().toLowerCase();
  const pedidos = agruparPedidos(vendasHoje).filter(([, itens]) =>
    (!soNaoPagos || !itens[0].pago) &&
    (!alvo || itens.some((v) => `${v.cliente} ${v.nome} ${v.modelo} ${v.codigo || ""}`.toLowerCase().includes(alvo))));

  const alternar = (pid) => {
    const s = new Set(abertos);
    s.has(pid) ? s.delete(pid) : s.add(pid);
    setAbertos(s);
  };

  // Passo 24: troca é rotina de balcão — o colaborador também troca e desfaz.
  const acoesTroca = (v) => (
    <button style={{ ...btnMini, background: "#fef3c7", color: "#b45309", marginRight: 6 }}
      onClick={() => aoTrocar({ venda_id: v.id, peca_id: v.peca_id, nome: v.nome, modelo: v.modelo, preco_compra: v.preco_compra, preco_venda: v.preco_venda })}>
      Trocar
    </button>
  );

  // Passo 29. Item com troca/estorno não desfaz: o dinheiro dele já passou pelo
  // caixa por outro caminho. Pedido de 1 item com 1 unidade usa o Desfazer do
  // pedido — a não ser que já tenha tido item desfeito (aí é só por item).
  const podeDesfazerItem = (v, itens, pid) =>
    !(trocasPorVenda[v.id] || []).length &&
    (itens.length > 1 || v.quantidade > 1 || !!desfeitosPorPedido[pid]);

  const botaoDesfazerItem = (v) => (
    <button style={{ ...btnMini, background: "#fee2e2", color: "#dc2626" }}
      onClick={() => setDesfazendo({ id: v.id, qtd: String(v.quantidade) })}>
      Desfazer item
    </button>
  );

  // Linha que abre embaixo do item: quantas unidades e quanto volta no Pix.
  const painelDesfazer = (v, itens, pid) => {
    if (desfazendo?.id !== v.id) return null;
    const n = Number(desfazendo.qtd);
    const valido = Number.isInteger(n) && n >= 1 && n <= v.quantidade;
    const { valor } = valido ? calcDesfazerItem(itens, v.id, n) : { valor: 0 };
    return (
      <tr id={`desfazer-${v.id}`} style={{ background: "#fef2f2", borderBottom: "1px solid #e2e8f0" }}>
        <td />
        <td colSpan={4} style={{ padding: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <strong>Desfazer {v.nome} {v.modelo}</strong>
            {v.quantidade > 1 && (
              <label>
                Quantas?{" "}
                <input type="number" min={1} max={v.quantidade} value={desfazendo.qtd} aria-label="Quantas desfazer"
                  onChange={(e) => setDesfazendo({ ...desfazendo, qtd: e.target.value })}
                  style={{ ...inp, width: 70, padding: 6, display: "inline-block" }} /> de {v.quantidade}
              </label>
            )}
            <span style={{ fontSize: 17 }}>
              Devolver ao cliente: <strong style={{ color: "#dc2626" }}>{valido ? fmtReais(valor) : "—"} no Pix</strong>
            </span>
            <button style={{ ...btnMini, background: "#dc2626", color: "white" }} disabled={!valido}
              onClick={() => desfazerItem(v.id, n)}>
              Confirmar
            </button>
            <button style={{ ...btnMini, background: "#e2e8f0", color: "#334155" }} onClick={() => setDesfazendo(null)}>
              Cancelar
            </button>
          </div>
          {notasPorPedido[pid] && (
            <div style={{ fontSize: 13, color: "#b45309", marginTop: 6 }}>
              A nota deste pedido já foi emitida e não muda: reimprimir sai com os itens e o valor da época.
            </div>
          )}
        </td>
      </tr>
    );
  };

  // A forma é um botão: tem que parecer clicável. Um clique abre (ou fecha) o
  // painel de troca de forma logo abaixo; não abre/fecha o pedido junto.
  const celulaForma = (pid, itens) => {
    const aberto = editandoForma?.pid === pid;
    return (
      <td style={{ padding: 8 }}>
        <button title="Alterar a forma de pagamento"
          onClick={(e) => { e.stopPropagation(); aberto ? setEditandoForma(null) : abrirForma(pid, itens); }}
          style={{ ...btnMini, fontWeight: "normal", padding: "4px 10px", background: aberto ? "#e0f2fe" : "white",
                   color: "#0369a1", border: "1px solid #7dd3fc", whiteSpace: "nowrap" }}>
          {rotuloForma(itens[0].forma_pagamento, pagosPorPedido[pid])} ✎
        </button>
      </td>
    );
  };

  // Fica à direita do Desfazer. Verde = pago (padrão), vermelho = falta cobrar.
  // Só o botão é verde: a linha do pedido pago fica sem cor nenhuma.
  const botaoPago = (pid, itens) => {
    const pago = !!itens[0].pago;
    return (
      <button style={{ ...btnMini, marginLeft: 6, background: pago ? "#dcfce7" : "#dc2626", color: pago ? "#15803d" : "white" }}
        title={pago ? "Clique para marcar como NÃO pago" : "Clique para marcar como pago"}
        onClick={(e) => { e.stopPropagation(); alternarPago(pid, pago); }}>
        {pago ? "Pago" : "Não pago"}
      </button>
    );
  };

  const painelForma = (pid, itens) => {
    if (editandoForma?.pid !== pid) return null;
    const { sel, valores } = editandoForma;
    const total = totalNaVenda(pid, itens);
    const falta = total - sel.reduce((s, f) => s + (parseReais(valores[f] || "") || 0), 0);
    const alternarForma = (f) =>
      setEditandoForma({ ...editandoForma, sel: sel.includes(f) ? sel.filter((x) => x !== f) : [...sel, f] });
    return (
      <tr id={`forma-${pid}`} style={{ background: "#f0f9ff", borderBottom: "1px solid #e2e8f0" }}>
        <td />
        <td colSpan={4} style={{ padding: 10 }}>
          <div style={{ fontWeight: "bold", marginBottom: 8 }}>
            Forma de pagamento <span style={{ fontWeight: "normal", color: "#64748b" }}>(pode marcar mais de uma)</span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
            {Object.entries(FORMAS).map(([f, rotulo]) => (
              <button key={f} onClick={() => alternarForma(f)}
                style={{ ...btnMini, background: sel.includes(f) ? "#38bdf8" : "#e2e8f0", color: sel.includes(f) ? "#0f172a" : "#334155" }}>
                {sel.includes(f) ? "✓ " : ""}{rotulo}
              </button>
            ))}
          </div>
          {sel.length > 1 && (
            <div style={{ marginBottom: 8 }}>
              {sel.map((f) => (
                <div key={f} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <span style={{ width: 140 }}>{FORMAS[f]}</span>
                  <input style={{ ...inp, width: 110, padding: 6 }} placeholder="0,00" aria-label={`Valor em ${FORMAS[f]}`}
                    value={valores[f] || ""} onChange={(e) => setEditandoForma({ ...editandoForma, valores: { ...valores, [f]: e.target.value } })} />
                </div>
              ))}
              <strong style={{ color: falta === 0 ? "#16a34a" : "#dc2626" }}>
                Pedido: {fmtReais(total)} — {falta === 0 ? "confere" : falta > 0 ? `falta ${fmtReais(falta)}` : `passou ${fmtReais(-falta)}`}
              </strong>
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button style={{ ...btnMini, background: "#22c55e", color: "white" }} onClick={() => salvarForma(pid, itens)}>Salvar</button>
            <button style={{ ...btnMini, background: "#e2e8f0", color: "#334155" }} onClick={() => setEditandoForma(null)}>Cancelar</button>
          </div>
        </td>
      </tr>
    );
  };

  const linhasDesfeitos = (pid) =>
    (desfeitosPorPedido[pid] || []).map((d) => (
      <tr key={`d${d.id}`} style={{ background: "#fef2f2", borderBottom: "1px solid #e2e8f0" }}>
        <td style={{ padding: 8, color: "#64748b" }}>{quandoBR(d.criado_em)}</td>
        <td style={{ padding: 8 }} colSpan={4}>
          ↳ <strong style={{ color: "#dc2626" }}>desfeito</strong>: {d.quantidade}x {d.nome} {d.modelo} —{" "}
          {fmtReais(d.valor)} devolvido no Pix{d.quem ? ` (${d.quem})` : ""}
        </td>
      </tr>
    ));

  const linhasTroca = (v) => {
    const cadeia = trocasPorVenda[v.id] || [];
    return cadeia.map((t, i) => {
      const ultima = i === cadeia.length - 1;
      return (
        <tr key={`t${t.id}`} style={{ borderBottom: ultima ? "1px solid #e2e8f0" : "none", background: "#fffbeb" }}>
          <td style={{ padding: 8, color: "#64748b" }}>{quandoBR(t.recebido_em)}</td>
          <td style={{ padding: 8 }} colSpan={2}>
            {t.estorno > 0 ? (
              <>↳ <strong style={{ color: "#dc2626" }}>estornado {fmtReais(t.estorno)}</strong> em {FORMAS[t.forma_pagamento] || t.forma_pagamento}</>
            ) : (
              <>
                ↳ trocado por 1x <strong>{t.nova_nome} {t.nova_modelo}</strong>
                {/* onde o dinheiro da diferença entrou/saiu — o fechamento conta ele */}
                {!!t.diferenca && (
                  <span style={{ color: t.diferenca > 0 ? "#16a34a" : "#dc2626", fontWeight: "bold" }}>
                    {" "}({t.diferenca > 0 ? "+" : "−"}{fmtReais(Math.abs(t.diferenca))} em {FORMAS[t.forma_pagamento] || t.forma_pagamento})
                  </span>
                )}
              </>
            )}
          </td>
          <td style={{ padding: 8, color: "#b45309" }}>
            {t.estorno > 0 ? "estorno" : t.defeituosa ? "troca" : "devolveu boa"}
          </td>
          <td style={{ padding: 8, textAlign: "right", whiteSpace: "nowrap" }}>
            {t.lote_id ? (
              <span style={{ color: "#64748b", fontSize: 14 }}>no lote #{t.lote_id}</span>
            ) : ultima ? (
              <>
                <button style={{ ...btnMini, background: "#fef3c7", color: "#b45309", marginRight: 6 }}
                  onClick={() => aoTrocar({ venda_id: t.venda_id, peca_id: t.nova_peca_id, nome: t.nova_nome, modelo: t.nova_modelo, preco_compra: t.nova_compra, preco_venda: t.nova_preco })}>
                  Trocar
                </button>
                <button style={{ ...btnMini, background: "#fee2e2", color: "#dc2626" }} onClick={() => desfazerTroca(t)}>
                  Desfazer
                </button>
              </>
            ) : (
              <span style={{ color: "#b45309", fontSize: 14, fontWeight: "bold" }}>trocada ↓</span>
            )}
          </td>
        </tr>
      );
    });
  };

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <input style={{ ...inp, marginBottom: 16 }} autoFocus
        placeholder="Bipe o código de barras ou busque por código, nome ou modelo…"
        value={busca} onChange={(e) => setBusca(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && bipar()} />

      <div style={{ flex: "6 1 0", display: "flex", gap: 16, minHeight: 0 }}>
        <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 16 }}>
            <tbody>
              {visiveis.map((p) => {
                const noCarrinho = carrinho.find((x) => x.peca.id === p.id);
                return (
                  <tr key={p.id} style={{ borderBottom: "1px solid #e2e8f0", background: noCarrinho ? "#f0fdf4" : undefined }}>
                    <td style={{ padding: 8, color: "#64748b", fontFamily: "monospace", whiteSpace: "nowrap" }}>{p.codigo}</td>
                    <td style={{ padding: 8, fontWeight: "bold" }}>{p.nome} {p.modelo}</td>
                    <td style={{ padding: 8 }}>qtd: {p.quantidade}</td>
                    <td style={{ padding: 8 }}>{fmtReais(p.preco_venda)}</td>
                    <td style={{ padding: 8, textAlign: "right" }}>
                      <button
                        disabled={p.quantidade < 1}
                        onClick={() => adicionar(p)}
                        style={{ ...btn, background: p.quantidade < 1 ? "#e2e8f0" : "#22c55e", color: p.quantidade < 1 ? "#94a3b8" : "white", cursor: p.quantidade < 1 ? "not-allowed" : "pointer" }}>
                        + Adicionar
                      </button>
                    </td>
                  </tr>
                );
              })}
              {visiveis.length === 0 && (
                <tr><td style={{ padding: 24, color: "#64748b" }}>Nenhuma peça {filtro ? "encontrada" : "cadastrada"}.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {carrinho.length > 0 && (
          <div style={{ width: 340, display: "flex", flexDirection: "column", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12 }}>
            <h3 style={{ margin: "0 0 8px" }}>Carrinho ({carrinho.length})</h3>
            <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
              {carrinho.map((it) => (
                <div key={it.peca.id} style={{ borderBottom: "1px solid #e2e8f0", padding: "8px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 15 }}>{it.peca.nome} {it.peca.modelo}</strong>
                    <button aria-label={`Remover ${it.peca.nome} ${it.peca.modelo}`.trim()}
                      onClick={() => removerItem(it.peca.id)}
                      style={{ border: "none", background: "transparent", cursor: "pointer", color: "#dc2626", fontSize: 18 }}>
                      ✕
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
                    <input type="number" min={1} max={it.peca.quantidade} value={it.qtd}
                      aria-label={`Quantidade de ${it.peca.nome} ${it.peca.modelo}`.trim()}
                      onChange={(e) => mudarItem(it.peca.id, "qtd", e.target.value)}
                      style={{ ...inp, width: 64, padding: 6, fontSize: 15 }} />
                    <span style={{ color: "#64748b" }}>×</span>
                    <input value={it.preco} readOnly={!dono}
                      aria-label={`Preço de ${it.peca.nome} ${it.peca.modelo}`.trim()}
                      onChange={(e) => mudarItem(it.peca.id, "preco", e.target.value)}
                      style={{ ...inp, width: 90, padding: 6, fontSize: 15, ...(dono ? {} : { background: "#f1f5f9", color: "#64748b" }) }} />
                    <strong style={{ marginLeft: "auto", fontSize: 15 }}>{fmtReais(subtotal(it))}</strong>
                  </div>
                  <div style={{ fontSize: 13, color: "#64748b" }}>disponível: {it.peca.quantidade}</div>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 20, fontWeight: "bold", margin: "12px 0" }}>Total: {fmtReais(totalCarrinho)}</div>
            <button style={{ ...btn, background: "#22c55e", color: "white", fontSize: 18 }}
              onClick={() => { setFechando({ maoDeObra: "", forma: "especie", cliente: "", desc: null, descontoPor: null, pagos: null }); setDescUI(null); }}>
              Finalizar venda ({carrinho.length} {carrinho.length === 1 ? "item" : "itens"})
            </button>
            <button style={{ ...btn, background: "transparent", color: "#64748b", fontSize: 14, marginTop: 4 }}
              onClick={() => setCarrinho([])}>
              Limpar carrinho
            </button>
          </div>
        )}
      </div>

      <div style={{ flex: "4 1 0", overflow: "auto", minHeight: 0, borderTop: "2px solid #cbd5e1", marginTop: 12 }}>
        <h3 style={{ margin: "12px 0 8px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {fSel === "tudo" ? "Todas as vendas" : `Vendas ${sufixoTitulo(fSel)}`}
          <FiltroData sel={fSel} de={fDe} ate={fAte} aoEscolher={(chave, d, a) => setFiltroData([chave, d, a])} />
          {/* Achar a venda pra trocar sem rolar a lista: é a dor do balcão. */}
          <input value={buscaVenda} onChange={(e) => setBuscaVenda(e.target.value)}
            placeholder="🔍 Cliente ou produto…" aria-label="Buscar venda por cliente ou produto"
            style={{ ...inp, width: 220, padding: 8, fontSize: 15, fontWeight: "normal" }} />
          {/* Fim do dia: a lista de quem ainda falta cobrar. */}
          <button onClick={() => setSoNaoPagos(!soNaoPagos)}
            style={{ ...btnMini, fontWeight: "bold", background: soNaoPagos ? "#dc2626" : "#e2e8f0", color: soNaoPagos ? "white" : "#334155" }}>
            {soNaoPagos ? "✓ Só não pagos" : "Só não pagos"}
          </button>
        </h3>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 15 }}>
          <tbody>
            {pedidos.map(([pid, itens]) => {
              const total = totalPedido(itens);
              const desconto = descontoPedido(itens);
              const temTroca = itens.some((v) => (trocasPorVenda[v.id] || []).length > 0);
              // Não pago: a linha inteira fica avermelhada, pra saltar aos olhos na lista.
              const naoPago = !itens[0].pago;
              const fundo = flashId === pid ? "#86efac" : naoPago ? "rgba(239, 68, 68, 0.12)" : temTroca ? "#fffbeb" : undefined;
              const botaoNota = notaOn && (
                <button style={{ ...btnMini, background: "#e0f2fe", color: "#0369a1", marginRight: 6 }}
                  onClick={() => notaClick(pid, itens)}>
                  🧾 {notasPorPedido[pid] ? "Reimprimir" : "Nota"}
                </button>
              );
              const temDesfeito = !!desfeitosPorPedido[pid];
              const botaoDesfazer = !temTroca && !temDesfeito && (
                <button style={{ ...btnMini, background: "#fee2e2", color: "#dc2626" }} onClick={() => desfazer(itens)}>
                  Desfazer
                </button>
              );

              // Pedido de 1 item continua numa linha só — é o caso comum no balcão.
              if (itens.length === 1) {
                const v = itens[0];
                const trocada = (trocasPorVenda[v.id] || []).length > 0;
                return (
                  <React.Fragment key={pid}>
                    <tr id={`pedido-${pid}`} style={{ borderBottom: trocada ? "none" : "1px solid #e2e8f0", transition: "background .8s", background: fundo }}>
                      <td style={{ padding: 8, color: "#64748b" }}>{quandoBR(v.criado_em)}</td>
                      <td style={{ padding: 8 }}>
                        {v.quantidade}x {v.nome} {v.modelo}
                        {v.cliente && <span style={{ color: "#64748b" }}> — {v.cliente}</span>}
                        {desconto > 0 && tagDesconto(desconto)}
                      </td>
                      <td style={{ padding: 8, fontWeight: "bold" }}>{fmtReais(total)}</td>
                      {celulaForma(pid, itens)}
                      <td style={{ padding: 8, textAlign: "right", whiteSpace: "nowrap" }}>
                        {botaoNota}
                        {trocada ? <span style={{ color: "#b45309", fontSize: 14, fontWeight: "bold" }}>trocada ↓</span>
                          : <>{acoesTroca(v)}{podeDesfazerItem(v, itens, pid) && <span style={{ marginRight: 6 }}>{botaoDesfazerItem(v)}</span>}{botaoDesfazer}</>}
                        {botaoPago(pid, itens)}
                      </td>
                    </tr>
                    {painelForma(pid, itens)}
                    {painelDesfazer(v, itens, pid)}
                    {linhasTroca(v)}
                    {linhasDesfeitos(pid)}
                  </React.Fragment>
                );
              }

              const aberto = abertos.has(pid);
              return (
                <React.Fragment key={pid}>
                  <tr id={`pedido-${pid}`} onClick={() => alternar(pid)} title={aberto ? "Recolher" : "Expandir"}
                    style={{ borderBottom: aberto ? "none" : "1px solid #e2e8f0", cursor: "pointer", transition: "background .8s", background: fundo || "#f1f5f9" }}>
                    <td style={{ padding: 8, color: "#64748b" }}>{quandoBR(itens[0].criado_em)}</td>
                    <td style={{ padding: 8, fontWeight: "bold" }}>
                      {setaPedido(aberto)} Pedido com {itens.length} itens
                      {itens[0].cliente && <span style={{ color: "#64748b", fontWeight: "normal" }}> — {itens[0].cliente}</span>}
                      {desconto > 0 && tagDesconto(desconto)}
                      {temDesfeito && tagDesfeito(desfeitosPorPedido[pid].length)}
                    </td>
                    <td style={{ padding: 8, fontWeight: "bold" }}>{fmtReais(total)}</td>
                    {celulaForma(pid, itens)}
                    {/* os botões não podem abrir/fechar o pedido junto */}
                    <td onClick={(e) => e.stopPropagation()} style={{ padding: 8, textAlign: "right", whiteSpace: "nowrap" }}>
                      {botaoNota}
                      {temTroca ? <span style={{ color: "#b45309", fontSize: 14, fontWeight: "bold" }}>com troca</span> : botaoDesfazer}
                      {botaoPago(pid, itens)}
                    </td>
                  </tr>
                  {painelForma(pid, itens)}
                  {aberto && itens.map((v, i) => {
                    const trocada = (trocasPorVenda[v.id] || []).length > 0;
                    return (
                      <React.Fragment key={v.id}>
                        <tr id={`item-${v.id}`} style={{ borderBottom: i === itens.length - 1 && !trocada ? "1px solid #e2e8f0" : "none", background: fundo }}>
                          <td />
                          <td style={{ padding: "6px 8px", paddingLeft: 24 }}>↳ {v.quantidade}x {v.nome} {v.modelo}</td>
                          <td style={{ padding: "6px 8px" }}>{fmtReais(v.preco_venda * v.quantidade + v.mao_de_obra)}</td>
                          <td />
                          <td style={{ padding: "6px 8px", textAlign: "right", whiteSpace: "nowrap" }}>
                            {trocada ? <span style={{ color: "#b45309", fontSize: 14, fontWeight: "bold" }}>trocada ↓</span>
                              : <>{acoesTroca(v)}{podeDesfazerItem(v, itens, pid) && botaoDesfazerItem(v)}</>}
                          </td>
                        </tr>
                        {painelDesfazer(v, itens, pid)}
                        {linhasTroca(v)}
                      </React.Fragment>
                    );
                  })}
                  {aberto && linhasDesfeitos(pid)}
                </React.Fragment>
              );
            })}
            {pedidos.length === 0 && (
              <tr><td style={{ padding: 16, color: "#64748b" }}>
                {alvo ? `Nenhuma venda com "${buscaVenda.trim()}" no período.`
                  : soNaoPagos ? "Nenhuma venda não paga no período." : "Nenhuma venda no período."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {notaVenda && <NotaModal venda={notaVenda} cfg={cfg} aoFechar={() => { setNotaVenda(null); carregar(); }} />}
    </div>
  );
}
