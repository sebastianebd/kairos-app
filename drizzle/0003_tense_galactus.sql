DROP INDEX "units_one_active_per_class_idx";--> statement-breakpoint
CREATE INDEX "units_class_status_order_idx" ON "units" USING btree ("class_id","status","order_number","created_at");