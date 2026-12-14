-- Where each person's sign-up came from: the first-touch utm_source, utm_medium and utm_campaign on
-- the sign-up page's URL, as a JSON object with only those keys (each a non-empty string of at most
-- 200 characters), or null when it had none. Google and Microsoft sign-ups carry it through the
-- provider's round trip in a short-lived cookie. Null for everyone who signed up before this.
--
-- Nothing in the app shows it. backcast_system writes it at sign-up and a host reads it through the
-- system_all policy (signupSource in packages/db/src/signup-source.ts); users keeps its policies and
-- grants.
alter table users add column signup_source jsonb;
alter table users add constraint users_signup_source_object
  check (signup_source is null or jsonb_typeof(signup_source) = 'object');
