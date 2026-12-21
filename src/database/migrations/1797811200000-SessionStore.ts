import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sessions are now kept in Postgres (connect-typeorm) instead of memory.
 *
 * InitSchema already creates this table, but a database made earlier by TypeORM `synchronize`
 * (then restored from a dump) may have it in another state, or not at all: every statement is
 * idempotent, so this migration is safe to run on any of them.
 */
export class SessionStore1797811200000 implements MigrationInterface {
  name = 'SessionStore1797811200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "sessions" ("expiredAt" bigint NOT NULL, "id" character varying(255) NOT NULL, "json" text NOT NULL, "deleteAt" TIMESTAMP, CONSTRAINT "PK_sessions_id" PRIMARY KEY ("id"))`,
    );
    // Soft-delete column used by connect-typeorm on logout (property `destroyedAt`)
    await queryRunner.query(
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "deleteAt" TIMESTAMP`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_sessions_expiredAt" ON "sessions" ("expiredAt")`,
    );
  }

  public async down(): Promise<void> {
    // Nothing to undo: the table may come from InitSchema or from an older database, and dropping
    // it would log everyone out. InitSchema's down drops it.
  }
}
