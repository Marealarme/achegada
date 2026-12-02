import type { Metadata } from "next";
import Link from "next/link";
import { sessaoEquipe } from "@/lib/sessao";
import { canalLegivel, dataCurta } from "@/lib/util";
import { linhasNotas } from "@/lib/notas/linhas";
import Cabecalho from "../Cabecalho";

export const metadata: Metadata = { title: "Sem CPF para a nota" };
export const dynamic = "force-dynamic";

/**
 * Reservas do mês (e das próximas 2 semanas) que ainda não têm CPF ou endereço do titular para a nota fiscal.
 * A recepção pede ao hóspede (de preferência na chegada) e completa na ficha. Não mostra CPF nenhum.
 */
export default async function SemCpf() {
  const s = await sessaoEquipe({ exigirAssinatura: true });
  const hojeMs = Date.now() - 3 * 3600e3;
  const hoje = new Date(hojeMs).toISOString().slice(0, 10);
  const de = `${hoje.slice(0, 7)}-01`;
  const ate = new Date(hojeMs + 14 * 864e5).toISOString().slice(0, 10);
  const linhas = await linhasNotas(s.db, s.pousada.id, de, ate);
  // reservas que já têm nota autorizada não entram
  const { data: notas } = await s.db.from("notas_fiscais").select("reserva_id").eq("pousada_id", s.pousada.id).in("status", ["autorizada", "cancelando"]);
  const comNota = new Set((notas ?? []).map((n) => n.reserva_id as string));
  const faltam = linhas
    .filter((l) => !comNota.has(l.reservaId) && l.pendencias.some((p) => p === "sem CPF" || p === "sem endereço"))
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn));

  return (
    <main className="wrap">
      <Cabecalho s={s} atual="reservas" />
      <div className="desk unica">
        <section className="panel">
          <div className="panel-head">
            <h2>Falta CPF para a nota fiscal</h2>
            <Link className="btn ghost" href="/painel">← Reservas</Link>
          </div>
          <p className="muted small">
            {faltam.length} reserva(s) com saída de {dataCurta(de)} a {dataCurta(ate)} sem CPF ou endereço do titular.
            {" "}Peça ao hóspede (o melhor momento é a chegada) e clique em “Completar” para preencher na ficha.
          </p>
          {faltam.length === 0 && <p className="muted">Nenhuma pendência de CPF nesse período.</p>}
          {faltam.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table className="nf-tabela">
                <thead><tr><th>Estadia</th><th>Hóspede</th><th>Chalé</th><th>Canal</th><th>Falta</th><th></th></tr></thead>
                <tbody>
                  {faltam.map((l) => (
                    <tr key={l.reservaId}>
                      <td className="mono">{dataCurta(l.checkIn)} → {dataCurta(l.checkOut)}{l.checkIn <= hoje && l.checkOut >= hoje ? <div className="small"><b>hospedado agora</b></div> : null}</td>
                      <td><b>{l.titular}</b>{l.numeroReserva ? <div className="muted small mono">{l.numeroReserva}</div> : null}</td>
                      <td>{l.chale || "—"}</td>
                      <td>{canalLegivel(l.canal) || "—"}</td>
                      <td>{l.pendencias.filter((p) => p === "sem CPF" || p === "sem endereço").join(" e ").replace(/sem /g, "")}</td>
                      <td><Link className="btn mini" href={`/painel/ficha/${l.reservaId}`}>Completar</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
