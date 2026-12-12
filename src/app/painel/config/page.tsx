import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { sessaoEquipe, podeConfigurar } from "@/lib/sessao";
import { supabaseServico } from "@/lib/supabase";
import Cabecalho from "../Cabecalho";
import Form from "./Form";
import CampoCidade from "../../CampoCidade";
import BotaoAcao from "../BotaoAcao";
import { adicionarChale, adicionarMembro, desconectarStays, enviarLogo, importarStaysAgora, removerChale, removerMembro, salvarDados, salvarFnrh, salvarLembretes, salvarLembreteWhatsapp, salvarPerguntas, salvarStays } from "./actions";
import Perguntas from "./Perguntas";
import { normalizarPerguntas } from "@/lib/perguntas";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Configurações" };

const PAPEIS: Record<string, string> = { dono: "Dono", gerente: "Gerência", recepcao: "Recepção" };

export default async function Config() {
  const s = await sessaoEquipe({ exigirAssinatura: true });
  if (!podeConfigurar(s)) redirect("/painel");
  const db = supabaseServico();
  const [{ data: p }, { data: unidades }, { data: equipe }, { data: seg }] = await Promise.all([
    db.from("pousadas").select("*").eq("id", s.pousada.id).single(),
    db.from("unidades").select("id, nome").eq("pousada_id", s.pousada.id).order("nome"),
    db.from("perfis").select("user_id, nome, papel").eq("pousada_id", s.pousada.id).order("nome"),
    db.from("pousada_segredos").select("fnrh_usuario, fnrh_ambiente, updated_at").eq("pousada_id", s.pousada.id).maybeSingle(),
  ]);
  // integração Stays (migração 0019; sem as colunas, a seção mostra só o formulário)
  const { data: st } = await db.from("pousada_segredos").select("stays_dominio, stays_client_id, stays_ultima_sinc").eq("pousada_id", s.pousada.id).maybeSingle();
  const stays = (st ?? null) as { stays_dominio: string | null; stays_client_id: string | null; stays_ultima_sinc: { em: string; ok: boolean; mensagem: string } | null } | null;
  const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const v = (k: string) => (p?.[k] ?? "") as string;
  const usaVariaveis = !seg?.fnrh_usuario && p?.slug === (process.env.FNRH_POUSADA_PILOTO ?? "lua") && !!process.env.FNRH_USUARIO;

  return (
    <main className="wrap">
      <Cabecalho s={s} atual="config" />
      <div className="desk unica">

        <section className="panel">
          <h2>Dados da pousada</h2>
          <Form action={salvarDados} botao="Salvar dados">
            <div className="grid2">
              <div className="field"><label htmlFor="nome">Nome</label><input id="nome" name="nome" type="text" defaultValue={v("nome")} required /></div>
              <CampoCidade uf={v("uf")} cidade={v("cidade")} />
            </div>
            <div className="grid2">
              <div className="field"><label htmlFor="whatsapp">WhatsApp da pousada</label><input id="whatsapp" name="whatsapp" type="tel" defaultValue={v("whatsapp")} /></div>
              <div className="field"><label htmlFor="qtd_unidades">Chalés / quartos</label><input id="qtd_unidades" name="qtd_unidades" type="number" min={1} max={200} defaultValue={p?.qtd_unidades ?? ""} /></div>
            </div>
            <div className="field"><label htmlFor="endereco_mapa">Busca do “Como chegar” no Google Maps</label><input id="endereco_mapa" name="endereco_mapa" type="text" defaultValue={v("endereco_mapa")} placeholder="Nome da pousada + cidade, ou o endereço" /></div>
            <label className="check"><input id="cafe_incluso" name="cafe_incluso" type="checkbox" defaultChecked={p?.cafe_incluso ?? true} /><span>Café da manhã incluso na diária</span></label>
            <div className="grid2">
              <div className="field"><label htmlFor="hora_checkin">Horário de check-in</label><input id="hora_checkin" name="hora_checkin" type="time" required defaultValue={String(p?.hora_checkin ?? "15:00").slice(0, 5)} /></div>
              <div className="field"><label htmlFor="hora_checkout">Horário de check-out</label><input id="hora_checkout" name="hora_checkout" type="time" required defaultValue={String(p?.hora_checkout ?? "12:00").slice(0, 5)} /></div>
            </div>
            <p className="muted small">Quem a equipe não marcar como “chegou” ou “saiu” é registrado sozinho na FNRH às 23h30: a chegada no dia da entrada, neste horário de check-in, e a saída no dia da saída, neste horário de check-out. Reserva marcada como No-show no sistema de reservas não recebe chegada automática.</p>
            <div className="field"><label htmlFor="aviso_early_late">Aviso sobre early check-in / late check-out</label><textarea id="aviso_early_late" name="aviso_early_late" rows={2} defaultValue={v("aviso_early_late")} /></div>
            <div className="field"><label htmlFor="regras_da_casa">Regras da casa (uma por linha)</label><textarea id="regras_da_casa" name="regras_da_casa" rows={4} defaultValue={v("regras_da_casa")} /></div>
            <div className="field"><label htmlFor="termo_pet">Termo pet (uma linha por item; deixe vazio se não aceita pets)</label><textarea id="termo_pet" name="termo_pet" rows={3} defaultValue={v("termo_pet")} /></div>
            <div className="field"><label htmlFor="politica_cancelamento">Política de cancelamento (uma por linha)</label><textarea id="politica_cancelamento" name="politica_cancelamento" rows={3} defaultValue={v("politica_cancelamento")} /></div>
          </Form>
        </section>

        <section className="panel">
          <h2>Perguntas da pousada</h2>
          <p className="muted small">Perguntas extras que o hóspede responde no check-in online, depois dos dados de chegada. As respostas aparecem no card da reserva e no Excel de hóspedes.</p>
          {p && "perguntas_extras" in p
            ? <Perguntas iniciais={normalizarPerguntas(p.perguntas_extras)} action={salvarPerguntas} />
            : <p className="muted small">Disponível depois da atualização do banco (migração 0016).</p>}
        </section>

        <section className="panel">
          <h2>Logo</h2>
          <p className="muted small">Aparece na tela do hóspede e na prévia do link no WhatsApp. PNG ou JPG, até 2 MB.</p>
          {p?.logo_url && <img src={p.logo_url} alt="Logo atual" width={96} height={96} style={{ borderRadius: 12, background: "#fff", objectFit: "contain", padding: 6 }} />}
          <Form action={enviarLogo} botao="Enviar logo" multipart>
            <input id="logo" name="logo" type="file" accept="image/png,image/jpeg,image/webp" required />
          </Form>
        </section>

        <section className="panel">
          <h2>Chalés e quartos</h2>
          <p className="muted small">Ao importar a planilha de reservas, os chalés são criados sozinhos com os nomes que estiverem nela.</p>
          <div className="people">
            {(unidades ?? []).map((u) => (
              <div className="linha-lista" key={u.id}>
                <span>{u.nome}</span>
                <form action={removerChale}><input type="hidden" name="id" value={u.id} /><BotaoAcao className="btn ghost" aguardando="Removendo…">Remover</BotaoAcao></form>
              </div>
            ))}
            {!unidades?.length && <p className="empty">Nenhum chalé cadastrado ainda.</p>}
          </div>
          <Form action={adicionarChale} botao="Adicionar">
            <div className="field"><label htmlFor="nomes">Novos chalés/quartos (um por linha)</label><textarea id="nomes" name="nomes" rows={3} placeholder={"Chalé 1\nChalé 2"} /></div>
          </Form>
        </section>

        <section className="panel">
          <h2>Ficha do governo (FNRH)</h2>
          <p className="muted small">Com a chave cadastrada, cada check-in envia a ficha ao governo sozinho, sem o hóspede precisar de gov.br.</p>
          <details className="passo-a-passo" open={!seg?.fnrh_usuario && !usaVariaveis}>
            <summary>Como ligar a FNRH (passo a passo, uns 5 minutos)</summary>
            <ol>
              <li>A pousada precisa estar no <b>Cadastur</b> (o mesmo cadastro exigido para funcionar). Se ainda não tiver, faça em <a href="https://cadastur.turismo.gov.br" target="_blank" rel="noopener noreferrer">cadastur.turismo.gov.br</a>.</li>
              <li>Abra o sistema da FNRH para meios de hospedagem: <a href="https://fnrh.turismo.serpro.gov.br/FNRH_SRH" target="_blank" rel="noopener noreferrer">fnrh.turismo.serpro.gov.br/FNRH_SRH</a>.</li>
              <li>Entre com a <b>conta gov.br do responsável</b> pela pousada (o CPF ligado ao Cadastur).</li>
              <li>No menu, abra <b>“Chave das API&apos;s”</b> e gere a chave. O governo mostra um <b>usuário</b> e uma <b>chave</b>: copie os dois.</li>
              <li>Volte aqui e preencha abaixo: usuário, chave, o <b>CPF do responsável</b> e o ambiente <b>Oficial</b>. Clique em “Salvar chave da FNRH”.</li>
              <li>Pronto. No próximo check-in online, o card da reserva mostra <b>“Ficha enviada”</b>. Se aparecer um erro, o motivo do governo aparece no card.</li>
            </ol>
            <p className="muted small"><b>Deu “sem permissão” ou não acha o menu da chave?</b> Isso é com o governo: escreva para o suporte da FNRH Digital, <a href="mailto:fnrhdigital@turismo.gov.br">fnrhdigital@turismo.gov.br</a>, com o CNPJ da pousada, o nº do Cadastur e o CPF do responsável (e um print da tela).</p>
            <p className="muted small">Dúvidas sobre o A Chegada? Fale com o nosso suporte pelo WhatsApp (19) 99759-4522.</p>
          </details>
          {seg?.fnrh_usuario ? (
            <p className="ok">Chave cadastrada (usuário {seg.fnrh_usuario}, ambiente {seg.fnrh_ambiente === "homologacao" ? "de teste" : "oficial"}). Para trocar, preencha de novo.</p>
          ) : usaVariaveis ? (
            <p className="ok">Integração ativa pela configuração do servidor (pousada-piloto).</p>
          ) : (
            <p className="muted small">Ainda não cadastrada: o hóspede é levado ao site do governo para preencher a ficha.</p>
          )}
          <Form action={salvarFnrh} botao="Salvar chave da FNRH">
            <div className="grid2">
              <div className="field"><label htmlFor="usuario">Usuário da API</label><input id="usuario" name="usuario" type="text" autoComplete="off" /></div>
              <div className="field"><label htmlFor="senha">Chave da API</label><input id="senha" name="senha" type="password" autoComplete="new-password" /></div>
            </div>
            <div className="grid2">
              <div className="field"><label htmlFor="cpf">CPF do responsável</label><input id="cpf" name="cpf" type="text" inputMode="numeric" autoComplete="off" /></div>
              <div className="field"><label htmlFor="ambiente">Ambiente</label>
                <select id="ambiente" name="ambiente" defaultValue="producao"><option value="producao">Oficial (fichas reais)</option><option value="homologacao">Teste do governo</option></select>
              </div>
            </div>
            <p className="muted small">A chave e o CPF ficam guardados criptografados e não aparecem mais na tela.</p>
          </Form>
        </section>

        <section className="panel">
          <h2>Lembrete automático por e-mail</h2>
          <p className="muted small">O A Chegada manda sozinho o link do check-in online para o e-mail do hóspede que vem na reserva: o 1º e-mail 7 dias antes da chegada (ou assim que a reserva entra), um lembrete 3 dias antes e o último na véspera, às 18h. Para sozinho quando o hóspede preenche ou a reserva é cancelada. No máximo 3 e-mails, só das 9h às 21h. Reservas do Airbnb não trazem e-mail: nelas, continue mandando pelo WhatsApp ou pelo chat do Airbnb.</p>
          <Form action={salvarLembretes} botao="Salvar">
            <label className="check"><input id="lembrete_email" name="lembrete_email" type="checkbox" defaultChecked={!!p?.lembrete_email} /><span>Mandar o link do check-in online por e-mail automaticamente</span></label>
          </Form>
        </section>

        <section className="panel">
          <h2>Lembrete pelo WhatsApp</h2>
          {p?.adicional_whatsapp || p?.assinatura_status === "isenta" ? (
            <>
              <p className="muted small">O link do check-in online vai pelo WhatsApp, no mesmo calendário do e-mail (7 dias antes, 3 dias antes e na véspera às 18h), em nome da sua pousada. Sai de um número oficial do A Chegada; se o hóspede responder, ele recebe o WhatsApp da pousada para falar com vocês. Para sozinho quando o hóspede preenche. Só para reservas com celular no card.</p>
              <Form action={salvarLembreteWhatsapp} botao="Salvar">
                <label className="check"><input id="lembrete_whatsapp" name="lembrete_whatsapp" type="checkbox" defaultChecked={!!p?.lembrete_whatsapp} /><span>Mandar o link do check-in online pelo WhatsApp automaticamente</span></label>
              </Form>
            </>
          ) : (
            <p className="muted small">Adicional pago: o link do check-in vai sozinho pelo WhatsApp até o hóspede preencher. Contrate em <a href="/painel/assinatura">Assinatura</a>.</p>
          )}
        </section>

        <section className="panel">
          <h2>Sistema de reservas: Stays</h2>
          <p className="muted small">Se a pousada usa a Stays, o A Chegada puxa as reservas sozinho a cada 30 minutos (de ontem até 60 dias à frente), com nome, telefone e e-mail do hóspede. Não precisa mais importar planilha. Pré-reservas (ainda sem pagamento) só entram quando a Stays confirmar.</p>
          <details>
            <summary>Como conseguir o acesso à API da Stays</summary>
            <ol className="small">
              <li>Peça ao suporte da Stays as credenciais da <b>API externa</b> (client_id e client_secret) para o A Chegada.</li>
              <li>Anote o endereço do seu sistema Stays, o que aparece no navegador (ex.: <span className="mono">suapousada.stays.com.br</span>).</li>
              <li>Preencha abaixo e clique em “Conectar e importar”. O A Chegada testa o acesso e já traz as reservas.</li>
            </ol>
          </details>
          {stays?.stays_dominio ? (
            <>
              <p className="ok">Conectada a <span className="mono">{stays.stays_dominio}</span>.{stays.stays_ultima_sinc ? ` Última importação: ${quando(stays.stays_ultima_sinc.em)}.` : ""}</p>
              {stays.stays_ultima_sinc && <p className={stays.stays_ultima_sinc.ok ? "muted small" : "err small"}>{stays.stays_ultima_sinc.mensagem}</p>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Form action={importarStaysAgora} botao="Importar agora"><></></Form>
                <Form action={desconectarStays} botao="Desconectar a Stays"><></></Form>
              </div>
              <p className="muted small">Para trocar as credenciais, preencha de novo abaixo.</p>
            </>
          ) : (
            <p className="muted small">Ainda não conectada.</p>
          )}
          <Form action={salvarStays} botao="Conectar e importar">
            <div className="field"><label htmlFor="stays_dominio">Endereço do sistema Stays</label><input id="stays_dominio" name="stays_dominio" type="text" placeholder="suapousada.stays.com.br" defaultValue={stays?.stays_dominio ?? ""} autoComplete="off" /></div>
            <div className="grid2">
              <div className="field"><label htmlFor="stays_client_id">client_id</label><input id="stays_client_id" name="stays_client_id" type="text" autoComplete="off" /></div>
              <div className="field"><label htmlFor="stays_secret">client_secret</label><input id="stays_secret" name="stays_secret" type="password" autoComplete="new-password" /></div>
            </div>
            <p className="muted small">O client_secret fica guardado criptografado e não aparece mais na tela.</p>
          </Form>
        </section>

        <section className="panel">
          <h2>Equipe</h2>
          <div className="people">
            {(equipe ?? []).map((m) => (
              <div className="linha-lista" key={m.user_id}>
                <span>{m.nome} <span className="muted small">· {PAPEIS[m.papel] ?? m.papel}</span></span>
                {s.perfil.papel === "dono" && m.user_id !== s.userId && (
                  <form action={removerMembro}><input type="hidden" name="id" value={m.user_id} /><BotaoAcao className="btn ghost" aguardando="Removendo…">Remover acesso</BotaoAcao></form>
                )}
              </div>
            ))}
          </div>
          {s.perfil.papel === "dono" ? (
            <Form action={adicionarMembro} botao="Criar acesso">
              <div className="grid2">
                <div className="field"><label htmlFor="m-nome">Nome</label><input id="m-nome" name="nome" type="text" /></div>
                <div className="field"><label htmlFor="m-papel">Função</label>
                  <select id="m-papel" name="papel" defaultValue="recepcao"><option value="recepcao">Recepção (reservas e check-in)</option><option value="gerente">Gerência (também configurações)</option></select>
                </div>
              </div>
              <div className="grid2">
                <div className="field"><label htmlFor="m-email">E-mail</label><input id="m-email" name="email" type="email" autoComplete="off" /></div>
                <div className="field"><label htmlFor="m-senha">Senha provisória</label><input id="m-senha" name="senha" type="text" autoComplete="off" minLength={8} /></div>
              </div>
            </Form>
          ) : <p className="muted small">Só o dono cadastra e remove acessos.</p>}
        </section>
      </div>
    </main>
  );
}
