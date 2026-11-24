CREATE TABLE "unit_special_sundays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"unit_id" uuid NOT NULL,
	"sunday_date" date NOT NULL,
	"mode" varchar(12) DEFAULT 'NA' NOT NULL,
	"assigned_teacher_id" uuid,
	"note" varchar(100),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unit_special_sundays" ADD CONSTRAINT "unit_special_sundays_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_special_sundays" ADD CONSTRAINT "unit_special_sundays_assigned_teacher_id_users_id_fk" FOREIGN KEY ("assigned_teacher_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unit_special_sundays_unit_date_idx" ON "unit_special_sundays" USING btree ("unit_id","sunday_date");