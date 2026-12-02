import Link from "next/link";

export type Ordem = "data" | "canal" | "chale" | "nome";
export const ordemValida = (o?: string): Ordem => (o === "canal" || o === "chale" || o === "nome" ? o : "data");

/** Ordena as linhas: data de chegada; canal, chalé ou nome (empate: data). */
export function ordenar<T extends { chegada: string; canal: string; chale: string; nome: string }>(lista: T[], ordem: Ordem): T[] {
  const chave = (x: T) => (ordem === "canal" ? x.canal : ordem === "chale" ? x.chale : ordem === "nome" ? x.nome : "");
  return [...lista].sort((a, b) => chave(a).localeCompare(chave(b), "pt-BR") || a.chegada.localeCompare(b.chegada));
}

/** Botões "Ordenar por" + "Imprimir / PDF" (abre a versão para papel). */
export function BarraLista({ base, ordem }: { base: string; ordem: Ordem }) {
  const op: [Ordem, string][] = [["data", "Data"], ["canal", "Canal"], ["chale", "Chalé"], ["nome", "Nome"]];
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "8px 0 12px" }}>
      <span className="muted small">Ordenar por</span>
      {op.map(([k, t]) => <Link key={k} className={`btn mini${ordem === k ? " primary" : ""}`} href={`${base}?ordem=${k}`}>{t}</Link>)}
      <span style={{ flex: 1 }} />
      <Link className="btn mini" href={`${base}?ordem=${ordem}&imprimir=1`} target="_blank">Imprimir / PDF para a recepção</Link>
    </div>
  );
}

/** Estilo da folha impressa: só a tabela, com espaço para escrever. */
export const ESTILO_FOLHA = `
  body { background: #fff; }
  .folha { max-width: 1000px; margin: 24px auto; padding: 0 16px; font-size: 13px; color: #16302D; }
  .folha h1 { font-size: 20px; margin: 0 0 4px; }
  .folha table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  .folha th, .folha td { border: 1px solid #9FB3AF; padding: 6px 8px; text-align: left; vertical-align: top; }
  .folha th { background: #E4EBE9; font-size: 12px; }
  .folha td.escrever { height: 34px; min-width: 160px; }
  @media print { .no-print { display: none !important; } .folha { margin: 0; max-width: none; } @page { margin: 12mm; } tr { break-inside: avoid; } }
`;
