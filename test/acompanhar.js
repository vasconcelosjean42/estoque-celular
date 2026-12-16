// O balcão acompanhando a versão do principal, com um updater de mentira.
// Rodar: node test/acompanhar.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { criar } = require("../electron/acompanhar");

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "estoque-acompanhar-"));
  const arquivo = path.join(tmp, "atualizacao.json");
  const novo = (versao) => {
    const t = { feeds: [], buscas: 0, instalou: [], avisos: [] };
    const updater = {
      setFeedURL: (f) => t.feeds.push(f.url),
      checkForUpdates: async () => { t.buscas++; },
      quitAndInstall: (...a) => t.instalou.push(a),
    };
    t.a = criar({ updater, versao, arquivo, empacotado: true, log: () => {}, espera: 5, avisar: (d) => t.avisos.push(d) });
    t.ultimo = () => t.avisos.at(-1);
    return t;
  };
  const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

  let t = novo("1.0.9");
  t.a.principalEm("1.0.9");
  assert.deepStrictEqual([t.avisos.length, t.buscas], [0, 0], "versões iguais: nada acontece");

  t.a.principalEm("1.0.10"); // 10 > 9: comparação de número, não de texto
  t.a.principalEm("1.0.10");
  assert.strictEqual(t.buscas, 1, "perguntar de novo não pode recomeçar o download");
  assert.match(t.feeds[0], /\/v1\.0\.10\/$/, "baixa a versão DO PRINCIPAL, não a última publicada");
  t.a.status({ estado: "baixando", pct: 42 });
  t.a.principalEm("1.0.10");
  assert.strictEqual(t.ultimo().upd.pct, 42, "o andamento não zera");
  t.a.status({ estado: "pronto", versao: "1.0.10" });
  assert.strictEqual(t.ultimo().upd.estado, "instalando");
  await dorme(30);
  assert.deepStrictEqual(t.instalou, [[true, true]], "instala sem clique e reabre");

  // Reabriu na versão velha: a instalação não pegou. Não pode virar laço.
  t = novo("1.0.9");
  t.a.principalEm("1.0.10");
  t.a.status({ estado: "pronto", versao: "1.0.10" });
  await dorme(30);
  assert.strictEqual(t.instalou.length, 0, "segunda vez não reinicia sozinho");
  assert.strictEqual(t.ultimo().upd.estado, "pronto", "fica no botão");
  t.a.principalEm("1.0.11"); // saiu correção: pode tentar de novo
  t.a.status({ estado: "pronto", versao: "1.0.11" });
  await dorme(30);
  assert.strictEqual(t.instalou.length, 1);

  // O principal mudou no meio do download.
  t = novo("1.0.11");
  t.a.principalEm("1.0.12");
  t.a.principalEm("1.0.13");
  t.a.status({ estado: "pronto", versao: "1.0.12" });
  await dorme(30);
  assert.strictEqual(t.instalou.length, 0, "não instala versão que já não é a do principal");
  assert.match(t.feeds.at(-1), /v1\.0\.13/);

  // Balcão na frente: não baixa nada, só avisa; e some quando o principal alcança.
  t = novo("1.0.12");
  t.a.principalEm("1.0.11");
  assert.deepStrictEqual([t.buscas, t.ultimo().atrasado], [0, false]);
  t.a.principalEm("1.0.12");
  assert.strictEqual(t.ultimo(), null);

  // Falhou: não martela, e o botão tenta na hora. Versão esquisita não vira URL.
  t = novo("1.0.11");
  t.a.principalEm("1.0.14");
  t.a.status({ estado: "erro", msg: "x" });
  t.a.principalEm("1.0.14");
  assert.strictEqual(t.buscas, 1);
  t.a.tentar();
  assert.strictEqual(t.buscas, 2);
  t.a.principalEm("9.9.9/../../x");
  assert.strictEqual(t.ultimo().principal, "1.0.14");

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("acompanhar OK — mesma versão do principal, sem clique e sem laço de reinício");
})().catch((e) => { console.error("FALHA:", e.message); process.exit(1); });
