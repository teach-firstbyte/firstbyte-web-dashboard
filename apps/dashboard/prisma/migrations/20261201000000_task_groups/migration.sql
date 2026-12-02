-- One task given to several people at once: each has their own task row, and
-- the copies share a group. See TaskGroup in schema.prisma.

-- CreateTable
CREATE TABLE "task_groups" (
    "id" SERIAL NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_groups_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN "group_id" INTEGER;

-- CreateIndex
CREATE INDEX "tasks_group_id_idx" ON "tasks"("group_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "task_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- EnableRLS
-- RLS on with no policies, like every other table: the Supabase Data API
-- can't read or change it, and Prisma (which skips RLS) works as before.
-- See "Adding a new table?" in the README.
ALTER TABLE "task_groups" ENABLE ROW LEVEL SECURITY;
