CREATE TABLE `apartment_subscriber_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`subscriber_id` int NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`expires_at` timestamp NOT NULL,
	`revoked_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_subscriber_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_apartment_subscriber_sessions_token` UNIQUE(`token_hash`)
);
--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `license_number` varchar(10);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `terms_agreed_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `trial_started_at` timestamp;--> statement-breakpoint
CREATE INDEX `idx_apartment_subscriber_sessions_subscriber` ON `apartment_subscriber_sessions` (`subscriber_id`);