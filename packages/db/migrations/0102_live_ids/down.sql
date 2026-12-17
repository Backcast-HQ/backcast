alter table sync_state
  drop column live_ids_at,
  drop column live_ids_tried_at,
  drop column live_ids_held;
drop table raw.live_ids;
drop table raw.live_id_listings;
