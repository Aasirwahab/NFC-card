-- BEGIN ROLLBACK
-- alter table public.prospect_requests drop constraint prospect_requests_contact_format;
-- alter table public.prospect_requests add constraint prospect_requests_contact_format check (
--   case
--     when channel = 'email'
--       then contact_value = lower(contact_value)
--         and contact_value ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
--     when channel = 'linkedin'
--       then contact_value ~ '^https://www\.linkedin\.com/in/[^/?#[:space:]]+$'
--     when channel = 'call' then contact_value ~ '^\+?[0-9]{7,15}$'
--     when contact_value like '+44%' then contact_value ~ '^\+447[1-57-9][0-9]{8}$'
--     else contact_value ~ '^\+[1-9][0-9]{6,14}$'
--   end
-- );
-- END ROLLBACK

set local lock_timeout = '5s';

-- One LinkedIn parser (lib/domain/linkedin.ts) writes the canonical link: https, www, a single
-- /in/<slug> segment, at most 100 characters of slug, no query, fragment or trailing slash. The
-- stored contact has the same shape, so the database refuses anything the parser would not write.
alter table public.prospect_requests
  drop constraint prospect_requests_contact_format,
  add constraint prospect_requests_contact_format check (
    case
      when channel = 'email'
        then contact_value = lower(contact_value)
          and contact_value ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      when channel = 'linkedin'
        then contact_value ~ '^https://www\.linkedin\.com/in/[^/?#[:space:]]{1,100}$'
      when channel = 'call' then contact_value ~ '^\+?[0-9]{7,15}$'
      when contact_value like '+44%' then contact_value ~ '^\+447[1-57-9][0-9]{8}$'
      else contact_value ~ '^\+[1-9][0-9]{6,14}$'
    end
  ) not valid;

alter table public.prospect_requests validate constraint prospect_requests_contact_format;
