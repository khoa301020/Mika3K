import type { Enemy } from './enemy';

export interface IRaid {
  Id: number;
  IsReleased: boolean[];
  MaxDifficulty: number[];
  PathName: string;
  Terrain: Terrain[];
  BulletType: BulletType;
  BulletTypeInsane: BulletTypeInsane;
  ArmorType: string;
  EnemyList: Array<number[]>;
  RaidSkillList: Array<string[]>;
  BattleDuration: number[];
  Name: string;
  DevName: string;
  EnemyExtraStats?: { [key: string]: EnemyExtraStat[] };
  RaidSkill?: Array<RaidSkill[]>; // custom property: RaidSkillList resolved per difficulty
  BossList?: Array<Enemy[]>; // custom property
}

/** An entry of raids.min.json's `RaidSkills`, keyed by the names in `RaidSkillList`. */
export interface RaidSkill {
  Id: string; // custom property: its key in `RaidSkills`
  Name: string;
  Desc: string;
  Icon: string;
  ATGCost: number;
  SkillType: 'Ex' | 'Passive';
  Parameters?: Array<string[]>;
  Additional?: unknown;
}

export type BulletType = 'Normal';

export type BulletTypeInsane = 'Pierce' | 'Explosion' | 'Mystic';

export interface EnemyExtraStat {
  Stat: Stat;
  Amount: number;
  Difficulty?: number[];
  LabelStacks?: number;
}

export type Stat = 'MaxHP_Base' | 'MaxHP_Coefficient';

export type Terrain = 'Outdoor' | 'Street' | 'Indoor';
