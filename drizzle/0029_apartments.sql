CREATE TABLE `apartment_client_lists` (
	`id` int AUTO_INCREMENT NOT NULL,
	`token` varchar(64) NOT NULL,
	`locator_team_id` int NOT NULL,
	`client_name` varchar(190) NOT NULL,
	`client_phone_e164` varchar(20),
	`client_email` varchar(320),
	`fub_person_id` varchar(80),
	`note` varchar(500),
	`picks` text NOT NULL,
	`loved` text,
	`last_loved_at` timestamp,
	`opened_at` timestamp,
	`open_count` int NOT NULL DEFAULT 0,
	`expires_at` timestamp,
	`revoked_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_client_lists_id` PRIMARY KEY(`id`),
	CONSTRAINT `apartment_client_lists_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `apartment_commission_history` (
	`id` int AUTO_INCREMENT NOT NULL,
	`community_id` int NOT NULL,
	`commission_percent` int,
	`commission_escort_percent` int,
	`commission_flat` int,
	`commission_bonus` int,
	`commission_basis` enum('market_rent','net_effective','flat','unknown') NOT NULL DEFAULT 'unknown',
	`commission_notes` text,
	`confirmed` boolean NOT NULL DEFAULT false,
	`set_by_team_id` int,
	`set_by_name` varchar(190),
	`via` enum('edit','bulk','sheet') NOT NULL DEFAULT 'edit',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_commission_history_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `apartment_communities` (
	`id` int AUTO_INCREMENT NOT NULL,
	`handle` varchar(16) NOT NULL,
	`name` varchar(190) NOT NULL,
	`management_company` varchar(190),
	`address` varchar(255) NOT NULL,
	`city` varchar(120) NOT NULL,
	`state` varchar(2) NOT NULL DEFAULT 'TX',
	`zip` varchar(10),
	`market` varchar(40) NOT NULL,
	`area_label` varchar(120),
	`lat` varchar(32),
	`lng` varchar(32),
	`website_url` text,
	`phone` varchar(40),
	`year_built` int,
	`beds_min` int,
	`beds_max` int,
	`rent_min` int,
	`rent_max` int,
	`sqft_min` int,
	`sqft_max` int,
	`amenities` text,
	`pet_policy` varchar(255),
	`specials` text,
	`specials_updated_at` timestamp,
	`accepts_broken_lease` boolean NOT NULL DEFAULT false,
	`accepts_eviction` boolean NOT NULL DEFAULT false,
	`accepts_low_credit` boolean NOT NULL DEFAULT false,
	`income_restricted` boolean NOT NULL DEFAULT false,
	`accepts_felony` boolean NOT NULL DEFAULT false,
	`accepts_misdemeanor` boolean NOT NULL DEFAULT false,
	`accepts_foreclosure` boolean NOT NULL DEFAULT false,
	`accepts_bankruptcy` boolean NOT NULL DEFAULT false,
	`second_chance_notes` text,
	`leasing_contact_name` varchar(190),
	`leasing_contact_email` varchar(320),
	`leasing_contact_phone` varchar(40),
	`commission_percent` int,
	`commission_escort_percent` int,
	`commission_flat` int,
	`commission_bonus` int,
	`commission_basis` enum('market_rent','net_effective','flat','unknown') NOT NULL DEFAULT 'unknown',
	`commission_notes` text,
	`commission_set_by_team_id` int,
	`commission_set_by_name` varchar(190),
	`commission_set_at` timestamp,
	`commission_confirmed` boolean NOT NULL DEFAULT false,
	`pays_locators` enum('yes','no','call_back'),
	`commission_confirmed_on` varchar(10),
	`source_key` varchar(64),
	`source` enum('manual','bulk','site') NOT NULL DEFAULT 'manual',
	`source_url` text,
	`last_sync_at` timestamp,
	`status` enum('draft','live','paused') NOT NULL DEFAULT 'draft',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_communities_id` PRIMARY KEY(`id`),
	CONSTRAINT `apartment_communities_handle_unique` UNIQUE(`handle`)
);
--> statement-breakpoint
CREATE TABLE `apartment_floorplans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`community_id` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`beds` int NOT NULL,
	`baths` varchar(8),
	`sqft` int,
	`rent_min` int,
	`rent_max` int,
	`available_count` int,
	`available_from` varchar(10),
	`source_key` varchar(190),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_floorplans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `apartment_import_keys` (
	`id` int AUTO_INCREMENT NOT NULL,
	`label` varchar(120) NOT NULL,
	`key_hash` varchar(64) NOT NULL,
	`last_used_at` timestamp,
	`revoked_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_import_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `apartment_import_keys_key_hash_unique` UNIQUE(`key_hash`)
);
--> statement-breakpoint
CREATE TABLE `apartment_inquiries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`community_id` int,
	`floorplan_id` int,
	`locator_team_id` int,
	`lead_form_id` int,
	`client_list_id` int,
	`name` varchar(190) NOT NULL,
	`phone_e164` varchar(20),
	`email` varchar(320),
	`move_in_date` varchar(10),
	`budget` int,
	`beds` varchar(20),
	`areas` varchar(255),
	`message` text,
	`answers` text,
	`consent_text` text,
	`source_code` varchar(120),
	`fub_status` enum('pending','synced','failed','skipped') NOT NULL DEFAULT 'pending',
	`fub_person_id` varchar(80),
	`fub_attempts` int NOT NULL DEFAULT 0,
	`fub_error` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_inquiries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `apartment_lead_forms` (
	`id` int AUTO_INCREMENT NOT NULL,
	`token` varchar(64) NOT NULL,
	`owner_team_id` int NOT NULL,
	`title` varchar(190) NOT NULL,
	`intro` varchar(500),
	`fields` text NOT NULL,
	`active` boolean NOT NULL DEFAULT true,
	`open_count` int NOT NULL DEFAULT 0,
	`submit_count` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_lead_forms_id` PRIMARY KEY(`id`),
	CONSTRAINT `apartment_lead_forms_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `apartment_leasing_docs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kind` enum('guest_card','lease_confirmation','apartment_invoice','listing_invoice') NOT NULL,
	`locator_team_id` int NOT NULL,
	`community_id` int,
	`client_name` varchar(190),
	`client_email` varchar(320),
	`client_phone` varchar(40),
	`fub_person_id` varchar(80),
	`invoice_number` varchar(40),
	`payload` mediumtext NOT NULL,
	`sent_to` varchar(320),
	`sent_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_leasing_docs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `apartment_photos` (
	`id` int AUTO_INCREMENT NOT NULL,
	`community_id` int NOT NULL,
	`floorplan_id` int,
	`source_url` text,
	`storage_key` text,
	`caption` varchar(190),
	`kind` enum('exterior','interior','amenity','floorplan','other') NOT NULL DEFAULT 'other',
	`sort_order` int NOT NULL DEFAULT 0,
	`width` int,
	`height` int,
	`active` boolean NOT NULL DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_photos_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `apartment_team_leads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(190) NOT NULL,
	`fub_user_id` varchar(80),
	`email` varchar(320),
	`phone_e164` varchar(20),
	`active` boolean NOT NULL DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `apartment_team_leads_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_apartment_client_lists_locator` ON `apartment_client_lists` (`locator_team_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_commission_history` ON `apartment_commission_history` (`community_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_communities_market` ON `apartment_communities` (`status`,`market`);--> statement-breakpoint
CREATE INDEX `idx_apartment_communities_city` ON `apartment_communities` (`city`);--> statement-breakpoint
CREATE INDEX `idx_apartment_communities_source_key` ON `apartment_communities` (`source_key`);--> statement-breakpoint
CREATE INDEX `idx_apartment_floorplans_community` ON `apartment_floorplans` (`community_id`,`beds`);--> statement-breakpoint
CREATE INDEX `idx_apartment_inquiries_locator` ON `apartment_inquiries` (`locator_team_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_inquiries_fub` ON `apartment_inquiries` (`fub_status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_lead_forms_owner` ON `apartment_lead_forms` (`owner_team_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_leasing_docs_locator` ON `apartment_leasing_docs` (`locator_team_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_leasing_docs_community` ON `apartment_leasing_docs` (`community_id`);--> statement-breakpoint
CREATE INDEX `idx_apartment_photos_community` ON `apartment_photos` (`community_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `idx_apartment_team_leads_fub` ON `apartment_team_leads` (`fub_user_id`);--> statement-breakpoint
CREATE INDEX `idx_apartment_team_leads_email` ON `apartment_team_leads` (`email`);