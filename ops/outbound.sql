-- Включает почту для салонов с адресом отправителя из ops/config.json. Реальным клиентам письма не уйдут: действует список тестовых адресов.
INSERT INTO tenant_outbound(tenant_id,email_live,from_address,reply_to,inbound_address,updated_at)
SELECT id,1,'hello@mail.investios.dev','inbox@mail.investios.dev','inbox@mail.investios.dev',datetime('now') FROM tenants
WHERE 1
ON CONFLICT(tenant_id) DO UPDATE SET email_live=1,from_address=excluded.from_address,reply_to=excluded.reply_to,inbound_address=excluded.inbound_address,updated_at=excluded.updated_at;
