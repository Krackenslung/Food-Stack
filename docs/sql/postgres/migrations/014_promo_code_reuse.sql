-- 014: a soft-deleted promo code no longer blocks creating a new code with the same text.
-- Promo_Codes.Code was UNIQUE across every row, so deleting a code (Status = 0) kept its text
-- reserved forever. Uniqueness now applies to live rows only. Idempotent. No data changes.
-- Orders keep pointing at the old row through Promo_Code_Id.

CREATE UNIQUE INDEX IF NOT EXISTS UX_Promo_Codes_Code_Live ON Promo_Codes (Code) WHERE Status = 1;

DO $m014$
DECLARE old_name TEXT;
BEGIN
    -- The inline UNIQUE of 000_baseline (auto-named); the partial index above replaces it.
    FOR old_name IN
        SELECT c.conname
        FROM pg_constraint c
        WHERE c.conrelid = 'promo_codes'::regclass
          AND c.contype = 'u'
          AND (SELECT array_agg(a.attname::text)
               FROM pg_attribute a
               WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) = ARRAY['code']
    LOOP
        EXECUTE format('ALTER TABLE Promo_Codes DROP CONSTRAINT %I', old_name);
    END LOOP;
END
$m014$;
