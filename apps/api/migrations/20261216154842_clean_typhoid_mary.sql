CREATE TABLE "integration_token" (
	"name" text PRIMARY KEY NOT NULL,
	"digest" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "integration_token_digest_unique" UNIQUE("digest")
);
