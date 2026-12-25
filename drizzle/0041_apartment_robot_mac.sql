ALTER TABLE `apartment_robot_messages` MODIFY COLUMN `status` enum('practice','draft','approved','sent','dropped','received','open','done','rehearsed') NOT NULL;--> statement-breakpoint
ALTER TABLE `apartment_robot_messages` ADD `handed_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_robot_messages` ADD `mac_ref` varchar(80);--> statement-breakpoint
ALTER TABLE `apartment_robot_messages` ADD CONSTRAINT `idx_apartment_robot_messages_mac_ref` UNIQUE(`mac_ref`);