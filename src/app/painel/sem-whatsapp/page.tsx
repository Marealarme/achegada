import type { Metadata } from "next";
import Link from "next/link";
import { sessaoEquipe } from "@/lib/sessao";
import { canalLegivel, dataCurta, noites } from "@/lib/util";
import Cabecalho from "../Cabecalho";
import { BarraLista, ESTILO_FOLHA, ordemValida, ordenar } from "../listaRecepcao";
import { BotaoImprimir, ImprimirAgora } from "../Imprimir";

export const metadata: Metadata = { title: "Sem WhatsApp" };
export const dynamic = "force-dynamic";

type Linha = {
  id: string; titular: string; telefone: string | null; check_in: string; check_out: string; adultos: number; criancas: number;
  origem: string | null; referencia_externa: string | null; ota_referencia: string | null; unidades: { nome: string } | null;
};

/** Telefone que não serve para mandar o link: vazio, curto ou o número genérico que alguns canais mandam (+1111…). */
const semFone = (t: string | null) => { const d = (t ?? "").replace(/\D/g, ""); return d.length < 10 || /^1111/.test(d); };

/** Próximas estadias sem WhatsApp, com o canal, para a recepção pedir o número (ou mandar o link pelo chat do canal). */
export default async function SemWhatsapp({ searchParams }: { searchParams: Promise<{ ordem?: string; imprimir?: string }> }) {
  const sp = await searchParams;
  const ordem = ordemValida(sp.ordem);
  const s = await sessaoEquipe({ exigirAssinatura: true });
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const { data, error } = await s.db.from("reservas")
    .select("id, titular, telefone, check_in, check_out, adultos, criancas, origem, referencia_externa, ota_referencia, unidades(nome)")
    .gte("check_out", hoje).is("cancelada_em", null).is("descartada_em", null).is("checkout_em", null)
    .order("check_in", { ascending: true }).limit(300);
  const lista = ordenar(((data ?? []) as unknown as Linha[]).filter((r) => semFone(r.telefone))
    .map((r) => ({ ...r, chegada: r.check_in, canal: canalLegivel(r.origem) || "~", chale: r.unidades?.nome ?? "~", nome: r.titular })), ordem);
  const numero = (r: Linha) => r.ota_referencia || (r.referencia_externa && !r.referencia_externa.startsWith("PL-") ? r.referencia_externa : "");

  if (sp.imprimir === "1") {
    return (
      <div className="folha">
        <style>{ESTILO_FOLHA}</style>
        <ImprimirAgora />
        <h1>Reservas sem WhatsApp · {s.pousada.nome}</h1>
        <p>Impresso em {new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10).split("-").reverse().join("/")} · {lista.length} reserva(s). Anote o WhatsApp com DDD e lance no card da reserva.</p>
        <div className="no-print" style={{ margin: "8px 0" }}><BotaoImprimir /></div>
        <table>
          <thead><tr><th>Chegada</th><th>Hóspede</th><th>Chalé</th><th>Canal</th><th>Nº da reserva</th><th>WhatsApp (com DDD)</th><th>Lançado</th></tr></thead>
          <tbody>
            {lista.map((r) => (
              <tr key={r.id}>
                <td>{dataCurta(r.check_in)}</td><td>{r.titular}</td><td>{r.unidades?.nome ?? ""}</td><td>{canalLegivel(r.origem)}</td>
                <td>{numero(r)}</td><td className="escrever"></td><td style={{ width: 60 }}>☐</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // resumo por canal
  const porCanal = new Map<string, number>();
  for (const r of lista) { const c = canalLegivel(r.origem) || "Sem canal"; porCanal.set(c, (porCanal.get(c) ?? 0) + 1); }

  return (
    <main className="wrap">
      <Cabecalho s={s} atual="reservas" />
      <div className="desk unica">
        <section className="panel">
          <div className="panel-head">
            <h2>Reservas sem WhatsApp</h2>
            <Link className="btn ghost" href="/painel">← Reservas</Link>
          </div>
          <p className="muted small">
            {error ? "Não foi possível carregar agora." : `${lista.length} estadia(s) a partir de hoje sem número de WhatsApp.`}
            {" "}Airbnb e Booking não mandam o telefone: use “Copiar mensagem” e cole no chat do canal.
          </p>
          <BarraLista base="/painel/sem-whatsapp" ordem={ordem} />
          {porCanal.size > 0 && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0 16px" }}>
              {[...porCanal.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => <span key={c} className="pill link">{c}: {n}</span>)}
            </div>
          )}
          {lista.length === 0 && !error && <p className="muted">Todas as próximas reservas têm WhatsApp.</p>}
          {lista.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table className="nf-tabela">
                <thead><tr><th>Chegada</th><th>Hóspede</th><th>Chalé</th><th>Canal</th><th>Nº da reserva</th><th></th></tr></thead>
                <tbody>
                  {lista.map((r) => (
                    <tr key={r.id}>
                      <td className="mono">{dataCurta(r.check_in)}<span className="muted small"> · {noites(r.check_in, r.check_out)} noite(s)</span></td>
                      <td><b>{r.titular}</b><div className="muted small">{r.adultos + r.criancas} hósp.</div></td>
                      <td>{r.unidades?.nome ?? "—"}</td>
                      <td>{canalLegivel(r.origem) || "—"}</td>
                      <td className="mono small">{numero(r) || "—"}</td>
                      <td><Link className="btn mini" href={`/painel?r=${r.id}`}>Abrir e adicionar</Link></td>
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
