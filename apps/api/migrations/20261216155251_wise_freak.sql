CREATE TABLE "integration_request" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"query" jsonb,
	"body" jsonb,
	"previous" jsonb,
	"status" integer,
	"result" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
