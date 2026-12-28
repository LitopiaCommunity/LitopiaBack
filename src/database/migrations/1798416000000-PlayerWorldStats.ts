import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Statistics received from the Minecraft server, one row per player and per world (season).
 * No foreign key to minecraft_user_entity: a player may have no account on the site.
 */
export class PlayerWorldStats1798416000000 implements MigrationInterface {
  name = 'PlayerWorldStats1798416000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "player_world_stats" ("minecraftUUID" uuid NOT NULL, "world" character varying(100) NOT NULL, "minecraftNickname" character varying(32) NOT NULL, "stats" jsonb NOT NULL, "distanceCm" bigint NOT NULL, "blocksMined" bigint NOT NULL, "playTimeTicks" bigint NOT NULL, "lastSeenAt" TIMESTAMP WITH TIME ZONE NOT NULL, "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_player_world_stats" PRIMARY KEY ("minecraftUUID", "world"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "player_world_stats"`);
  }
}
