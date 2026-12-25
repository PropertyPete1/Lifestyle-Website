CREATE TABLE `apartment_robot_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`thread_id` int NOT NULL,
	`direction` enum('out','in','note') NOT NULL,
	`kind` enum('text','tell_peter','guest_card') NOT NULL DEFAULT 'text',
	`body` text NOT NULL,
	`why` varchar(300),
	`status` enum('practice','draft','approved','sent','dropped','received','open','done') NOT NULL,
	`counts` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`settled_at` timestamp,
	CONSTRAINT `apartment_robot_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `apartment_robot_threads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`inquiry_id` int,
	`locator_team_id` int,
	`name` varchar(190) NOT NULL,
	`phone_e164` varchar(20) NOT NULL,
	`sandbox` boolean NOT NULL DEFAULT false,
	`stage` enum('new','hello_sent','list_sent','tour_wanted','tour_set','followed_up','with_peter','stopped') NOT NULL DEFAULT 'new',
	`paused` boolean NOT NULL DEFAULT false,
	`opted_out_at` timestamp,
	`last_in_at` timestamp,
	`last_out_at` timestamp,
	`nudges` int NOT NULL DEFAULT 0,
	`list_picks` text,
	`list_token` varchar(64),
	`tour_community_id` int,
	`tour_community` varchar(190),
	`tour_escort_only` boolean NOT NULL DEFAULT false,
	`tour_guest_card_sent` boolean NOT NULL DEFAULT false,
	`tour_when` varchar(120),
	`tour_at` timestamp,
	`waiting_on` varchar(300),
	`next_check_at` timestamp NOT NULL DEFAULT (now()),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `apartment_robot_threads_id` PRIMARY KEY(`id`),
	CONSTRAINT `idx_apartment_robot_threads_phone` UNIQUE(`phone_e164`)
);
--> statement-breakpoint
CREATE INDEX `idx_apartment_robot_messages_thread` ON `apartment_robot_messages` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_robot_messages_status` ON `apartment_robot_messages` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_robot_threads_due` ON `apartment_robot_threads` (`paused`,`next_check_at`);--> statement-breakpoint
CREATE INDEX `idx_apartment_robot_threads_inquiry` ON `apartment_robot_threads` (`inquiry_id`);