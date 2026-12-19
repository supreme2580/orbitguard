CREATE TABLE `agent_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	`agent_mode` text NOT NULL,
	`error_code` text,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `approved_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`hostname` text NOT NULL,
	`approval_type` text NOT NULL,
	`approved_at` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `approved_recipients` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`provider_origin` text NOT NULL,
	`network` text NOT NULL,
	`public_address` text NOT NULL,
	`approved_by_owner_at` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mission_services` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`service_key` text NOT NULL,
	`http_method` text NOT NULL,
	`route_template` text NOT NULL,
	`resource_type` text DEFAULT 'http' NOT NULL,
	`tool_name` text,
	`trust` text NOT NULL,
	`price_units` integer NOT NULL,
	`pay_to` text NOT NULL,
	`seller_owner` text NOT NULL,
	`listing_id` text NOT NULL,
	`params` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`max_calls` integer NOT NULL,
	`requires_url_approval` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `missions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`goal` text NOT NULL,
	`status` text NOT NULL,
	`total_budget_units` integer NOT NULL,
	`max_per_request_units` integer NOT NULL,
	`spent_units` integer DEFAULT 0 NOT NULL,
	`reserved_units` integer DEFAULT 0 NOT NULL,
	`max_purchases` integer DEFAULT 3 NOT NULL,
	`allow_settled_listings` integer DEFAULT false NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`approved_at` text,
	`started_at` text,
	`completed_at` text,
	`policy_version` integer DEFAULT 1 NOT NULL,
	`report_id` text
);
--> statement-breakpoint
CREATE TABLE `payment_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`request_id` text NOT NULL,
	`provider_origin` text NOT NULL,
	`service_key` text NOT NULL,
	`http_method` text NOT NULL,
	`route` text NOT NULL,
	`resource_url` text,
	`amount_units` integer NOT NULL,
	`asset_contract` text NOT NULL,
	`network` text NOT NULL,
	`scheme` text NOT NULL,
	`pay_to_public_address` text NOT NULL,
	`status` text NOT NULL,
	`denial_code` text,
	`payment_response_header` text,
	`transaction_hash` text,
	`chain_verified` integer,
	`chain_ledger` integer,
	`provider_response_digest` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`body_markdown` text NOT NULL,
	`sources` text NOT NULL,
	`agent_mode` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `run_events` (
	`id` text PRIMARY KEY NOT NULL,
	`mission_id` text NOT NULL,
	`run_id` text,
	`payment_attempt_id` text,
	`event_type` text NOT NULL,
	`status` text NOT NULL,
	`message` text NOT NULL,
	`metadata` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`mission_id`) REFERENCES `missions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`payment_attempt_id`) REFERENCES `payment_attempts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `agent_runs_mission_idx` ON `agent_runs` (`mission_id`);--> statement-breakpoint
CREATE INDEX `approved_domains_mission_idx` ON `approved_domains` (`mission_id`);--> statement-breakpoint
CREATE INDEX `approved_recipients_mission_idx` ON `approved_recipients` (`mission_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `approved_recipients_unique` ON `approved_recipients` (`mission_id`,`provider_origin`,`network`,`public_address`);--> statement-breakpoint
CREATE INDEX `mission_services_mission_idx` ON `mission_services` (`mission_id`);--> statement-breakpoint
CREATE INDEX `missions_status_idx` ON `missions` (`status`);--> statement-breakpoint
CREATE INDEX `missions_created_at_idx` ON `missions` (`created_at`);--> statement-breakpoint
CREATE INDEX `payment_attempts_mission_idx` ON `payment_attempts` (`mission_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_attempts_request_id_idx` ON `payment_attempts` (`request_id`);--> statement-breakpoint
CREATE INDEX `payment_attempts_status_idx` ON `payment_attempts` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `reports_mission_idx` ON `reports` (`mission_id`);--> statement-breakpoint
CREATE INDEX `run_events_mission_idx` ON `run_events` (`mission_id`);--> statement-breakpoint
CREATE INDEX `run_events_created_at_idx` ON `run_events` (`created_at`);