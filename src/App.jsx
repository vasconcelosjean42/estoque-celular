import React, { useEffect, useState } from "react";
import Estoque, { gerarCodigosFaltantes } from "./telas/Estoque.jsx";
import Venda from "./telas/Venda.jsx";
import Dashboard from "./telas/Dashboard.jsx";
import Config, { lerConfig } from "./telas/Config.jsx";
import Trocas from "./telas/Trocas.jsx";
import Login from "./telas/Login.jsx";
import Fechamento from "./telas/Fechamento.jsx";
import Clientes from "./telas/Clientes.jsx";
import Atualizacao from "./telas/Atualizacao.jsx";

const TELAS = ["Estoque", "Venda", "Dashboard", "Trocas", "Config"];
// Colaborador fecha a gaveta no fim do expediente sem depender do administrador.
// Clientes está aqui porque quem liga pra quem sumiu é ela: o administrador vê a
// mesma lista dentro da Config, onde ela sempre morou.
const TELAS_COLABORADOR = ["Estoque", "Venda", "Clientes", "Fechamento"];

export default function App() {
  const [tela, setTela] = useState("Estoque");
  const [cfg, setCfg] = useState({});
  const [trocaDe, setTrocaDe] = useState(null); // venda levada da aba Venda pra Trocas
  const [usuario, setUsuario] = useState(null);
  const [versao, setVersao] = useState(null); // balcão em versão diferente do principal

  const carregarCfg = () => lerConfig().then(setCfg);

  // Sem o PC principal, quem avisa é a tela de espera do Login. O diálogo de
  // erro por cima dela travava a tela (e a nova tentativa) até alguém clicar OK.
  const semPrincipal = (e) => { if (!/^Sem conexão com o PC principal/.test(e.message)) throw e; };
  const iniciar = () => {
    carregarCfg().catch(semPrincipal);
    gerarCodigosFaltantes().catch(semPrincipal); // produtos cadastrados antes do passo 10
  };
  useEffect(() => {
    // null = as versões bateram de novo: recomeça limpo, pelo login.
    window.api.onVersao?.((v) => (v ? setVersao(v) : location.reload()));
    iniciar();
  }, []);

  const titulo = cfg.titulo || "Estoque Celular";
  useEffect(() => {
    document.title = titulo;
  }, [titulo]);

  if (versao) return <Atualizacao {...versao} />;
  if (!usuario) return <Login aoEntrar={(u) => { setUsuario(u); setTela("Estoque"); }} aoConectar={iniciar} />;
  const dono = usuario.papel === "dono";
  const telas = dono ? TELAS : TELAS_COLABORADOR;

  return (
    <div style={{ fontFamily: "sans-serif", height: "100vh", display: "flex", flexDirection: "column" }}>
      <nav style={{ display: "flex", gap: 8, padding: 12, background: "#1e293b", alignItems: "center" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", color: "white", fontWeight: "bold", fontSize: 18, marginRight: 8 }}>
          {cfg.logo && <img src={cfg.logo} alt="" style={{ height: 36 }} />}
          {titulo}
        </div>
        {telas.map((t) => (
          <button
            key={t}
            onClick={() => setTela(t)}
            style={{
              flex: 1,
              padding: "16px 0",
              fontSize: 20,
              fontWeight: "bold",
              border: "none",
              borderRadius: 8,
              cursor: "pointer",
              background: t === tela ? "#38bdf8" : "#334155",
              color: t === tela ? "#0f172a" : "#e2e8f0",
            }}
          >
            {t}
          </button>
        ))}
        <div style={{ color: "#94a3b8", fontSize: 14, marginLeft: 8, display: "flex", gap: 8, alignItems: "center", whiteSpace: "nowrap" }}>
          {usuario.nome}
          <button onClick={() => setUsuario(null)}
            style={{ padding: "8px 14px", fontSize: 14, fontWeight: "bold", border: "none", borderRadius: 6, cursor: "pointer", background: "#334155", color: "#e2e8f0" }}>
            Sair
          </button>
        </div>
      </nav>
      <main style={{ flex: 1, padding: 24, overflow: "auto" }}>
        {tela === "Estoque" ? <Estoque dono={dono} />
          : tela === "Venda" ? <Venda maoDeObraOn={cfg.mao_de_obra !== "0"} dono={dono} cfg={cfg} usuario={usuario} aoTrocar={(v) => { setTrocaDe(v); setTela("Trocas"); }} />
          : tela === "Fechamento" ? <Fechamento destaque />
          : tela === "Clientes" ? <Clientes dono={dono} />
          : tela === "Dashboard" ? <Dashboard />
          // Colaborador chega aqui só pelo botão Trocar da venda: vê o formulário
          // da troca e volta pra Venda ao terminar, sem a gestão de lotes.
          : tela === "Trocas" ? <Trocas vendaTroca={trocaDe} aoConsumir={() => setTrocaDe(null)} dono={dono} aoSair={() => setTela("Venda")} />
          : tela === "Config" ? <Config aoMudar={carregarCfg} />
          : <h1>{tela}</h1>}
      </main>
    </div>
  );
}
