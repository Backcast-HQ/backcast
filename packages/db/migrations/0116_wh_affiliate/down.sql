-- Drops the affiliate tables (ADR 0056) with what they hold. A re-sync reads the network's history
-- again.
drop table wh.affiliate_partners;
drop table wh.affiliate_click_daily;
drop table wh.affiliate_action_daily;
