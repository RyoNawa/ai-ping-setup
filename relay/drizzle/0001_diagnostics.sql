ALTER TABLE `commands` ADD `receipt_json` text;--> statement-breakpoint
ALTER TABLE `commands` ADD `replay_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `commands` ADD `replay_state` text;--> statement-breakpoint
ALTER TABLE `devices` ADD `health_json` text;--> statement-breakpoint
ALTER TABLE `devices` ADD `health_reason` text;