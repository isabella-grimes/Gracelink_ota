-- LiteAPI's live flight searches can take well over 11 seconds. Results show as each partner answers,
-- so a slow one may take longer without holding up the others. Values changed by hand are kept.
UPDATE connectors SET definition=json_set(definition, '$.timeoutMs', 25000)
  WHERE builtin='liteapi_flights' AND json_extract(definition, '$.timeoutMs')=11000;
UPDATE settings SET value='26000' WHERE key='globalTimeoutMs' AND value='12000';
