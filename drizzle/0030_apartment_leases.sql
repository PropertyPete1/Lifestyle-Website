CREATE TABLE `apartment_leases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`locator_team_id` int NOT NULL,
	`community_id` int,
	`community_name` varchar(190) NOT NULL,
	`client_name` varchar(190) NOT NULL,
	`client_email` varchar(320),
	`client_phone` varchar(40),
	`fub_person_id` varchar(80),
	`unit` varchar(40),
	`move_in_date` varchar(10),
	`rent_cents` int,
	`commission_cents` int,
	`signed_at` timestamp NOT NULL DEFAULT (now()),
	`confirmation_sent_at` timestamp,
	`invoice_sent_at` timestamp,
	`invoice_number` varchar(40),
	`paid_at` timestamp,
	`paid_cents` int,
	`entered_in_qb_at` timestamp,
	`entered_in_qb_by_name` varchar(190),
	`fub_deal_id` varchar(80),
	`fub_stage` varchar(40),
	`fub_status` enum('pending','synced','failed') NOT NULL DEFAULT 'pending',
	`fub_error` varchar(500),
	`fub_attempts` int NOT NULL DEFAULT 0,
	`fub_synced_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_leases_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_apartment_leases_locator` ON `apartment_leases` (`locator_team_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_leases_fub` ON `apartment_leases` (`fub_status`,`updated_at`);