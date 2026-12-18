import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Form from "../../painel/config/Form";
import { cadastrarEmitenteGerente, tokenEmitenteOk } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cadastro para emitir notas", robots: { index: false, follow: false } };

export default async function CadastroEmitente({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await tokenEmitenteOk(token))) notFound();
  const acao = cadastrarEmitenteGerente.bind(null, token);
  return (
    <main className="container" style={{ maxWidth: 640, margin: "0 auto", padding: "24px 16px 48px" }}>
      <h1>Cadastro para emitir suas notas</h1>
      <p className="muted">
        Preencha uma vez com os dados da <b>sua empresa</b> (está tudo no cartão CNPJ). Depois disso, as notas do mês saem pelo botão do Painel de Bordo.
      </p>
      <Form action={acao} botao="Cadastrar empresa e enviar certificado" multipart>
        <h3>Empresa</h3>
        <div className="grid2">
          <div className="field"><label htmlFor="e_cnpj">CNPJ</label><input id="e_cnpj" name="e_cnpj" inputMode="numeric" required /></div>
          <div className="field"><label htmlFor="e_razao">Razão social</label><input id="e_razao" name="e_razao" required /></div>
        </div>
        <div className="grid2">
          <div className="field"><label htmlFor="e_email">E-mail</label><input id="e_email" name="e_email" type="email" required /></div>
          <div className="field"><label htmlFor="e_telefone">Telefone</label><input id="e_telefone" name="e_telefone" type="tel" /></div>
        </div>
        <div className="grid2">
          <div className="field"><label htmlFor="e_cnae">CNAE principal (7 números)</label><input id="e_cnae" name="e_cnae" inputMode="numeric" placeholder="ex.: 7020400" required /></div>
          <div className="field"><label htmlFor="e_regime">Regime tributário</label>
            <select id="e_regime" name="e_regime" defaultValue="4" required>
              <option value="4">MEI</option>
              <option value="1">Simples Nacional</option>
              <option value="2">Simples Nacional (excesso de sublimite)</option>
              <option value="3">Regime normal (Lucro Presumido ou Real)</option>
            </select>
          </div>
        </div>
        <div className="grid2">
          <div className="field"><label htmlFor="e_im">Inscrição municipal</label><input id="e_im" name="e_im" /></div>
          <div className="field"><label htmlFor="e_ie">Inscrição estadual (se não tiver, deixe vazio)</label><input id="e_ie" name="e_ie" placeholder="ISENTO" /></div>
        </div>

        <h3>Endereço da empresa</h3>
        <div className="grid2">
          <div className="field"><label htmlFor="e_cep">CEP</label><input id="e_cep" name="e_cep" inputMode="numeric" required /></div>
          <div className="field"><label htmlFor="e_uf">UF</label><input id="e_uf" name="e_uf" maxLength={2} placeholder="SP" required /></div>
        </div>
        <div className="grid2">
          <div className="field"><label htmlFor="e_logradouro">Rua</label><input id="e_logradouro" name="e_logradouro" required /></div>
          <div className="field"><label htmlFor="e_numero">Número</label><input id="e_numero" name="e_numero" required /></div>
        </div>
        <div className="grid2">
          <div className="field"><label htmlFor="e_bairro">Bairro</label><input id="e_bairro" name="e_bairro" required /></div>
          <div className="field"><label htmlFor="e_complemento">Complemento</label><input id="e_complemento" name="e_complemento" /></div>
        </div>
        <div className="field"><label htmlFor="e_municipio">Cidade</label><input id="e_municipio" name="e_municipio" required /></div>

        <h3>Certificado digital A1</h3>
        <div className="grid2">
          <div className="field"><label htmlFor="e_certificado">Arquivo do certificado (.pfx)</label><input id="e_certificado" name="e_certificado" type="file" accept=".pfx,.p12,application/x-pkcs12" required /></div>
          <div className="field"><label htmlFor="e_cert_senha">Senha do certificado</label><input id="e_cert_senha" name="e_cert_senha" type="password" autoComplete="new-password" required /></div>
        </div>
        <p className="muted small">
          O certificado e a senha vão direto para a Digisan (o emissor oficial) e <b>não ficam guardados</b> no A Chegada.
        </p>
      </Form>
    </main>
  );
}
