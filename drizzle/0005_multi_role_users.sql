ALTER TABLE "users" ADD COLUMN "roles" text[];--> statement-breakpoint
UPDATE "users" u
SET "roles" = CASE
  WHEN u."role" = 'SUPER_ADMIN' AND (
    EXISTS (SELECT 1 FROM "class_teachers" ct WHERE ct."teacher_id" = u."id")
    OR EXISTS (SELECT 1 FROM "lessons" l WHERE l."assigned_teacher_id" = u."id")
    OR EXISTS (SELECT 1 FROM "unit_special_sundays" uss WHERE uss."assigned_teacher_id" = u."id")
  ) THEN ARRAY['SUPER_ADMIN', 'TEACHER']::text[]
  ELSE ARRAY[u."role"]::text[]
END;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "roles" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_roles_valid_chk" CHECK (cardinality("users"."roles") BETWEEN 1 AND 3 AND "users"."roles" <@ ARRAY['SUPER_ADMIN', 'TEACHER', 'PARENT']::text[] AND NOT (cardinality("users"."roles") > 1 AND ("users"."roles"[1] = "users"."roles"[2] OR (cardinality("users"."roles") = 3 AND ("users"."roles"[1] = "users"."roles"[3] OR "users"."roles"[2] = "users"."roles"[3])))));--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "role";
