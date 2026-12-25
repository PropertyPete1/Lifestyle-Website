ALTER TABLE `apartment_commission_history` MODIFY COLUMN `via` enum('edit','bulk','sheet','report') NOT NULL DEFAULT 'edit';--> statement-breakpoint
ALTER TABLE `apartment_commission_history` ADD `as_of` varchar(10);--> statement-breakpoint
ALTER TABLE `apartment_commission_history` ADD `applied` boolean DEFAULT true NOT NULL;