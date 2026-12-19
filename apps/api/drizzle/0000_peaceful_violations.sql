CREATE TABLE IF NOT EXISTS "agent_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"status" text NOT NULL,
	"started_at" text NOT NULL,
	"ended_at" text,
	"error_code" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approved_domains" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"hostname" text NOT NULL,
	"approval_type" text NOT NULL,
	"approved_at" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approved_recipients" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"provider_origin" text NOT NULL,
	"network" text NOT NULL,
	"public_address" text NOT NULL,
	"approved_by_owner_at" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mission_services" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"service_key" text NOT NULL,
	"http_method" text NOT NULL,
	"route_template" text NOT NULL,
	"resource_type" text DEFAULT 'http' NOT NULL,
	"tool_name" text,
	"trust" text NOT NULL,
	"price_units" bigint NOT NULL,
	"pay_to" text NOT NULL,
	"seller_owner" text NOT NULL,
	"listing_id" text NOT NULL,
	"params" text DEFAULT '{}' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"max_calls" integer NOT NULL,
	"requires_url_approval" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "missions" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"goal" text NOT NULL,
	"status" text NOT NULL,
	"total_budget_units" bigint NOT NULL,
	"max_per_request_units" bigint NOT NULL,
	"spent_units" bigint DEFAULT 0 NOT NULL,
	"reserved_units" bigint DEFAULT 0 NOT NULL,
	"max_purchases" integer DEFAULT 3 NOT NULL,
	"allow_settled_listings" boolean DEFAULT false NOT NULL,
	"expires_at" text NOT NULL,
	"created_at" text NOT NULL,
	"approved_at" text,
	"started_at" text,
	"completed_at" text,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"report_id" text,
	"payment_wallet" text DEFAULT 'demo' NOT NULL,
	"payment_wallet_address" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"request_id" text NOT NULL,
	"provider_origin" text NOT NULL,
	"service_key" text NOT NULL,
	"http_method" text NOT NULL,
	"route" text NOT NULL,
	"resource_url" text,
	"amount_units" bigint NOT NULL,
	"asset_contract" text NOT NULL,
	"network" text NOT NULL,
	"scheme" text NOT NULL,
	"pay_to_public_address" text NOT NULL,
	"status" text NOT NULL,
	"denial_code" text,
	"payment_response_header" text,
	"transaction_hash" text,
	"chain_verified" boolean,
	"chain_ledger" integer,
	"provider_response_digest" text,
	"response_payload" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reports" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"body_markdown" text NOT NULL,
	"sources" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "run_events" (
	"id" text PRIMARY KEY NOT NULL,
	"mission_id" text NOT NULL,
	"run_id" text,
	"payment_attempt_id" text,
	"event_type" text NOT NULL,
	"status" text NOT NULL,
	"message" text NOT NULL,
	"metadata" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "approved_domains" ADD CONSTRAINT "approved_domains_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "approved_recipients" ADD CONSTRAINT "approved_recipients_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mission_services" ADD CONSTRAINT "mission_services_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reports" ADD CONSTRAINT "reports_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "run_events" ADD CONSTRAINT "run_events_mission_id_missions_id_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."missions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_agent_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "run_events" ADD CONSTRAINT "run_events_payment_attempt_id_payment_attempts_id_fk" FOREIGN KEY ("payment_attempt_id") REFERENCES "public"."payment_attempts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_runs_mission_idx" ON "agent_runs" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approved_domains_mission_idx" ON "approved_domains" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approved_recipients_mission_idx" ON "approved_recipients" USING btree ("mission_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "approved_recipients_unique" ON "approved_recipients" USING btree ("mission_id","provider_origin","network","public_address");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mission_services_mission_idx" ON "mission_services" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "missions_status_idx" ON "missions" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "missions_created_at_idx" ON "missions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_attempts_mission_idx" ON "payment_attempts" USING btree ("mission_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payment_attempts_request_id_idx" ON "payment_attempts" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_attempts_status_idx" ON "payment_attempts" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reports_mission_idx" ON "reports" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "run_events_mission_idx" ON "run_events" USING btree ("mission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "run_events_created_at_idx" ON "run_events" USING btree ("created_at");