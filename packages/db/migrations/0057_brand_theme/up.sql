-- A brand's theme (ADR 0029): an accent color, the color behind its logo, and the logo itself.
--
-- accent_color is the seed the theme's tokens are derived from (@backcast/branding); null means
-- Contour's own colors. logo_background sits behind the logo in both modes; null means white.
-- Both are six-digit lowercase hex, so nothing else can reach the page's CSS.
alter table brands
  add column accent_color text check (accent_color ~ '^#[0-9a-f]{6}$'),
  add column logo_background text check (logo_background ~ '^#[0-9a-f]{6}$');

-- The brand's logo: the first file Backcast stores, kept in the database so backups, tenant
-- isolation and deletion cover it with nothing else to run. PNG, JPEG or WebP only (SVG is refused:
-- it can carry script), at most 512 KB, checked by the app before it's written and held here too.
-- One per brand; deleting the brand, or its workspace, deletes it.
create table brand_logos (
  workspace_id uuid not null,
  brand_id uuid not null,
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  bytes bytea not null check (octet_length(bytes) between 1 and 524288),
  -- Hex SHA-256 of the bytes: the logo's URL carries it, so a new logo is a new URL.
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  width integer not null check (width between 32 and 4096),
  height integer not null check (height between 32 and 4096),
  created_at timestamptz not null default now(),
  primary key (workspace_id, brand_id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);

alter table brand_logos enable row level security;
alter table brand_logos force row level security;
create policy workspace_isolation on brand_logos
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on brand_logos to backcast_system using (true) with check (true);

grant select, insert, update, delete on brand_logos to backcast_app;
-- A share link's page shows the logo: the link is resolved as the system role (ADR 0020).
grant select on brand_logos to backcast_system;
