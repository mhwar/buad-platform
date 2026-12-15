ALTER TABLE `document_shares` ADD `frozen` text;--> statement-breakpoint
ALTER TABLE `project_reports` ADD `document_id` text REFERENCES documents(id);--> statement-breakpoint
ALTER TABLE `project_reports` ADD `approval_id` text REFERENCES document_versions(id);--> statement-breakpoint
ALTER TABLE `project_reports` ADD `reference` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_reports` ADD `digest` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_reports` ADD `review` text;--> statement-breakpoint
ALTER TABLE `project_reports` ADD `reviewed_by` text;--> statement-breakpoint
ALTER TABLE `project_reports` ADD `reviewed_at` integer;