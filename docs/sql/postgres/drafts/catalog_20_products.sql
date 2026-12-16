-- DRAFT: 20-product catalog (F-00 catalog work, taken by F-07). NOT A MIGRATION.
--
-- Lives in drafts/ on purpose: scripts/migrate.py reads only migrations/, so nothing applies it by
-- accident. Never run it on production or any database without review (Jesus moves it to
-- migrations/ himself, with the next free number, or applies it by hand). It has not been run on
-- any database yet. docs/blocked.md, Q2: prices of the existing products stay as the app has them.
--
-- What it does (idempotent: running it twice changes nothing the second time):
--   1. renames "Overkill Double Burger" -> "Double Burger" and "Classic Milkshake" -> "Milkshake",
--      including the EN and ES translations (descriptions stay);
--   2. points the 16 products that have a Figma photo to the WebP in frontend/public/menu/ (only
--      where Image still holds the old JPG, so an image an admin changed is not overwritten);
--   3. adds Crispy Chicken Burger, Baja Fish Burger, Carnitas Burrito and Baja Shrimp Burrito with
--      EN/ES text. Prices are the Figma proposals (confirm with Q2). Calories, prep times, stock 40,
--      cost (32% of the price) and the ingredient lists are placeholders to confirm: ingredients
--      come only from existing rows (there is no chicken, fish, pork or shrimp ingredient yet, so
--      the burgers start without a patty row). The two seafood products say "Contains fish." and
--      "Contains shellfish." in their description, which the product screen shows (ES too).
-- What it does not do: it keeps Iced Horchata (hiding it is ask-first), keeps the category slug
-- `beverages`, adds no taco and no category, hard-deletes nothing, and changes no price.
-- Iced Horchata has no Figma photo, so it keeps /menu/iced-horchata.jpg.

DO $catalog20$
DECLARE pid INT;
BEGIN
    UPDATE Product_Translations SET Name = 'Double Burger' WHERE Lang = 'en' AND Name = 'Overkill Double Burger'
        AND Product_Id IN (SELECT Id FROM Products WHERE Name = 'Overkill Double Burger');
    UPDATE Product_Translations SET Name = 'Hamburguesa Doble' WHERE Lang = 'es' AND Name = 'Hamburguesa Overkill Doble'
        AND Product_Id IN (SELECT Id FROM Products WHERE Name = 'Overkill Double Burger');
    UPDATE Products SET Name = 'Double Burger', Updated_At = now() WHERE Name = 'Overkill Double Burger';
    UPDATE Product_Translations SET Name = 'Milkshake' WHERE Lang = 'en' AND Name = 'Classic Milkshake'
        AND Product_Id IN (SELECT Id FROM Products WHERE Name = 'Classic Milkshake');
    UPDATE Product_Translations SET Name = 'Malteada' WHERE Lang = 'es' AND Name = 'Malteada Clásica'
        AND Product_Id IN (SELECT Id FROM Products WHERE Name = 'Classic Milkshake');
    UPDATE Products SET Name = 'Milkshake', Updated_At = now() WHERE Name = 'Classic Milkshake';
    -- Photos: only rows that still hold the old JPG.
    UPDATE Products SET Image = '/menu/double-burger.webp' WHERE Image = '/menu/overkill-double.jpg';
    UPDATE Products SET Image = '/menu/bbq-bacon-burger.webp' WHERE Image = '/menu/bbq-bacon.jpg';
    UPDATE Products SET Image = '/menu/stack-burger.webp' WHERE Image = '/menu/stack-burger.jpg';
    UPDATE Products SET Image = '/menu/spicy-burger.webp' WHERE Image = '/menu/spicy-burger.jpg';
    UPDATE Products SET Image = '/menu/burrito-stack.webp' WHERE Image = '/menu/burrito-stack.jpg';
    UPDATE Products SET Image = '/menu/chicken-burrito.webp' WHERE Image = '/menu/chicken-burrito.jpg';
    UPDATE Products SET Image = '/menu/spicy-beef-burrito.webp' WHERE Image = '/menu/spicy-beef-burrito.jpg';
    UPDATE Products SET Image = '/menu/veggie-burrito.webp' WHERE Image = '/menu/veggie-burrito.jpg';
    UPDATE Products SET Image = '/menu/cheese-bites.webp' WHERE Image = '/menu/cheese-bites.jpg';
    UPDATE Products SET Image = '/menu/fries.webp' WHERE Image = '/menu/fries.jpg';
    UPDATE Products SET Image = '/menu/onion-rings.webp' WHERE Image = '/menu/onion-rings.jpg';
    UPDATE Products SET Image = '/menu/nachos.webp' WHERE Image = '/menu/nachos.jpg';
    UPDATE Products SET Image = '/menu/milkshake.webp' WHERE Image = '/menu/classic-milkshake.jpg';
    UPDATE Products SET Image = '/menu/lemonade.webp' WHERE Image = '/menu/lemonade.jpg';
    UPDATE Products SET Image = '/menu/iced-tea.webp' WHERE Image = '/menu/iced-tea.jpg';
    UPDATE Products SET Image = '/menu/soda.webp' WHERE Image = '/menu/soda.jpg';

    IF NOT EXISTS (SELECT 1 FROM Products WHERE Name = 'Crispy Chicken Burger') THEN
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
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Products WHERE Name = 'Baja Fish Burger') THEN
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
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Products WHERE Name = 'Carnitas Burrito') THEN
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
    END IF;

    IF NOT EXISTS (SELECT 1 FROM Products WHERE Name = 'Baja Shrimp Burrito') THEN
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
$catalog20$;
