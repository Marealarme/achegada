"use client";

import { useEffect } from "react";

/** Abre a janela de impressão do navegador (dali dá para imprimir ou "Salvar como PDF"). */
export function ImprimirAgora() {
  useEffect(() => { const t = setTimeout(() => window.print(), 400); return () => clearTimeout(t); }, []);
  return null;
}

export function BotaoImprimir() {
  return <button className="btn primary no-print" type="button" onClick={() => window.print()}>Imprimir ou salvar PDF</button>;
}
