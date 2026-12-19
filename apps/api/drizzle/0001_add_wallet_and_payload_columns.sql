ALTER TABLE `missions` ADD `payment_wallet` text DEFAULT 'demo' NOT NULL;--> statement-breakpoint
ALTER TABLE `missions` ADD `payment_wallet_address` text;--> statement-breakpoint
ALTER TABLE `payment_attempts` ADD `response_payload` text;