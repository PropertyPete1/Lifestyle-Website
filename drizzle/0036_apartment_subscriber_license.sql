ALTER TABLE `apartment_subscribers` ADD `license_state` enum('unchecked','active','review','approved','declined','inactive') DEFAULT 'unchecked' NOT NULL;--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `license_checked_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `license_note` varchar(300);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `license_holder_name` varchar(190);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `license_expires_on` varchar(10);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `email_opt_out_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `email_token` varchar(64);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `campaign_person_id` varchar(80);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `campaign_tag` varchar(60);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `campaign_synced_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD CONSTRAINT `idx_apartment_subscribers_license` UNIQUE(`license_number`);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD CONSTRAINT `idx_apartment_subscribers_email_token` UNIQUE(`email_token`);--> statement-breakpoint
CREATE INDEX `idx_apartment_subscribers_license_state` ON `apartment_subscribers` (`license_state`);