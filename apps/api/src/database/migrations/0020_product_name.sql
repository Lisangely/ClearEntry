ALTER TABLE `products` ADD COLUMN `product_name` text;
--> statement-breakpoint
CREATE INDEX `products_product_name_idx` ON `products` (`product_name`);
