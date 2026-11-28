-- Aposenta o agendamento pg_cron antigo (D-100):
-- a coleta agora é agendada exclusivamente em `.github/workflows/collect.yml` em dois modos
-- (`full` 3x/dia às 06h17/14h17/22h17 BRT + `tracked` 1x/h em horário comercial seg–sex).
-- Rode `npm run db:cron` no Supabase para remover o job antigo `leilao-coleta` e evitar duplicação.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'leilao-coleta') then
      perform cron.unschedule('leilao-coleta');
    end if;
  end if;
end
$$;
