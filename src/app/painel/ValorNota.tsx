"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { salvarValorNota, type EstadoValorNota } from "./actions";

/** Valor total (e nº da reserva, quando o card não veio do sistema) para emitir a nota fiscal. */
export default function ValorNota({ reservaId, valor, temNumero }: { reservaId: string; valor: number | null; temNumero: boolean }) {
  const [estado, enviar, pendente] = useActionState<EstadoValorNota, FormData>(salvarValorNota, {});
  const [aberto, setAberto] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (estado.campo) form.current?.querySelector<HTMLInputElement>(`[name="${estado.campo}"]`)?.focus();
    if (estado.ok) setAberto(false);
  }, [estado]);

  if (!aberto)
    return <button className="btn mini ghost" type="button" onClick={() => setAberto(true)}>{valor == null ? "Incluir valor para a nota" : "Corrigir valor"}</button>;

  const inicial = valor == null ? "" : valor.toFixed(2).replace(".", ",");
  return (
    <form ref={form} action={enviar} className="card" style={{ marginTop: 6 }} noValidate>
      <input type="hidden" name="id" value={reservaId} />
      <div className="field">
        <label htmlFor="v_valor">Valor total da estadia (R$)</label>
        <input id="v_valor" name="valor" className="mono" inputMode="decimal" defaultValue={inicial} placeholder="ex.: 2.580,00" />
        {estado.campo === "valor" && <span className="err small" role="alert">{estado.erro}</span>}
      </div>
      {!temNumero && (
        <div className="field">
          <label htmlFor="v_num">Nº da reserva no sistema (opcional)</label>
          <input id="v_num" name="numero" className="mono" placeholder="Se não tiver, o A Chegada cria um" />
          <span className="hint">Se a reserva existe no seu sistema, use o mesmo número para não duplicar na próxima importação.</span>
          {estado.campo === "numero" && <span className="err small" role="alert">{estado.erro}</span>}
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn" type="button" onClick={() => setAberto(false)}>Cancelar</button>
        <button className="btn primary" type="submit" disabled={pendente}>{pendente ? "Salvando…" : "Salvar"}</button>
      </div>
      {estado.erro && !estado.campo && <p className="err small" role="alert">{estado.erro}</p>}
    </form>
  );
}
