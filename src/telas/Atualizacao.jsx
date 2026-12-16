import React from "react";

const btn = { padding: "12px 32px", fontSize: 18, fontWeight: "bold", border: "none", borderRadius: 8, cursor: "pointer" };

// Balcão e PC principal em versões diferentes. Quem decide e baixa é o
// electron/acompanhar.js; aqui só aparece o andamento. Ocupa a tela inteira
// mesmo com alguém logado: o principal recusa tudo até as versões baterem.
export default function Atualizacao({ minha, principal, atrasado, upd }) {
  const estado = upd?.estado;
  const pronto = estado === "pronto"; // só para aqui se a instalação automática já falhou uma vez
  const falhou = estado === "erro" || estado === "atual";
  return (
    <div style={{ fontFamily: "sans-serif", height: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 24, background: "#1e293b", color: "white", padding: 24, boxSizing: "border-box", textAlign: "center", fontSize: 24 }}>
      <h1 style={{ color: "#fbbf24", margin: 0, fontSize: 44, lineHeight: 1.2 }}>
        {atrasado ? "Atualizando este computador" : "Falta atualizar o PC principal"}
      </h1>
      <div style={{ color: "#cbd5e1" }}>
        Este computador está na versão {minha} e o PC principal na {principal}.
      </div>
      {!atrasado ? (
        <div style={{ maxWidth: 820, lineHeight: 1.4 }}>
          No PC principal: Config → Verificar atualização → Instalar e reiniciar. Aqui não precisa fazer nada, o sistema abre sozinho depois.
        </div>
      ) : (
        <>
          <div>
            {estado === "instalando" ? "Instalando… o sistema fecha e abre sozinho. Não desligue o computador."
              : pronto ? "A atualização não instalou sozinha. Clique para instalar:"
              : falhou ? "Não deu para baixar a atualização sozinho."
              : estado === "baixando" ? `Baixando a atualização…${upd.pct != null ? ` ${upd.pct}%` : ""}`
              : "Procurando a atualização…"}
          </div>
          {estado === "baixando" && (
            <div role="progressbar" aria-valuenow={upd.pct ?? 0} aria-valuemin={0} aria-valuemax={100}
              style={{ width: 500, maxWidth: "80vw", height: 22, borderRadius: 11, background: "#334155", overflow: "hidden" }}>
              <div style={{ width: `${upd.pct ?? 0}%`, height: "100%", background: "#22c55e" }} />
            </div>
          )}
          {(pronto || falhou) && (
            <>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center" }}>
                {pronto && <button style={{ ...btn, background: "#22c55e", color: "white" }} onClick={() => window.api.installUpdate()}>Instalar e reiniciar</button>}
                {falhou && <button style={{ ...btn, background: "#22c55e", color: "white" }} onClick={() => window.api.checkUpdate()}>Tentar de novo</button>}
                <button style={{ ...btn, background: "#334155", color: "#e2e8f0" }} onClick={() => window.api.baixarInstalador(principal)}>Baixar pelo navegador</button>
              </div>
              <div style={{ color: "#94a3b8", fontSize: 18, maxWidth: 760 }}>
                Baixou pelo navegador? Feche o sistema e abra o arquivo baixado.
                {upd.msg && <div style={{ fontSize: 14, marginTop: 8 }}>Detalhe técnico: {upd.msg.slice(0, 200)}</div>}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
