// O balcão acompanha o PC principal: só o principal é atualizado na mão, e cada
// notebook baixa e instala A VERSÃO DELE sozinho, sem clique. Vale pra 1 ou 10.
//
// O balcão nunca procura atualização por conta própria: passar na frente do
// principal também trava (as versões têm que ser iguais, ver rede.js).
const fs = require("fs");

const RELEASES = "https://github.com/vasconcelosjean42/estoque-celular/releases/download";
const VERSAO = /^\d+\.\d+\.\d+$/; // vem da rede e vira URL
const menor = (a, b) => a.localeCompare(b, undefined, { numeric: true }) < 0;
const instalador = (v) => `${RELEASES}/v${v}/Estoque-Celular-Setup-${v}.exe`;

// avisar(null) = versões iguais; avisar({ minha, principal, atrasado, upd }) = tela de espera.
function criar({ updater, versao, arquivo, empacotado, avisar, log, espera = 3000 }) {
  let principal = null;
  let upd = null;
  let buscouEm = 0;

  const atrasado = () => !!principal && menor(versao, principal);
  const publicar = () => avisar(principal && { minha: versao, principal, atrasado: atrasado(), upd });

  // Instalou e voltou na mesma versão (antivírus barrou, disco cheio): tentar
  // sozinho de novo viraria o notebook reiniciando sem parar. Uma vez por
  // versão; depois disso, só no botão.
  const jaTentou = () => {
    try {
      const t = JSON.parse(fs.readFileSync(arquivo, "utf-8"));
      return t.de === versao && t.para === principal;
    } catch { return false; }
  };

  const buscar = () => {
    buscouEm = Date.now();
    upd = { estado: "checando" };
    if (!updater || !empacotado) return status({ estado: "erro", msg: "Atualização só funciona no app instalado." });
    log("[updater] principal na", principal, "e este PC na", versao, "- baixando a mesma versão");
    updater.setFeedURL({ provider: "generic", url: `${RELEASES}/v${principal}/`, useMultipleRangeRequest: false });
    Promise.resolve(updater.checkForUpdates()).then((r) => r?.downloadPromise).catch((e) => status({ estado: "erro", msg: e.message }));
  };

  function status(novo) {
    if (!atrasado()) return;
    upd = novo;
    if (novo.estado === "pronto") {
      // O principal mudou de versão no meio do download: este já não serve.
      if (novo.versao !== principal) buscar();
      else if (!jaTentou()) {
        try {
          fs.writeFileSync(arquivo, JSON.stringify({ de: versao, para: principal }));
          log("[updater] instalando a", principal, "sozinho, para acompanhar o principal");
          upd = { estado: "instalando" };
          setTimeout(() => updater.quitAndInstall(true, true), espera); // dá tempo de ler a tela
        } catch (e) { log("[updater] não deu para anotar a tentativa, fica no botão:", e.message); }
      }
    }
    publicar();
  }

  // Chamado toda vez que o principal diz em que versão está.
  function principalEm(v) {
    if (!VERSAO.test(v)) return;
    if (v === versao) {
      if (!principal) return;
      principal = upd = null;
      return publicar();
    }
    if (v !== principal && upd?.estado !== "instalando") {
      principal = v;
      upd = null;
    }
    const falhou = upd?.estado === "erro" || upd?.estado === "atual";
    if (atrasado() && (!upd || (falhou && Date.now() - buscouEm > 60 * 1000))) buscar();
    publicar();
  }

  return { principalEm, status, tentar: () => { if (atrasado()) { buscar(); publicar(); } }, trocada: () => !!principal };
}

module.exports = { criar, instalador, VERSAO };
