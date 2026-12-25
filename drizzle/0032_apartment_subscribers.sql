CREATE TABLE `apartment_subscribers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(190) NOT NULL,
	`email` varchar(320) NOT NULL,
	`phone_e164` varchar(20) NOT NULL,
	`brokerage_name` varchar(120),
	`brokerage_license` varchar(10),
	`broker_name` varchar(120),
	`broker_phone` varchar(20),
	`broker_email` varchar(320),
	`broker_address_line` varchar(160),
	`broker_city_line` varchar(120),
	`status` enum('none','trialing','active','past_due','canceled') NOT NULL DEFAULT 'none',
	`period_ends_at` timestamp,
	`past_due_since` timestamp,
	`billing_customer_id` varchar(120),
	`billing_subscription_id` varchar(120),
	`crm_kind` enum('none','follow_up_boss') NOT NULL DEFAULT 'none',
	`crm_key_cipher` text,
	`crm_key_last4` varchar(4),
	`crm_connected_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_subscribers_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_apartment_subscribers_phone` UNIQUE(`phone_e164`),
	CONSTRAINT `idx_apartment_subscribers_email` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE INDEX `idx_apartment_subscribers_billing` ON `apartment_subscribers` (`billing_customer_id`);