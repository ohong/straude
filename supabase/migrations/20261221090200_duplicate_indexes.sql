-- Only remove a standalone index when a live unique constraint covers
-- the same keys with the same ordering, operator classes and collation.
DO $$
DECLARE
  redundant regclass;
BEGIN
  FOR redundant IN
    SELECT i.indexrelid::regclass
    FROM pg_index i
    JOIN pg_index u ON u.indrelid = i.indrelid
    JOIN pg_constraint c ON c.conindid = u.indexrelid AND c.contype = 'u'
    JOIN pg_class ix ON ix.oid = i.indexrelid
    JOIN pg_class ux ON ux.oid = u.indexrelid AND ux.relam = ix.relam
    WHERE i.indexrelid IN (
      to_regclass('public.idx_cli_auth_codes_code'),
      to_regclass('public.idx_email_suppressions_email'),
      to_regclass('public.idx_gifts_claim_code')
    )
      AND NOT i.indisunique AND u.indisunique AND u.indisvalid
      AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indkey = u.indkey AND i.indclass = u.indclass
      AND i.indcollation = u.indcollation AND i.indoption = u.indoption
  LOOP
    EXECUTE format('DROP INDEX %s', redundant);
  END LOOP;
END;
$$;
