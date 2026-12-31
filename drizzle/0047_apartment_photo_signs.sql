ALTER TABLE `apartment_photos` ADD `sign_words` text;--> statement-breakpoint
ALTER TABLE `apartment_photos` ADD `sign_read_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_photos` ADD `sign_tries` int DEFAULT 0 NOT NULL;