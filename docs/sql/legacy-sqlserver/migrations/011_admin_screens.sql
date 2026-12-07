/* 011: category visibility and ingredient inventory (admin Categories / Ingredients screens). Idempotent. */
SET NOCOUNT ON;
GO
IF COL_LENGTH('dbo.Categories', 'Is_Visible') IS NULL ALTER TABLE dbo.Categories ADD Is_Visible BIT NOT NULL CONSTRAINT DF_Categories_Visible DEFAULT 1;
IF COL_LENGTH('dbo.Ingredients', 'Group_Name') IS NULL ALTER TABLE dbo.Ingredients ADD Group_Name NVARCHAR(30) NOT NULL CONSTRAINT DF_Ingredients_Group DEFAULT 'other';
IF COL_LENGTH('dbo.Ingredients', 'Unit') IS NULL ALTER TABLE dbo.Ingredients ADD Unit NVARCHAR(10) NOT NULL CONSTRAINT DF_Ingredients_Unit DEFAULT 'pcs';
IF COL_LENGTH('dbo.Ingredients', 'Cost') IS NULL ALTER TABLE dbo.Ingredients ADD Cost DECIMAL(10,2) NOT NULL CONSTRAINT DF_Ingredients_Cost DEFAULT 0;
IF COL_LENGTH('dbo.Ingredients', 'Stock') IS NULL ALTER TABLE dbo.Ingredients ADD Stock DECIMAL(10,2) NOT NULL CONSTRAINT DF_Ingredients_Stock DEFAULT 0;
IF COL_LENGTH('dbo.Ingredients', 'Reorder_Threshold') IS NULL ALTER TABLE dbo.Ingredients ADD Reorder_Threshold DECIMAL(10,2) NOT NULL CONSTRAINT DF_Ingredients_Reorder DEFAULT 0;
IF COL_LENGTH('dbo.Ingredients', 'Code') IS NULL ALTER TABLE dbo.Ingredients ADD Code AS (CONCAT('ING-', RIGHT(CONCAT('000', CAST(Id AS VARCHAR(10))), 3)));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_Ingredients_Stock')
    ALTER TABLE dbo.Ingredients ADD CONSTRAINT CK_Ingredients_Stock CHECK (Stock >= 0 AND Cost >= 0 AND Reorder_Threshold >= 0);
GO
/* Starting inventory for the seed ingredients; only rows nobody has edited yet (Group_Name = 'other'). */
UPDATE dbo.Ingredients SET Group_Name='proteins', Unit='pcs', Cost=1.20, Stock=140, Reorder_Threshold=40 WHERE Group_Name='other' AND Name=N'Angus beef patty';
UPDATE dbo.Ingredients SET Group_Name='dairy',    Unit='pcs', Cost=0.18, Stock=18,  Reorder_Threshold=30 WHERE Group_Name='other' AND Name=N'Aged cheddar';
UPDATE dbo.Ingredients SET Group_Name='proteins', Unit='kg',  Cost=9.80, Stock=4.2, Reorder_Threshold=2  WHERE Group_Name='other' AND Name=N'Crispy bacon';
UPDATE dbo.Ingredients SET Group_Name='produce',  Unit='kg',  Cost=1.10, Stock=3,   Reorder_Threshold=1.5 WHERE Group_Name='other' AND Name=N'Caramelized onions';
UPDATE dbo.Ingredients SET Group_Name='produce',  Unit='kg',  Cost=2.10, Stock=5,   Reorder_Threshold=1.5 WHERE Group_Name='other' AND Name=N'Pickles';
UPDATE dbo.Ingredients SET Group_Name='produce',  Unit='kg',  Cost=3.40, Stock=2.5, Reorder_Threshold=1.5 WHERE Group_Name='other' AND Name LIKE N'Jalape%';
UPDATE dbo.Ingredients SET Group_Name='grains',   Unit='kg',  Cost=1.30, Stock=20,  Reorder_Threshold=5  WHERE Group_Name='other' AND Name=N'Rice';
UPDATE dbo.Ingredients SET Group_Name='grains',   Unit='kg',  Cost=1.80, Stock=0,   Reorder_Threshold=5  WHERE Group_Name='other' AND Name=N'Black beans';
UPDATE dbo.Ingredients SET Group_Name='sauces',   Unit='kg',  Cost=6.50, Stock=3,   Reorder_Threshold=2  WHERE Group_Name='other' AND Name=N'Guacamole';
UPDATE dbo.Ingredients SET Group_Name='sauces',   Unit='L',   Cost=2.60, Stock=9,   Reorder_Threshold=3  WHERE Group_Name='other' AND Name=N'Salsa';
UPDATE dbo.Ingredients SET Group_Name='dairy',    Unit='kg',  Cost=3.20, Stock=1.1, Reorder_Threshold=2  WHERE Group_Name='other' AND Name=N'Sour cream';
GO
