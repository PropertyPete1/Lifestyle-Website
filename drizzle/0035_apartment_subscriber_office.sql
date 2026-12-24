CREATE TABLE `apartment_subscriber_pay` (
	`id` int AUTO_INCREMENT NOT NULL,
	`subscriber_id` int NOT NULL,
	`community_id` int NOT NULL,
	`commission_percent` int,
	`commission_escort_percent` int,
	`commission_flat` int,
	`commission_bonus` int,
	`commission_basis` enum('market_rent','net_effective','flat','unknown') NOT NULL DEFAULT 'unknown',
	`commission_notes` text,
	`confirmed_on` varchar(10),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_subscriber_pay_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_apartment_subscriber_pay_one` UNIQUE(`subscriber_id`,`community_id`)
);
--> statement-breakpoint
ALTER TABLE `apartment_client_lists` ADD `subscriber_id` int;--> statement-breakpoint
ALTER TABLE `apartment_inquiries` ADD `subscriber_id` int;--> statement-breakpoint
ALTER TABLE `apartment_lead_forms` ADD `subscriber_id` int;--> statement-breakpoint
ALTER TABLE `apartment_leases` ADD `subscriber_id` int;--> statement-breakpoint
ALTER TABLE `apartment_leasing_docs` ADD `subscriber_id` int;--> statement-breakpoint
CREATE INDEX `idx_apartment_client_lists_subscriber` ON `apartment_client_lists` (`subscriber_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_inquiries_subscriber` ON `apartment_inquiries` (`subscriber_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_lead_forms_subscriber` ON `apartment_lead_forms` (`subscriber_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_leases_subscriber` ON `apartment_leases` (`subscriber_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_leasing_docs_subscriber` ON `apartment_leasing_docs` (`subscriber_id`,`created_at`);