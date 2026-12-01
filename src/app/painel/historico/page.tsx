import type { Metadata } from "next";
import Link from "next/link";
import { podeConfigurar, sessaoEquipe } from "@/lib/sessao";
import { cpfMascarado, dataCurta, noites } from "@/lib/util";
import Cabecalho from "../Cabecalho";
import BotaoAcao from "../BotaoAcao";
import { reenviarFnrh } from "../actions";

export const metadata: Metadata = { title: "Histórico" };
export const dynamic = "force-dynamic";

type Hospede = { nome: string | null; cpf: string | null; cidade: string | null; uf: string | null };
type Estadia = {
  id: string; titular: string; check_in: string; check_out: string; adultos: number; criancas: number; origem: string | null;
  cancelada_em: string | null; descartada_em?: string | null; checkin_em: string | null; checkout_em: string | null; fnrh_status: string | null; fnrh_erro?: string | null; fnrh_reserva_id?: string | null;
  unidades: { nome: string } | null;
  hospedes_reserva: { papel: string; hospedes: Hospede | null }[];
};

const CAMPOS = "id, titular, check_in, check_out, adultos, criancas, origem, cancelada_em, descartada_em, checkin_em, checkout_em, fnrh_status, fnrh_erro, fnrh_reserva_id, unidades(nome), hospedes_reserva(papel, hospedes(nome, cpf, cidade, uf))";
const ano = (iso: string) => iso.slice(0, 4);

/** Ficha com problema no governo: erro de envio, ou aviso que pede ação (não conta o aviso comum de pré-check-in pendente). */
function temErroFnrh(r: { fnrh_status: string | null; fnrh_erro?: string | null; cancelada_em: string | null; descartada_em?: string | null }) {
  if (r.cancelada_em || r.descartada_em) return false;
  if (r.fnrh_status === "erro") return true;
  const e = r.fnrh_erro ?? "";
  return !!e && !/^Aviso: enviada como pré-check-in pendente/i.test(e) && !/^Ficha cancelada no governo/i.test(e);
}

function situacao(r: Estadia): { txt: string; cls: string } {
  if (r.descartada_em) return { txt: "Teste", cls: "link" };
  if (r.cancelada_em) return { txt: "Cancelada", cls: "bad" };
  if (r.checkout_em) return { txt: "Saiu", cls: "ok" };
  if (r.checkin_em) return { txt: "Chegou", cls: "ok" };
  if (r.fnrh_status === "enviado") return { txt: "Ficha enviada", cls: "pre" };
  return { txt: "Sem check-in", cls: "link" };
}

export default async function Historico({ searchParams }: { searchParams: Promise<{ q?: string; de?: string; ate?: string; erro?: string }> }) {
  const s = await sessaoEquipe({ exigirAssinatura: true });
  const { db } = s;
  const { q = "", de = "", ate = "", erro = "" } = await searchParams;
  const soErros = erro === "1";
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const busca = q.trim().slice(0, 60);
  const data = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const desde = data(de), ateData = data(ate);
  const periodo = `${desde ? `&de=${desde}` : ""}${ateData ? `&ate=${ateData}` : ""}`;
  // filtros atuais, para a ficha voltar exatamente para esta lista
  const filtros = new URLSearchParams({ ...(busca ? { q: busca } : {}), ...(desde ? { de: desde } : {}), ...(ateData ? { ate: ateData } : {}), ...(soErros ? { erro: "1" } : {}) }).toString();
  const linkFicha = (id: string) => `/painel/ficha/${id}${filtros ? `?volta=${encodeURIComponent(filtros)}` : ""}`;

  // quem bate com a busca: titular da reserva OU qualquer hóspede (nome, CPF ou telefone)
  let ids: string[] | null = null;
  if (busca) {
    const digitos = busca.replace(/\D/g, "");
    const termo = `%${busca.replace(/[%_,()]/g, " ")}%`;
    const filtroHosp = digitos.length >= 4 ? `nome.ilike.${termo},cpf.ilike.%${digitos}%,telefone.ilike.%${digitos}%` : `nome.ilike.${termo}`;
    const [{ data: porTitular }, { data: hosp }] = await Promise.all([
      db.from("reservas").select("id").or(`titular.ilike.${termo},referencia_externa.ilike.${termo}`).limit(300),
      db.from("hospedes").select("hospedes_reserva(reserva_id)").or(filtroHosp).limit(300),
    ]);
    const viaHospede = (hosp ?? []).flatMap((h) => ((h as { hospedes_reserva: { reserva_id: string }[] }).hospedes_reserva ?? []).map((x) => x.reserva_id));
    ids = [...new Set([...(porTitular ?? []).map((r) => r.id as string), ...viaHospede])];
  }

  let consulta = db.from("reservas").select(CAMPOS).order("check_in", { ascending: false }).limit(soErros ? 300 : 150);
  if (soErros) consulta = consulta.or("fnrh_status.eq.erro,fnrh_erro.not.is.null").is("cancelada_em", null).is("descartada_em", null);
  if (ids) consulta = consulta.in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  if (desde) consulta = consulta.gte("check_out", desde);
  if (ateData) consulta = consulta.lte("check_in", ateData);
  const { data: lista, error } = await consulta;
  const estadias = ((lista ?? []) as unknown as Estadia[]).filter((r) => !soErros || temErroFnrh(r));
  // quantas fichas com erro existem (para o botão)
  const { data: candidatas } = await db.from("reservas").select("fnrh_status, fnrh_erro, cancelada_em, descartada_em")
    .or("fnrh_status.eq.erro,fnrh_erro.not.is.null").is("cancelada_em", null).is("descartada_em", null).limit(500);
  const totalErros = ((candidatas ?? []) as { fnrh_status: string | null; fnrh_erro: string | null; cancelada_em: string | null; descartada_em: string | null }[]).filter(temErroFnrh).length;

  // quantas vezes cada hóspede (pelo CPF) aparece no resultado
  const visitas = new Map<string, number>();
  for (const r of estadias) if (!r.cancelada_em)
    for (const hr of r.hospedes_reserva) { const c = hr.hospedes?.cpf; if (c) visitas.set(c, (visitas.get(c) ?? 0) + 1); }

  let anoAtual = "";
  return (
    <main className="wrap">
      <Cabecalho s={s} atual="historico" />
      <div className="desk unica">
        <section className="panel">
          <div className="panel-head">
            <h2>Histórico de hóspedes</h2>
            {podeConfigurar(s) && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <a className="btn" href={`/painel/exportar?tipo=marketing${periodo}`}>Lista para marketing</a>
                <a className="btn primary" href={`/painel/exportar?${periodo.slice(1)}`}>Baixar Excel{desde || ateData ? " do período" : " com todos"}</a>
              </div>
            )}
          </div>
          <form className="historico-busca" method="get">
            <div className="field" style={{ flex: 2, minWidth: 200 }}>
              <label htmlFor="q">Buscar</label>
              <div style={{ position: "relative" }}>
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
                  style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--muted, #5B706D)" }}>
                  <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
                </svg>
                <input id="q" name="q" type="search" defaultValue={busca} placeholder="Nome, CPF, telefone ou nº da reserva" autoComplete="off" style={{ width: "100%", paddingLeft: 38 }} />
              </div>
            </div>
            <div className="field" style={{ flex: 1, minWidth: 140 }}>
              <label htmlFor="de">de</label>
              <input id="de" name="de" type="date" defaultValue={desde} />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 140 }}>
              <label htmlFor="ate">até</label>
              <input id="ate" name="ate" type="date" defaultValue={ateData} />
            </div>
            {soErros && <input type="hidden" name="erro" value="1" />}
            <button className="btn primary" type="submit">Buscar</button>
          </form>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
            <Link className={`btn mini${desde === hoje && ateData === hoje && !soErros ? " primary" : ""}`} href={`/painel/historico?de=${hoje}&ate=${hoje}`}>Hoje</Link>
            <Link className={`btn mini${soErros ? " primary" : ""}`} href="/painel/historico?erro=1">Fichas com erro ({totalErros})</Link>
            {(busca || desde || ateData || soErros) && <Link className="btn mini ghost" href="/painel/historico">Limpar filtros</Link>}
          </div>
          <p className="muted small">
            {error ? "Não foi possível carregar o histórico agora." :
              `${estadias.length} ${soErros ? "ficha(s) com erro no governo" : "estadia(s)"}${busca ? ` para “${busca}”` : ""}${estadias.length === 150 ? " (mostrando as 150 mais recentes; refine a busca)" : ""}.`}
          </p>

          {estadias.length === 0 && !error && <p className="muted">Nenhuma estadia encontrada.</p>}
          <ul className="historico">
            {estadias.map((r) => {
              const st = situacao(r);
              const cabecalhoAno = ano(r.check_in) !== anoAtual ? (anoAtual = ano(r.check_in)) : null;
              const pessoas = r.hospedes_reserva.filter((hr) => hr.hospedes?.nome)
                .sort((a, b) => (a.papel === "titular" ? -1 : b.papel === "titular" ? 1 : 0));
              return (
                <li key={r.id}>
                  {cabecalhoAno && <h3 className="historico-ano">{cabecalhoAno}</h3>}
                  <div className="historico-item">
                    <div className="historico-topo">
                      <Link href={linkFicha(r.id)}><b>{r.titular}</b></Link>
                      <span className={`pill ${st.cls}`}>{st.txt}</span>
                    </div>
                    <span className="muted small">
                      {dataCurta(r.check_in)} → {dataCurta(r.check_out)} · {noites(r.check_in, r.check_out)} noite(s)
                      {r.unidades?.nome ? ` · ${r.unidades.nome}` : ""} · {r.adultos + r.criancas} hósp.{r.origem ? ` · ${r.origem}` : ""}
                    </span>
                    {pessoas.length > 0 && (
                      <ul className="historico-pessoas small">
                        {pessoas.map((hr, k) => {
                          const h = hr.hospedes!;
                          const n = h.cpf ? visitas.get(h.cpf) ?? 0 : 0;
                          return (
                            <li key={k}>
                              {h.nome}
                              <span className="muted">
                                {h.cpf ? ` · CPF ${cpfMascarado(h.cpf)}` : ""}{h.cidade ? ` · ${h.cidade}${h.uf ? `/${h.uf}` : ""}` : ""}
                              </span>
                              {n > 1 && <span className="pill pre" style={{ marginLeft: 6 }}>{n} estadias</span>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {temErroFnrh(r) && <p className="err small" style={{ margin: "4px 0" }}>{r.fnrh_status === "erro" && !r.fnrh_erro ? "Erro no envio ao governo." : (r.fnrh_erro ?? "").slice(0, 220)}</p>}
                    {temErroFnrh(r) && r.fnrh_status === "erro" && !r.fnrh_reserva_id && (
                      <form action={reenviarFnrh} style={{ margin: "4px 0" }}>
                        <input type="hidden" name="id" value={r.id} />
                        <BotaoAcao className="btn mini primary" aguardando="Enviando ao governo…">Reenviar ao governo</BotaoAcao>
                      </form>
                    )}
                    <Link className="small" href={linkFicha(r.id)}>Abrir ficha →</Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </main>
  );
}
