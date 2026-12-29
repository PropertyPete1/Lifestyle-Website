ALTER TABLE `apartment_leases` ADD `cancelled_at` timestamp;--> statement-breakpoint
ALTER TABLE `apartment_leases` ADD `cancelled_by_name` varchar(190);