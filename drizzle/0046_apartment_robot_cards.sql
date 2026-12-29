CREATE TABLE `apartment_robot_cards` (
	`id` int AUTO_INCREMENT NOT NULL,
	`thread_id` int NOT NULL,
	`community_id` int NOT NULL,
	`community` varchar(190) NOT NULL,
	`to_email` varchar(320),
	`subject` varchar(300) NOT NULL,
	`body` text NOT NULL,
	`status` enum('draft','approved','sent','dropped','no_address') NOT NULL,
	`why` varchar(300),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`approved_at` timestamp,
	`handed_at` timestamp,
	`sent_at` timestamp,
	CONSTRAINT `apartment_robot_cards_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_apartment_robot_cards_once` UNIQUE(`thread_id`,`community_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_apartment_robot_cards_status` ON `apartment_robot_cards` (`status`,`created_at`);