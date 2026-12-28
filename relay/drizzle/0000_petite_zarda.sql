CREATE TABLE `commands` (
	`id` text PRIMARY KEY NOT NULL,
	`caller` text NOT NULL,
	`request_hash` text NOT NULL,
	`payload` text NOT NULL,
	`created_ms` integer NOT NULL,
	`expires_ms` integer NOT NULL,
	`delivery_state` text NOT NULL,
	`device_state` text,
	`device_received_ms` integer
);
--> statement-breakpoint
CREATE INDEX `commands_created` ON `commands` (`created_ms`);--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`fcm_token` text NOT NULL,
	`last_seen_ms` integer NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL
);
