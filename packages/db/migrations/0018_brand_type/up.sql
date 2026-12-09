-- What kind of business a brand is (ADR 0012): an online store, a lead generation business, or
-- both. The Overview starts from the tiles that fit. Existing brands were all set up as stores.
alter table brands
  add column business_type text not null default 'online_store'
  constraint brands_business_type_check
  check (business_type in ('online_store', 'lead_generation', 'both'));
