// Passo 27 — a camada de rede sem Electron: o servidor do PC principal e o
// terminal falando com ele. Roda em node puro (rede.js só usa fs/http/os/crypto).
//
// Rodar: node test/rede.js
const assert = require("assert");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const rede = require("../electron/rede");

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "estoque-rede-"));
  const app = (versao) => ({ getPath: () => tmp, getVersion: () => versao });

  assert.strictEqual(rede.ler(app("1.0.0")).modo, "sozinho",
    "sem rede.json a instalação continua como sempre foi, sem abrir porta");

  const cfg = rede.salvar({ modo: "servidor", porta: 5399 });
  assert.match(cfg.token, /^[0-9A-F]{8}$/, "token curto o bastante pra digitar à mão");
  assert.strictEqual(rede.salvar({ modo: "servidor" }).token, cfg.token, "token não pode trocar sozinho");

  const feitos = [];
  const banco = {
    executar: (sql, params) => { feitos.push(["db", sql, params]); return [{ ok: 1 }]; },
    transacao: (comandos) => { feitos.push(["tx", comandos]); return comandos.map(() => ({ changes: 1 })); },
  };
  const servidor = rede.servir(banco, cfg, "1.0.0");
  await new Promise((r) => servidor.once("listening", r));
  const url = `http://127.0.0.1:${cfg.porta}`;

  assert.deepStrictEqual(
    await rede.requisitar(url, cfg.token, "/db", { sql: "SELECT 1", params: [7] }), [{ ok: 1 }],
    "a query do terminal chega no banco do principal e a resposta volta");
  assert.deepStrictEqual(feitos.at(-1), ["db", "SELECT 1", [7]]);

  await rede.requisitar(url, cfg.token, "/db-tx", { comandos: [["UPDATE x", [1]], ["INSERT y", []]] });
  assert.strictEqual(feitos.at(-1)[1].length, 2, "a venda inteira vai numa transação só");

  await assert.rejects(() => rede.requisitar(url, "ERRADO12", "/db", { sql: "SELECT 1" }),
    /token deste PC não confere/, "token errado não pode virar erro genérico");

  // O terminal atualizou antes do principal: recusa antes de mandar SQL que o
  // outro lado ainda não entende.
  rede.ler(app("1.0.1"));
  await assert.rejects(() => rede.requisitar(url, cfg.token, "/db", { sql: "SELECT 1" }),
    /versão 1\.0\.1 e o principal na 1\.0\.0/, "versões diferentes têm que parar aqui");

  // O balcão descobre a versão do principal mesmo estando em outra.
  rede.salvar({ url });
  assert.strictEqual(await rede.versaoDoPrincipal(), "1.0.0");

  // Erro do SQLite atravessa a rede com a mensagem original.
  rede.ler(app("1.0.0"));
  banco.executar = () => { throw new Error("no such column: fulano"); };
  await assert.rejects(() => rede.requisitar(url, cfg.token, "/db", { sql: "SELECT fulano" }),
    /no such column: fulano/);

  // O balcão sumir no meio de um pedido é rotina na loja (wifi oscilando, app
  // fechado durante a venda). A conexão aqui é cortada com o corpo pela metade
  // — o content-length mente — e o que se cobra é o servidor continuar de pé
  // para o próximo pedido. Passa hoje mesmo sem os ouvintes de erro, porque o
  // Node trata o aborto por dentro; fica travando a propriedade para quando
  // alguém mexer neste handler achando que pode responder de qualquer jeito.
  banco.executar = (sql, params) => { feitos.push(["db", sql, params]); return [{ ok: 1 }]; };
  await new Promise((pronto) => {
    const socket = net.connect(cfg.porta, "127.0.0.1", () => {
      socket.write(
        `POST /db HTTP/1.1\r\nHost: x\r\nx-token: ${cfg.token}\r\nx-versao: 1.0.0\r\n` +
        `content-type: application/json\r\ncontent-length: 200\r\n\r\n{"sql":"SELECT 1"`
      );
      setTimeout(() => { socket.destroy(); pronto(); }, 50);
    });
    socket.on("error", pronto);
  });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepStrictEqual(
    await rede.requisitar(url, cfg.token, "/db", { sql: "SELECT 1", params: [] }), [{ ok: 1 }],
    "conexão cortada no meio não pode derrubar o PC principal");

  servidor.close();
  await assert.rejects(() => rede.requisitar(url, cfg.token, "/db", { sql: "SELECT 1" }),
    /Sem conexão com o PC principal/, "principal desligado precisa de mensagem que o leigo entende");

  // Botão "liberar no Firewall": o que importa é o .bat que vai rodar como
  // administrador. Aqui ele é lido em vez de executado — não dá pra abrir UAC no teste.
  if (process.platform === "win32") {
    const appTmp = { getPath: () => tmp, getVersion: () => "1.0.0" };
    let script;
    const ok = await rede.liberarFirewall(appTmp, (bat) => {
      script = fs.readFileSync(bat, "latin1");
      return { ok: true };
    });
    assert.strictEqual(ok.porta, cfg.porta, "libera a porta que este PC está servindo");
    assert.match(script, /delete rule name=all dir=in program=/, "o bloqueio antigo tem que sair antes");
    assert.match(script, new RegExp(`add rule .*localport=${cfg.porta} remoteip=LocalSubnet`),
      "só a rede da loja entra, mesmo que o Windows tenha marcado a rede como pública");

    const cancelado = await rede.liberarFirewall(appTmp, () => ({ erro: "The operation was canceled by the user." }));
    assert.match(cancelado.erro, /responda Sim/, "UAC recusado tem que virar instrução, não erro do Windows");
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("rede OK — servidor, token, versão e queda do principal");
})();
