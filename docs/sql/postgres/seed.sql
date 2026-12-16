/* FoodStack catalog seed (PostgreSQL): 4 categories, 21 products with EN/ES text (the 20 of the menu plus Iced Horchata).
   Converted from docs/sql/seed.sql (SQL Server). Needs 000_baseline.sql.
   Runs only when Products is empty; users are created by scripts/seed_users.py.
   Safe to run more than once. */
INSERT INTO Promo_Codes (Code, Percent_Off, First_Order_Only) VALUES ('FOODSTACK20', 20, 1)
ON CONFLICT (Code) WHERE Status = 1 DO NOTHING;  -- partial unique index from 014

DO $seed$
DECLARE pid INT;
BEGIN
IF NOT EXISTS (SELECT 1 FROM Products) THEN

    -- Retire the legacy categories (Tacos, Shakes) and keep exactly the four live ones.
    UPDATE Categories SET Status = 0 WHERE Slug IS NULL OR Slug NOT IN ('burgers','burritos','sides','beverages');

    IF NOT EXISTS (SELECT 1 FROM Categories WHERE Slug = 'burgers') THEN
    INSERT INTO Categories (Name, Slug, Sort_Order, Status) VALUES ('Burgers', 'burgers', 1, 1);
    END IF;
    UPDATE Categories SET Name = 'Burgers', Sort_Order = 1, Status = 1 WHERE Slug = 'burgers';
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'burgers' AND ct.Lang = 'en') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'en', 'Burgers' FROM Categories WHERE Slug = 'burgers';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'burgers' AND ct.Lang = 'es') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'es', 'Hamburguesas' FROM Categories WHERE Slug = 'burgers';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Categories WHERE Slug = 'burritos') THEN
    INSERT INTO Categories (Name, Slug, Sort_Order, Status) VALUES ('Burritos', 'burritos', 2, 1);
    END IF;
    UPDATE Categories SET Name = 'Burritos', Sort_Order = 2, Status = 1 WHERE Slug = 'burritos';
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'burritos' AND ct.Lang = 'en') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'en', 'Burritos' FROM Categories WHERE Slug = 'burritos';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'burritos' AND ct.Lang = 'es') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'es', 'Burritos' FROM Categories WHERE Slug = 'burritos';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Categories WHERE Slug = 'sides') THEN
    INSERT INTO Categories (Name, Slug, Sort_Order, Status) VALUES ('Sides', 'sides', 3, 1);
    END IF;
    UPDATE Categories SET Name = 'Sides', Sort_Order = 3, Status = 1 WHERE Slug = 'sides';
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'sides' AND ct.Lang = 'en') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'en', 'Sides' FROM Categories WHERE Slug = 'sides';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'sides' AND ct.Lang = 'es') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'es', 'Acompañamientos' FROM Categories WHERE Slug = 'sides';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Categories WHERE Slug = 'beverages') THEN
    INSERT INTO Categories (Name, Slug, Sort_Order, Status) VALUES ('Beverages', 'beverages', 4, 1);
    END IF;
    UPDATE Categories SET Name = 'Beverages', Sort_Order = 4, Status = 1 WHERE Slug = 'beverages';
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'beverages' AND ct.Lang = 'en') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'en', 'Beverages' FROM Categories WHERE Slug = 'beverages';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Category_Translations ct JOIN Categories c ON c.Id = ct.Category_Id WHERE c.Slug = 'beverages' AND ct.Lang = 'es') THEN
    INSERT INTO Category_Translations (Category_Id, Lang, Name) SELECT Id, 'es', 'Bebidas' FROM Categories WHERE Slug = 'beverages';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Angus beef patty') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Angus beef patty', 2.50, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Angus beef patty' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Angus beef patty' FROM Ingredients WHERE Name = 'Angus beef patty';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Angus beef patty' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Carne Angus' FROM Ingredients WHERE Name = 'Angus beef patty';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Aged cheddar') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Aged cheddar', 1.00, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Aged cheddar' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Aged cheddar' FROM Ingredients WHERE Name = 'Aged cheddar';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Aged cheddar' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Queso cheddar añejo' FROM Ingredients WHERE Name = 'Aged cheddar';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Crispy bacon') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Crispy bacon', 1.50, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Crispy bacon' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Crispy bacon' FROM Ingredients WHERE Name = 'Crispy bacon';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Crispy bacon' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Tocino crujiente' FROM Ingredients WHERE Name = 'Crispy bacon';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Caramelized onions') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Caramelized onions', 0.00, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Caramelized onions' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Caramelized onions' FROM Ingredients WHERE Name = 'Caramelized onions';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Caramelized onions' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Cebolla caramelizada' FROM Ingredients WHERE Name = 'Caramelized onions';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Pickles') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Pickles', 0.00, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Pickles' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Pickles' FROM Ingredients WHERE Name = 'Pickles';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Pickles' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Pepinillos' FROM Ingredients WHERE Name = 'Pickles';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Jalapeños') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Jalapeños', 0.50, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Jalapeños' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Jalapeños' FROM Ingredients WHERE Name = 'Jalapeños';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Jalapeños' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Jalapeños' FROM Ingredients WHERE Name = 'Jalapeños';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Rice') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Rice', 0.00, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Rice' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Rice' FROM Ingredients WHERE Name = 'Rice';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Rice' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Arroz' FROM Ingredients WHERE Name = 'Rice';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Black beans') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Black beans', 0.00, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Black beans' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Black beans' FROM Ingredients WHERE Name = 'Black beans';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Black beans' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Frijoles negros' FROM Ingredients WHERE Name = 'Black beans';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Guacamole') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Guacamole', 1.50, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Guacamole' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Guacamole' FROM Ingredients WHERE Name = 'Guacamole';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Guacamole' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Guacamole' FROM Ingredients WHERE Name = 'Guacamole';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Salsa') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Salsa', 0.00, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Salsa' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Salsa' FROM Ingredients WHERE Name = 'Salsa';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Salsa' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Salsa' FROM Ingredients WHERE Name = 'Salsa';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Ingredients WHERE Name = 'Sour cream') THEN
    INSERT INTO Ingredients (Name, Extra_Price, Status) VALUES ('Sour cream', 0.75, 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Sour cream' AND it.Lang = 'en') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'en', 'Sour cream' FROM Ingredients WHERE Name = 'Sour cream';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM Ingredient_Translations it JOIN Ingredients i ON i.Id = it.Ingredient_Id WHERE i.Name = 'Sour cream' AND it.Lang = 'es') THEN
    INSERT INTO Ingredient_Translations (Ingredient_Id, Lang, Name) SELECT Id, 'es', 'Crema' FROM Ingredients WHERE Name = 'Sour cream';
    END IF;


    -- Double Burger
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Double Burger', 'Two smashed patties, double cheddar, house sauce.', '/menu/double-burger.webp', 12.99, 1, 'SKU-B001', 4.16,
        48, 10, 15, 20, 980,
        1, 1, 1, 'active'
    FROM Categories WHERE Slug = 'burgers' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Double Burger', 'Two smashed patties, double cheddar, house sauce.'),
        (pid, 'es', 'Hamburguesa Doble', 'Dos carnes aplastadas, doble cheddar y salsa de la casa.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 0, 1, 1 FROM Ingredients WHERE Name = 'Angus beef patty';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 2, 1 FROM Ingredients WHERE Name = 'Aged cheddar';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Crispy bacon';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 4, 1 FROM Ingredients WHERE Name = 'Caramelized onions';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Pickles';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 3, 1, 6, 1 FROM Ingredients WHERE Name = 'Jalapeños';

    -- BBQ Bacon Burger
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'BBQ Bacon Burger', 'Smoky BBQ sauce, crispy bacon and aged cheddar.', '/menu/bbq-bacon-burger.webp', 11.49, 1, 'SKU-B002', 3.68,
        36, 10, 15, 20, 820,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burgers' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'BBQ Bacon Burger', 'Smoky BBQ sauce, crispy bacon and aged cheddar.'),
        (pid, 'es', 'Hamburguesa BBQ con Tocino', 'Salsa BBQ ahumada, tocino crujiente y cheddar añejo.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 0, 1, 1 FROM Ingredients WHERE Name = 'Angus beef patty';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 2, 1 FROM Ingredients WHERE Name = 'Aged cheddar';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Crispy bacon';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 4, 1 FROM Ingredients WHERE Name = 'Caramelized onions';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Pickles';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 3, 1, 6, 1 FROM Ingredients WHERE Name = 'Jalapeños';

    -- Stack Burger
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Stack Burger', 'Our signature stack with lettuce, tomato and pickles.', '/menu/stack-burger.webp', 10.49, 1, 'SKU-B003', 3.36,
        40, 10, 12, 18, 760,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burgers' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Stack Burger', 'Our signature stack with lettuce, tomato and pickles.'),
        (pid, 'es', 'Hamburguesa Stack', 'Nuestra clásica con lechuga, jitomate y pepinillos.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 0, 1, 1 FROM Ingredients WHERE Name = 'Angus beef patty';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 2, 1 FROM Ingredients WHERE Name = 'Aged cheddar';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Crispy bacon';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 4, 1 FROM Ingredients WHERE Name = 'Caramelized onions';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Pickles';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 3, 1, 6, 1 FROM Ingredients WHERE Name = 'Jalapeños';

    -- Spicy Burger
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Spicy Burger', 'Pepper jack, jalapeños and a chipotle kick.', '/menu/spicy-burger.webp', 10.99, 1, 'SKU-B004', 3.52,
        40, 10, 12, 18, 790,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burgers' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Spicy Burger', 'Pepper jack, jalapeños and a chipotle kick.'),
        (pid, 'es', 'Hamburguesa Picante', 'Queso pepper jack, jalapeños y un toque de chipotle.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 0, 1, 1 FROM Ingredients WHERE Name = 'Angus beef patty';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 2, 1 FROM Ingredients WHERE Name = 'Aged cheddar';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Crispy bacon';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 4, 1 FROM Ingredients WHERE Name = 'Caramelized onions';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Pickles';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 3, 1, 6, 1 FROM Ingredients WHERE Name = 'Jalapeños';

    -- Burrito Stack
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Burrito Stack', 'Loaded with rice, beans, salsa and grilled steak.', '/menu/burrito-stack.webp', 7.99, 1, 'SKU-R001', 2.56,
        22, 10, 10, 15, 720,
        1, 1, 1, 'active'
    FROM Categories WHERE Slug = 'burritos' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Burrito Stack', 'Loaded with rice, beans, salsa and grilled steak.'),
        (pid, 'es', 'Burrito Stack', 'Con arroz, frijoles, salsa y arrachera a la parrilla.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 1, 1 FROM Ingredients WHERE Name = 'Rice';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Black beans';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Guacamole';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 4, 1 FROM Ingredients WHERE Name = 'Salsa';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Sour cream';

    -- Chicken Burrito
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Chicken Burrito', 'Grilled chicken, beans and creamy chipotle sauce.', '/menu/chicken-burrito.webp', 8.49, 1, 'SKU-R002', 2.72,
        8, 10, 10, 15, 690,
        1, 1, 1, 'active'
    FROM Categories WHERE Slug = 'burritos' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Chicken Burrito', 'Grilled chicken, beans and creamy chipotle sauce.'),
        (pid, 'es', 'Burrito de Pollo', 'Pollo a la parrilla, frijoles y cremosa salsa chipotle.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 1, 1 FROM Ingredients WHERE Name = 'Rice';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Black beans';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Guacamole';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 4, 1 FROM Ingredients WHERE Name = 'Salsa';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Sour cream';

    -- Spicy Beef Burrito
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Spicy Beef Burrito', 'Seasoned beef, pepper jack and fiery salsa roja.', '/menu/spicy-beef-burrito.webp', 8.99, 1, 'SKU-R003', 2.88,
        40, 10, 10, 15, 740,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burritos' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Spicy Beef Burrito', 'Seasoned beef, pepper jack and fiery salsa roja.'),
        (pid, 'es', 'Burrito de Res Picante', 'Res sazonada, queso pepper jack y salsa roja picosa.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 1, 1 FROM Ingredients WHERE Name = 'Rice';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Black beans';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Guacamole';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 4, 1 FROM Ingredients WHERE Name = 'Salsa';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Sour cream';

    -- Veggie Burrito
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Veggie Burrito', 'Grilled peppers, beans, rice and fresh guacamole.', '/menu/veggie-burrito.webp', 7.49, 1, 'SKU-R004', 2.40,
        40, 10, 10, 15, 610,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burritos' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Veggie Burrito', 'Grilled peppers, beans, rice and fresh guacamole.'),
        (pid, 'es', 'Burrito Vegetariano', 'Pimientos asados, frijoles, arroz y guacamole fresco.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 1, 1 FROM Ingredients WHERE Name = 'Rice';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Black beans';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Guacamole';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 4, 1 FROM Ingredients WHERE Name = 'Salsa';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Sour cream';

    -- Cheese Bites
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Cheese Bites', 'Golden, crunchy bites with melty cheese inside.', '/menu/cheese-bites.webp', 4.79, 1, 'SKU-S001', 1.53,
        0, 10, 6, 8, 450,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'sides' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Cheese Bites', 'Golden, crunchy bites with melty cheese inside.'),
        (pid, 'es', 'Bocados de Queso', 'Bocados dorados y crujientes con queso derretido.');

    -- Fries
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Fries', 'Crispy fries with sea salt.', '/menu/fries.webp', 3.49, 1, 'SKU-S002', 1.12,
        40, 10, 5, 7, 380,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'sides' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Fries', 'Crispy fries with sea salt.'),
        (pid, 'es', 'Papas a la Francesa', 'Papas crujientes con sal de mar.');

    -- Onion Rings
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Onion Rings', 'Thick-cut rings in a golden beer batter.', '/menu/onion-rings.webp', 4.29, 1, 'SKU-S003', 1.37,
        40, 10, 6, 8, 410,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'sides' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Onion Rings', 'Thick-cut rings in a golden beer batter.'),
        (pid, 'es', 'Aros de Cebolla', 'Aros gruesos en un dorado rebozado de cerveza.');

    -- Nachos
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Nachos', 'Tortilla chips with queso, jalapeños and pico de gallo.', '/menu/nachos.webp', 5.49, 1, 'SKU-S004', 1.76,
        40, 10, 6, 9, 520,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'sides' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Nachos', 'Tortilla chips with queso, jalapeños and pico de gallo.'),
        (pid, 'es', 'Nachos', 'Totopos con queso, jalapeños y pico de gallo.');

    -- Iced Horchata
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Iced Horchata', 'Sweet cinnamon rice milk served over ice.', '/menu/iced-horchata.jpg', 3.49, 1, 'SKU-D001', 1.12,
        90, 10, 1, 2, 260,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'beverages' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Iced Horchata', 'Sweet cinnamon rice milk served over ice.'),
        (pid, 'es', 'Horchata Helada', 'Dulce leche de arroz con canela servida con hielo.');

    -- Milkshake
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Milkshake', 'Vanilla bean shake topped with whipped cream.', '/menu/milkshake.webp', 4.99, 1, 'SKU-D002', 1.60,
        30, 10, 4, 5, 540,
        1, 1, 0, 'active'
    FROM Categories WHERE Slug = 'beverages' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Milkshake', 'Vanilla bean shake topped with whipped cream.'),
        (pid, 'es', 'Malteada', 'Malteada de vainilla con crema batida.');

    -- Lemonade
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Lemonade', 'Fresh-squeezed lemonade over ice.', '/menu/lemonade.webp', 2.99, 1, 'SKU-D003', 0.96,
        40, 10, 1, 2, 120,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'beverages' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Lemonade', 'Fresh-squeezed lemonade over ice.'),
        (pid, 'es', 'Limonada', 'Limonada recién exprimida con hielo.');

    -- Iced Tea
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Iced Tea', 'Black tea, brewed daily and lightly sweetened.', '/menu/iced-tea.webp', 2.79, 1, 'SKU-D004', 0.89,
        40, 10, 1, 2, 90,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'beverages' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Iced Tea', 'Black tea, brewed daily and lightly sweetened.'),
        (pid, 'es', 'Té Helado', 'Té negro preparado a diario, ligeramente dulce.');

    -- Soda
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Soda', 'Ice-cold fountain soda.', '/menu/soda.webp', 2.49, 1, 'SKU-D005', 0.80,
        40, 10, 1, 1, 150,
        1, 0, 0, 'active'
    FROM Categories WHERE Slug = 'beverages' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Soda', 'Ice-cold fountain soda.'),
        (pid, 'es', 'Refresco', 'Refresco de fuente bien frío.');

    -- Crispy Chicken Burger
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Crispy Chicken Burger', 'Crunchy chicken breast with slaw and pickles.', '/menu/crispy-chicken-burger.webp', 9.99, 1, 'SKU-B005', 3.20,
        40, 10, 12, 18, 860,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burgers' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Crispy Chicken Burger', 'Crunchy chicken breast with slaw and pickles.'),
        (pid, 'es', 'Hamburguesa de Pollo Crujiente', 'Pechuga de pollo crujiente con ensalada de col y pepinillos.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 1, 1 FROM Ingredients WHERE Name = 'Aged cheddar';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Crispy bacon';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Caramelized onions';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 4, 1 FROM Ingredients WHERE Name = 'Pickles';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 3, 1, 5, 1 FROM Ingredients WHERE Name = 'Jalapeños';

    -- Baja Fish Burger
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Baja Fish Burger', 'Battered white fish, cabbage and chipotle sauce. Contains fish.', '/menu/baja-fish-burger.webp', 10.49, 1, 'SKU-B006', 3.36,
        40, 10, 12, 18, 780,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burgers' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Baja Fish Burger', 'Battered white fish, cabbage and chipotle sauce. Contains fish.'),
        (pid, 'es', 'Hamburguesa Baja de Pescado', 'Pescado blanco empanizado, col y salsa chipotle. Contiene pescado.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 1, 1 FROM Ingredients WHERE Name = 'Aged cheddar';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Crispy bacon';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Caramelized onions';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 4, 1 FROM Ingredients WHERE Name = 'Pickles';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 3, 1, 5, 1 FROM Ingredients WHERE Name = 'Jalapeños';

    -- Carnitas Burrito
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Carnitas Burrito', 'Slow-cooked pork, pinto beans and green salsa.', '/menu/carnitas-burrito.webp', 8.99, 1, 'SKU-R005', 2.88,
        40, 10, 10, 15, 820,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burritos' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Carnitas Burrito', 'Slow-cooked pork, pinto beans and green salsa.'),
        (pid, 'es', 'Burrito de Carnitas', 'Cerdo cocido a fuego lento, frijoles pintos y salsa verde.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 1, 1 FROM Ingredients WHERE Name = 'Rice';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Black beans';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Guacamole';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 4, 1 FROM Ingredients WHERE Name = 'Salsa';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Sour cream';

    -- Baja Shrimp Burrito
    INSERT INTO Products (Category_Id, Name, Description, Image, Price, Status, Sku, Cost, Stock, Low_Stock_Threshold,
        Prep_Time_Min, Prep_Time_Max, Calories, Is_Available, Is_Featured, Allow_Customization, Publish_Status)
    SELECT Id, 'Baja Shrimp Burrito', 'Grilled shrimp, avocado, cabbage and chipotle sauce. Contains shellfish.', '/menu/baja-shrimp-burrito.webp', 9.99, 1, 'SKU-R006', 3.20,
        40, 10, 10, 15, 740,
        1, 0, 1, 'active'
    FROM Categories WHERE Slug = 'burritos' RETURNING Id INTO pid;
    INSERT INTO Product_Translations (Product_Id, Lang, Name, Description) VALUES
        (pid, 'en', 'Baja Shrimp Burrito', 'Grilled shrimp, avocado, cabbage and chipotle sauce. Contains shellfish.'),
        (pid, 'es', 'Burrito Baja de Camarón', 'Camarón a la parrilla, aguacate, col y salsa chipotle. Contiene mariscos.');
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 1, 1 FROM Ingredients WHERE Name = 'Rice';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 2, 1, 2, 1 FROM Ingredients WHERE Name = 'Black beans';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 3, 1 FROM Ingredients WHERE Name = 'Guacamole';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 1, 3, 1, 4, 1 FROM Ingredients WHERE Name = 'Salsa';
    INSERT INTO Product_Ingredients (Product_Id, Ingredient_Id, Default_Ingredients, Max_Ingredients, Is_Removable, Sort_Order, Status)
        SELECT pid, Id, 0, 2, 1, 5, 1 FROM Ingredients WHERE Name = 'Sour cream';

END IF;
END
$seed$;

-- Starting inventory for the seed ingredients (migration 011); only rows nobody edited yet.
UPDATE Ingredients SET Group_Name='proteins', Unit='pcs', Cost=1.20, Stock=140, Reorder_Threshold=40 WHERE Group_Name='other' AND Name='Angus beef patty';
UPDATE Ingredients SET Group_Name='dairy',    Unit='pcs', Cost=0.18, Stock=18,  Reorder_Threshold=30 WHERE Group_Name='other' AND Name='Aged cheddar';
UPDATE Ingredients SET Group_Name='proteins', Unit='kg',  Cost=9.80, Stock=4.2, Reorder_Threshold=2  WHERE Group_Name='other' AND Name='Crispy bacon';
UPDATE Ingredients SET Group_Name='produce',  Unit='kg',  Cost=1.10, Stock=3,   Reorder_Threshold=1.5 WHERE Group_Name='other' AND Name='Caramelized onions';
UPDATE Ingredients SET Group_Name='produce',  Unit='kg',  Cost=2.10, Stock=5,   Reorder_Threshold=1.5 WHERE Group_Name='other' AND Name='Pickles';
UPDATE Ingredients SET Group_Name='produce',  Unit='kg',  Cost=3.40, Stock=2.5, Reorder_Threshold=1.5 WHERE Group_Name='other' AND Name LIKE 'Jalape%';
UPDATE Ingredients SET Group_Name='grains',   Unit='kg',  Cost=1.30, Stock=20,  Reorder_Threshold=5  WHERE Group_Name='other' AND Name='Rice';
UPDATE Ingredients SET Group_Name='grains',   Unit='kg',  Cost=1.80, Stock=0,   Reorder_Threshold=5  WHERE Group_Name='other' AND Name='Black beans';
UPDATE Ingredients SET Group_Name='sauces',   Unit='kg',  Cost=6.50, Stock=3,   Reorder_Threshold=2  WHERE Group_Name='other' AND Name='Guacamole';
UPDATE Ingredients SET Group_Name='sauces',   Unit='L',   Cost=2.60, Stock=9,   Reorder_Threshold=3  WHERE Group_Name='other' AND Name='Salsa';
UPDATE Ingredients SET Group_Name='dairy',    Unit='kg',  Cost=3.20, Stock=1.1, Reorder_Threshold=2  WHERE Group_Name='other' AND Name='Sour cream';
