ALTER TABLE "Poll" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Question" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_revision_nonnegative" CHECK ("revision" >= 0);
ALTER TABLE "Question" ADD CONSTRAINT "Question_revision_nonnegative" CHECK ("revision" >= 0);
