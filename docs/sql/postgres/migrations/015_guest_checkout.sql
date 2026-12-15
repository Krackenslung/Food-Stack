-- 015: guest checkout. A customer can order without an account.
-- Orders.User_Id becomes optional and a guest order carries a secret Guest_Token, which is the only
-- way to read or cancel it later (the SPA keeps it next to the order id). Idempotent. No data is
-- changed: every existing order keeps its User_Id and has no token.
ALTER TABLE Orders ALTER COLUMN User_Id DROP NOT NULL;
ALTER TABLE Orders ADD COLUMN IF NOT EXISTS Guest_Token VARCHAR(64) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS UX_Orders_Guest_Token ON Orders (Guest_Token)
    WHERE Guest_Token IS NOT NULL;

DO $m015$
BEGIN
    -- An order always belongs to an account or to a guest token, never to nobody.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_orders_owner') THEN
        ALTER TABLE Orders ADD CONSTRAINT CK_Orders_Owner
            CHECK (User_Id IS NOT NULL OR Guest_Token IS NOT NULL);
    END IF;
END
$m015$;
