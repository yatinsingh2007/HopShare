-- Google-only accounts have no Clerk id
ALTER TABLE "User" ALTER COLUMN "clerkId" DROP NOT NULL;
