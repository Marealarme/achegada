-- Integração com a Stays: credenciais da API da pousada (o secret fica criptografado com CRIPTO_CHAVE)
-- e o resultado da última sincronização automática. Só o servidor lê pousada_segredos (RLS sem leitura para a equipe).
alter table public.pousada_segredos add column if not exists stays_dominio text;
alter table public.pousada_segredos add column if not exists stays_client_id text;
alter table public.pousada_segredos add column if not exists stays_secret_cripto text;
alter table public.pousada_segredos add column if not exists stays_ultima_sinc jsonb;
