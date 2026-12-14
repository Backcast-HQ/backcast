-- When each member last used the workspace: a signed-in page load or API call, written at most
-- once an hour per person and workspace (withMember, packages/db/src/members.ts). Null until their
-- first visit after this migration. Share-link views and API key calls never write it: a link's
-- viewer isn't a member, and a key isn't a person.
--
-- memberships keeps its policies and grants: backcast_app writes it inside the workspace, and
-- backcast_system reads it through its system_all policy (lastActive).
alter table memberships add column last_active_at timestamptz;
