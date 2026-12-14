drop table brand_logos;

alter table brands
  drop column logo_background,
  drop column accent_color;
