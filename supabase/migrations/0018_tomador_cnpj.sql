-- Nota fiscal para empresa (CNPJ): o tomador pessoa jurídica fica na própria reserva, e não na ficha
-- do hóspede (a ficha vai para a FNRH e só aceita CPF). Quando preenchido, a nota sai para este CNPJ.
-- Formato: { "pj": true, "nome": razão social, "cpf": CNPJ (14 números), "email", "cep", "logradouro",
--            "numero", "complemento", "bairro", "cidade", "cidade_ibge", "uf" }
alter table public.reservas add column if not exists tomador_pj jsonb;
