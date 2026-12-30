CREATE INDEX orders_status ON orders (status);
ALTER TABLE orders ADD COLUMN paid FLOAT;
