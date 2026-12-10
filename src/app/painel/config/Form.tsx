"use client";

import { useActionState, useEffect, useRef } from "react";
import { enviarSemApagar } from "@/lib/enviarSemApagar";

type Acao = (anterior: string, f: FormData) => Promise<string>;

/** Formulário que mostra a resposta do servidor (salvo / erro) logo abaixo do botão. */
export default function Form({ action, botao, children, multipart }: { action: Acao; botao: string; children: React.ReactNode; multipart?: boolean }) {
  const [msg, acao, pendente] = useActionState(action, "");
  const ok = /^(Salvo|Logo|Chave|Acesso|\d+ salvo)/.test(msg);
  // "Ligado."/"Desligado." também são sucesso (verde), mas sem limpar o formulário: a caixinha tem que ficar como foi salva
  const verde = ok || /^(Ligado|Desligado)/.test(msg);
  const ref = useRef<HTMLFormElement>(null);
  // deu certo: limpa os campos (ex.: chalé adicionado); deu erro: mantém o que foi digitado
  useEffect(() => { if (ok) ref.current?.reset(); }, [msg, ok]);
  return (
    <form ref={ref} onSubmit={enviarSemApagar(acao)} className="secao" encType={multipart ? "multipart/form-data" : undefined}>
      {children}
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn primary" type="submit" disabled={pendente}>{pendente ? "Salvando…" : botao}</button>
      </div>
      {msg && <p className={verde ? "ok" : "err"} role="status" style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{msg}</p>}
    </form>
  );
}
