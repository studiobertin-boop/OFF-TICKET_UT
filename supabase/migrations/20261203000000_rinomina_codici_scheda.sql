-- Rinomina dei codici di apparecchiatura di una scheda DM329 (S1 -> S3, o lo scambio S1 <-> S2).
--
-- La scheda e `additional_info` arrivano gia' rinominate dal client (`utils/rinominaCodici.ts`,
-- dove sta la regola su ogni riferimento interno). Qui si fa cio' che il client non puo' fare
-- da solo senza una finestra di incoerenza: rinominare nella STESSA transazione anche i
-- documenti del fascicolo, che stanno in due tabelle con la colonna `codice`.
--
-- Perche' la stessa transazione: la passata notturna cancella i documenti il cui codice non
-- esiste piu' nella scheda. Con due salvataggi separati, fra l'uno e l'altro i documenti di S1
-- rinominato S3 risulterebbero orfani.
--
-- `p_mappa` nomina i soli codici principali ({"S1":"S2","S2":"S1"}); i derivati (C1.1, S1.2,
-- E1.2, NS3.1) seguono il proprio principale, con la stessa regola del client.
--
-- SECURITY INVOKER: valgono le RLS di chi chiama, le stesse del salvataggio ordinario della
-- scheda e dei documenti del fascicolo. Nessun privilegio in piu'.

create or replace function public.rinomina_codici_scheda(
  p_request_id uuid,
  p_equipment_data jsonb,
  p_additional_info jsonb,
  p_mappa jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_aggiornate integer;
begin
  if p_mappa is null or jsonb_typeof(p_mappa) <> 'object' or p_mappa = '{}'::jsonb then
    raise exception 'Mappa dei codici vuota o non valida';
  end if;

  -- Prima la scheda: se le RLS non lasciano scriverla, non si tocca nient'altro.
  update public.dm329_technical_data
     set equipment_data = p_equipment_data,
         additional_info = p_additional_info,
         updated_at = now()
   where request_id = p_request_id;
  get diagnostics v_aggiornate = row_count;
  if v_aggiornate <> 1 then
    raise exception 'Scheda dati non trovata o non modificabile';
  end if;

  -- Due passaggi: `fascicolo_scadenze` ha chiave (request_id, codice), e in uno scambio
  -- S1 <-> S2 un aggiornamento diretto violerebbe il vincolo a meta' strada. Il prefisso '~'
  -- non puo' comparire in un codice valido, quindi il nome di transito non collide con nulla.
  update public.fascicolo_documenti
     set codice = '~' || codice
   where request_id = p_request_id
     and p_mappa ? split_part(codice, '.', 1);
  update public.fascicolo_documenti
     set codice = (p_mappa ->> split_part(substr(codice, 2), '.', 1))
                  || coalesce(substring(substr(codice, 2) from '\..*$'), '')
   where request_id = p_request_id
     and codice like '~%';

  update public.fascicolo_scadenze
     set codice = '~' || codice
   where request_id = p_request_id
     and p_mappa ? split_part(codice, '.', 1);
  update public.fascicolo_scadenze
     set codice = (p_mappa ->> split_part(substr(codice, 2), '.', 1))
                  || coalesce(substring(substr(codice, 2) from '\..*$'), '')
   where request_id = p_request_id
     and codice like '~%';
end;
$$;

revoke all on function public.rinomina_codici_scheda(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.rinomina_codici_scheda(uuid, jsonb, jsonb, jsonb) to authenticated;
