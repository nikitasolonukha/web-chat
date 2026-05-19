-- Store business_connection.id per business account (Telegram Business).
-- Used to send replies from the business account instead of the bot account.

CREATE TABLE IF NOT EXISTS business_connections (
  account_id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL
);

