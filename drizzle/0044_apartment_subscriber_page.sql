ALTER TABLE `apartment_subscribers` ADD `page_slug` varchar(60);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD CONSTRAINT `idx_apartment_subscribers_page_slug` UNIQUE(`page_slug`);