-- Reservas de grupo (ex.: 70 pessoas no Hotel Link): o limite de 12 adultos/crianças por reserva cortava o grupo.
-- Passa para até 200. A ficha do hóspede continua com até 12 pessoas por preenchimento.
alter table public.reservas drop constraint if exists reservas_adultos_check;
alter table public.reservas add constraint reservas_adultos_check check (adultos between 1 and 200);
alter table public.reservas drop constraint if exists reservas_criancas_check;
alter table public.reservas add constraint reservas_criancas_check check (criancas between 0 and 200);
