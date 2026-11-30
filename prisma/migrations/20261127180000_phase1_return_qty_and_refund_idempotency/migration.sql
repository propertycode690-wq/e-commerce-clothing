-- Add return item quantity tracking to returns table
ALTER TABLE `returns` ADD COLUMN `quantity` INTEGER NOT NULL DEFAULT 1;
