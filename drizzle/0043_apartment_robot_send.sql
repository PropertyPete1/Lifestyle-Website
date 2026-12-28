ALTER TABLE `apartment_robot_messages` ADD `not_before` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_robot_messages` ADD `wait_ms` int;--> statement-breakpoint
ALTER TABLE `apartment_robot_messages` ADD `on_sent` text;