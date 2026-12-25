ALTER TABLE `apartment_subscribers` ADD `broker_legal_name` varchar(160);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `broker_tax_id` varchar(10);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `broker_pay_by` varchar(10);--> statement-breakpoint
ALTER TABLE `apartment_subscribers` ADD `broker_pay_note` varchar(200);