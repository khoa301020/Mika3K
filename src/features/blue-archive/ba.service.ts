import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection, Model } from 'mongoose';
import { decode } from 'html-entities';
import { AppHttpService } from '../../shared/http';
import { AppCacheService } from '../../shared/cache';
import * as C from './ba.constants';
import {
  SCHALE_COLLECTIONS,
  SYNC_STATE_ID,
  createSchaleSchema,
  schaleSyncStateSchema,
} from './ba.schemas';
import type { SchaleSyncState } from './ba.schemas';
import type { IStudent, SkillInfo } from './types/student';
import type { ISummon } from './types/summon';
import type { IRaid, RaidSkill } from './types/raid';
import type { IRaidSeason, Season } from './types/raidSeason';
import type { ITimeAttack, ITimeAttackRule } from './types/timeAttack';
import type { IMultiFloorRaid } from './types/multiFloorRaid';
import type { CurrentRaid, IConfig } from './types/config';
import type { ILocalization } from './types/localization';
import type { IFurniture } from './types/furniture';
import { eventIdsOf, newIds, type TNewStudent } from './ba-update.logic';
import { datetimeConverter } from '../../shared/utils';

const BULK_CHUNK_SIZE = 500;

export interface SyncResult {
  build: number;
  /** Both empty on the first sync into an empty database. */
  newStudents: TNewStudent[];
  newEventIds: number[];
}

@Injectable()
export class BaService implements OnModuleInit {
  private readonly logger = new Logger(BaService.name);
  private models: Record<string, Model<any>> = {};
  private syncState!: Model<SchaleSyncState>;
  private isSyncing = false;

  constructor(
    private readonly httpService: AppHttpService,
    private readonly cacheService: AppCacheService,
    @InjectConnection('ba') private readonly baConnection: Connection,
  ) {}

  onModuleInit(): void {
    // Register all SchaleDB models on the BA connection
    for (const col of SCHALE_COLLECTIONS) {
      const singular = col.replace(/s$/, '').replace(/ie$/, 'y');
      this.models[col] = this.baConnection.model(
        singular,
        createSchaleSchema(col),
        col,
      );
    }
    this.syncState = this.baConnection.model<SchaleSyncState>(
      'SchaleSyncState',
      schaleSyncStateSchema,
      'SchaleSyncState',
    );
  }

  // --- Cache ---

  /** Fetch config + localization (small) into the cache; returns the config. */
  async cacheCommonData(): Promise<IConfig> {
    const [localization, config] = await Promise.all([
      this.httpService
        .get<ILocalization>(C.LOCALIZATION_DATA_URL)
        .then((r) => r.data),
      this.httpService.get<IConfig>(C.CONFIG_DATA_URL).then((r) => r.data),
    ]);
    await this.cacheService.set<ILocalization>('BA_Localization', localization);
    await this.cacheService.set<IConfig>('BA_Common', config);
    return config;
  }

  // --- Sync ---

  /**
   * Full sync when `config.build` is not the build last synced (stored in
   * Mongo, so it survives restarts). Returns null when already up to date or
   * when another sync is running.
   */
  async syncIfOutdated(config: IConfig): Promise<SyncResult | null> {
    if (this.isSyncing) return null;
    this.isSyncing = true;
    try {
      const previous = await this.syncState
        .findById(SYNC_STATE_ID)
        .lean<SchaleSyncState>();
      const eventIds = eventIdsOf(config);
      if (previous?.build === config.build) {
        // State saved before ids were tracked: record them now, so the next
        // build has something to compare with.
        if (!previous.studentIds || !previous.eventIds) {
          await this.syncState.updateOne(
            { _id: SYNC_STATE_ID },
            { $set: { studentIds: await this.getStudentIds(), eventIds } },
          );
        }
        return null;
      }

      // Read before the sync adds the new ones.
      const knownStudentIds =
        previous?.studentIds ?? (await this.getStudentIds());

      const counts = await this.syncAll();
      const studentIds = await this.getStudentIds();
      const addedStudentIds = previous
        ? newIds(studentIds, knownStudentIds)
        : [];
      const newStudents = addedStudentIds.length
        ? await this.getStudentByIds(addedStudentIds)
        : [];
      const knownEventIds = previous?.eventIds ?? eventIds;
      // Written last: a sync cut short (OOM, restart) is retried next time.
      await this.syncState.updateOne(
        { _id: SYNC_STATE_ID },
        {
          $set: {
            build: config.build,
            counts,
            studentIds,
            // Keep ids dropped from the data: they aren't new if they return.
            eventIds: [...new Set([...knownEventIds, ...eventIds])],
            syncedAt: new Date(),
          },
        },
        { upsert: true },
      );
      return {
        build: config.build,
        newStudents,
        newEventIds: newIds(eventIds, knownEventIds),
      };
    } finally {
      this.isSyncing = false;
    }
  }

  private async fetchAndImport(
    url: string,
    modelName: string,
    dataPath?: string,
  ): Promise<number> {
    const response = await this.httpService.get(url);
    return this.importItems(response.data, modelName, dataPath);
  }

  private importItems(
    data: any,
    modelName: string,
    dataPath?: string,
  ): Promise<number> {
    let items = data;
    if (dataPath) items = items[dataPath];
    if (!Array.isArray(items)) items = Object.values(items);
    return this.upsertMany(this.models[modelName], items, (item: any) => ({
      Id: item.Id,
    }));
  }

  /**
   * Upsert all docs in one bulkWrite round-trip. Thousands of concurrent
   * findOneAndUpdate calls starve the event loop and stall the Discord
   * gateway handshake on small instances.
   */
  private async upsertMany<T extends object>(
    model: Model<any>,
    docs: T[],
    filterOf: (doc: T) => Record<string, unknown>,
  ): Promise<number> {
    if (docs.length === 0) return 0;
    // Chunked so the op array stays small, yielding to the event loop between batches.
    for (let i = 0; i < docs.length; i += BULK_CHUNK_SIZE) {
      await model.bulkWrite(
        docs.slice(i, i + BULK_CHUNK_SIZE).map((doc) => ({
          updateOne: {
            filter: filterOf(doc),
            update: { $set: doc },
            upsert: true,
          },
        })),
        { ordered: false },
      );
      await new Promise((resolve) => setImmediate(resolve));
    }
    return docs.length;
  }

  /** Fetch and upsert every SchaleDB file; returns the doc count per collection. */
  private async syncAll(): Promise<Record<string, number>> {
    // Sequential on purpose: one large payload in memory at a time keeps
    // peak RAM and event-loop blocking low on 512 MB instances.
    const counts: Record<string, number> = {};
    const files: Array<[string, string, string?]> = [
      ['Students', C.STUDENTS_DATA_URL],
      ['Currencies', C.CURRENCY_DATA_URL],
      ['Enemies', C.ENEMIES_DATA_URL, 'Enemies'],
      ['Equipments', C.EQUIPMENT_DATA_URL],
      ['Furnitures', C.FURNITURE_DATA_URL],
      ['Items', C.ITEMS_DATA_URL],
      ['Summons', C.SUMMONS_DATA_URL],
    ];
    for (const [model, url, dataPath] of files) {
      counts[model] = await this.fetchAndImport(url, model, dataPath);
    }
    Object.assign(counts, await this.syncRaidsData());
    return counts;
  }

  /** The raids payload is large: fetch it once and release it when done. */
  private async syncRaidsData(): Promise<Record<string, number>> {
    const { data } = await this.httpService.get(C.RAIDS_DATA_URL);
    this.resolveRaidSkills(data);
    return {
      Raids: await this.importItems(data, 'Raids', 'Raid'),
      RaidSeasons: await this.syncRaidSeasons(data),
      TimeAttacks: await this.syncTimeAttacks(data),
      WorldRaids: await this.importItems(data, 'WorldRaids', 'WorldRaid'),
      MultiFloorRaids: await this.importItems(
        data,
        'MultiFloorRaids',
        'MultiFloorRaid',
      ),
    };
  }

  /** Raids list their skills by name per difficulty; embed the skills themselves. */
  private resolveRaidSkills(data: any) {
    const skills: Record<string, Omit<RaidSkill, 'Id'>> = data.RaidSkills ?? {};
    (data.Raid as IRaid[]).forEach((raid) => {
      raid.RaidSkill = raid.RaidSkillList.map((names) =>
        names
          .filter((name) => skills[name])
          .map((name) => ({ Id: name, ...skills[name] })),
      );
    });
  }

  private syncRaidSeasons(data: any): Promise<number> {
    const raidSeasons: IRaidSeason[] = data.RaidSeasons;
    const seasons: Season[] = raidSeasons
      .map((rs: IRaidSeason, index: number) =>
        rs.Seasons.map((s: Season) => {
          if (s.SeasonDisplay === 'BETA') s.SeasonDisplay = 0;
          return Object.assign(s, { RegionId: index });
        }),
      )
      .flat();
    return this.upsertMany(
      this.models['RaidSeasons'],
      seasons,
      (s: Season) => ({
        RegionId: s.RegionId,
        Season: s.SeasonId,
        RaidId: s.RaidId,
      }),
    );
  }

  private syncTimeAttacks(raids: any): Promise<number> {
    const timeAttacks: ITimeAttack[] = raids.TimeAttack;
    const timeAttackRules: ITimeAttackRule[] = raids.TimeAttackRules;

    timeAttacks.forEach((ta: ITimeAttack) => {
      ta.Rules = ta.Rules.map((rules) =>
        rules.map((r) => ({
          ...timeAttackRules.find((tar) => tar.Id === r.Id),
          ...r,
        })),
      );
    });

    return this.upsertMany(
      this.models['TimeAttacks'],
      timeAttacks,
      (ta: ITimeAttack) => ({ Id: ta.Id }),
    );
  }

  // --- Data Queries ---

  private async getStudentIds(): Promise<number[]> {
    return this.models['Students'].distinct('Id');
  }

  async getStudentCount(regionId: number): Promise<number> {
    return this.models['Students'].countDocuments({
      [`IsReleased.${regionId}`]: true,
    });
  }

  async getStudent(
    sort: any,
    query?: Record<string, any>,
  ): Promise<IStudent[]> {
    const students = await this.models['Students']
      .find(query ?? {})
      .sort(sort)
      .lean();
    const localization =
      await this.cacheService.get<ILocalization>('BA_Localization');
    if (!localization) return students;
    students.forEach((doc: any) => {
      doc.SchoolLong = localization.SchoolLong[doc.School] ?? doc.School;
      doc.Club = localization.Club[doc.Club] ?? doc.Club;
      doc.SquadType = localization.SquadType[doc.SquadType] ?? doc.SquadType;
      doc.TacticRoleLong =
        localization.TacticRole[doc.TacticRole] ?? doc.TacticRole;
      doc.ArmorType =
        localization.ArmorTypeLong[doc.ArmorType] ?? doc.ArmorType;
    });
    return students;
  }

  async getStudentById(id: number): Promise<IStudent | null> {
    return this.models['Students'].findOne({ Id: id }).lean();
  }

  async getStudentByIds(ids: number[]): Promise<IStudent[]> {
    return this.models['Students'].find({ Id: { $in: ids } }).lean();
  }

  async getStudentHasBirthdayNextWeek(regionId: number): Promise<IStudent[]> {
    const currentDate = new Date();
    currentDate.setHours(0, 0, 0, 0);
    const birthdayStrings: string[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(currentDate.getDate() + i);
      birthdayStrings.push(datetimeConverter(d).studentBirthday);
    }
    return this.models['Students']
      .find({
        PathName: { $regex: /^[^_]*$/i },
        BirthDay: { $in: birthdayStrings },
        [`IsReleased.${regionId}`]: true,
      })
      .sort({ BirthDay: 1 })
      .lean();
  }

  async getRaidCount(regionId: number): Promise<number> {
    return this.models['Raids'].countDocuments({
      [`IsReleased.${regionId}`]: true,
    });
  }

  async getRaidById(id: number): Promise<IRaid | null> {
    const raid: any = await this.models['Raids'].findOne({ Id: id }).lean();
    if (!raid) return null;
    // Populate boss list
    raid.BossList = [];
    const promises = raid.EnemyList.map((enemies: number[], index: number) =>
      this.models['Enemies']
        .find({ Id: { $in: enemies }, Rank: 'Boss' })
        .lean()
        .then((bosses: any[]) => {
          raid.BossList[index] = bosses;
        }),
    );
    await Promise.all(promises);
    return raid;
  }

  async getTimeAttackById(id: number): Promise<ITimeAttack | null> {
    return this.models['TimeAttacks'].findOne({ Id: id }).lean();
  }

  /** Name (and terrain, when it has a single one) of a `config.Regions[].CurrentRaid` entry. */
  async getCurrentRaidInfo(
    raid: CurrentRaid,
  ): Promise<{ Name?: string; Terrain?: unknown } | null> {
    switch (raid.type) {
      case 'TimeAttack': {
        const ta = await this.getTimeAttackById(raid.raid);
        if (!ta) return null;
        const loc =
          await this.cacheService.get<ILocalization>('BA_Localization');
        return {
          Name: loc?.TimeAttackStage[ta.DungeonType] ?? ta.DungeonType,
          Terrain: ta.Terrain,
        };
      }
      case 'MultiFloorRaid':
        return this.getMultiFloorRaidById(raid.raid);
      case 'WorldRaid':
        return this.models['WorldRaids'].findOne({ Id: raid.raid }).lean();
      default:
        return this.models['Raids'].findOne({ Id: raid.raid }).lean();
    }
  }

  async getMultiFloorRaidById(id: number): Promise<IMultiFloorRaid | null> {
    return this.models['MultiFloorRaids'].findOne({ Id: id }).lean();
  }

  async getFurnitures(ids: number[]): Promise<IFurniture[]> {
    return this.models['Furnitures'].find({ Id: { $in: ids } }).lean();
  }

  async getSummons(ids: number[]): Promise<ISummon[]> {
    return this.models['Summons'].find({ Id: { $in: ids } }).lean();
  }

  // --- Math helpers ---

  static criticalRate(criticalPoint: number) {
    return Math.floor(criticalPoint / 100);
  }
  static stabilityRate(stabilityPoint: number) {
    return ((stabilityPoint / (stabilityPoint + 1000) + 0.2) * 100).toFixed(2);
  }

  static getWeaponStats(student: IStudent, level = C.WEAPON_MAX_LEVEL) {
    let levelscale: number = (level - 1) / 99;
    if (student.Weapon.StatLevelUpType === 'Standard')
      levelscale = parseFloat(levelscale.toFixed(4));
    return {
      AttackPower: Math.round(
        student.Weapon.AttackPower1 +
          (student.Weapon.AttackPower100 - student.Weapon.AttackPower1) *
            levelscale,
      ),
      MaxHP: Math.round(
        student.Weapon.MaxHP1 +
          (student.Weapon.MaxHP100 - student.Weapon.MaxHP1) * levelscale,
      ),
      HealPower: Math.round(
        student.Weapon.HealPower1 +
          (student.Weapon.HealPower100 - student.Weapon.HealPower1) *
            levelscale,
      ),
    };
  }

  static getStudentStats(student: IStudent, level = C.STUDENT_MAX_LEVEL) {
    let tAtk = 1,
      tHP = 1,
      tHeal = 1;
    for (let i = 0; i < student.StarGrade; i++) {
      tAtk += C.TRANSCENDENCE.AttackPower[i] / 10000;
      tHP += C.TRANSCENDENCE.MaxHP[i] / 10000;
      tHeal += C.TRANSCENDENCE.HealPower[i] / 10000;
    }
    const ls = C.LEVEL_SCALE(level);
    return {
      MaxHP: Math.ceil(
        parseFloat(
          (
            Math.round(
              parseFloat(
                (
                  student.MaxHP1 +
                  (student.MaxHP100 - student.MaxHP1) * ls
                ).toFixed(4),
              ),
            ) * tHP
          ).toFixed(4),
        ),
      ),
      AttackPower: Math.ceil(
        parseFloat(
          Math.round(
            parseFloat(
              (
                student.AttackPower1 +
                (student.AttackPower100 - student.AttackPower1) * ls
              ).toFixed(4),
            ) * tAtk,
          ).toFixed(4),
        ),
      ),
      DefensePower: Math.round(
        parseFloat(
          (
            student.DefensePower1 +
            (student.DefensePower100 - student.DefensePower1) * ls
          ).toFixed(4),
        ),
      ),
      HealPower: Math.ceil(
        parseFloat(
          Math.round(
            parseFloat(
              (
                student.HealPower1 +
                (student.HealPower100 - student.HealPower1) * ls
              ).toFixed(4),
            ) * tHeal,
          ).toFixed(4),
        ),
      ),
    };
  }

  static getBondStats(student: IStudent, level: number) {
    let stat1 = 0,
      stat2 = 0;
    for (let i = 1; i < Math.min(level, 50); i++) {
      if (i < 20) {
        stat1 += student.FavorStatValue[Math.floor(i / 5)][0];
        stat2 += student.FavorStatValue[Math.floor(i / 5)][1];
      } else if (i < 50) {
        stat1 += student.FavorStatValue[2 + Math.floor(i / 10)][0];
        stat2 += student.FavorStatValue[2 + Math.floor(i / 10)][1];
      }
    }
    return {
      [student.FavorStatType[0]]: stat1,
      [student.FavorStatType[1]]: stat2,
    };
  }

  // --- Skill transformation ---

  private static applyBuffLocalization(
    desc: string | undefined,
    localization?: ILocalization,
  ) {
    if (!desc) return '';
    // `<b:Key>` -> BuffName['Buff_Key']; `<b:Key='Label'>` -> Label
    const buffName = (prefix: string) => (match: string, key: string) => {
      const [, label] = key.split('=');
      if (label !== undefined) return label.replace(/['"]/g, '');
      return localization?.BuffName[prefix + key] ?? match;
    };
    return decode(
      desc
        .replace(C.REGEX_BUFF_REPLACEMENT, buffName('Buff_'))
        .replace(C.REGEX_DEBUFF_REPLACEMENT, buffName('Debuff_'))
        .replace(C.REGEX_SPECIAL_REPLACEMENT, buffName('Special_'))
        .replace(C.REGEX_CC_REPLACEMENT, buffName('CC_'))
        .replace(C.REGEX_HTML_TAG, ''),
    );
  }

  static transformStudentSkillStat<T extends Omit<SkillInfo, 'SkillType'>>(
    skill: T & { SkillType?: string },
    localization?: ILocalization,
  ) {
    skill.Name = decode(skill.Name ?? '').replace(C.REGEX_HTML_TAG, '');
    const preProcessed = skill.Desc?.replace(
      C.REGEX_PARAMETERS_REPLACEMENT,
      (_match: string, key: string) => {
        let isNumeric = true;
        let parameters: string[] | undefined;
        if (skill.SkillType === 'Ex')
          parameters = skill.Parameters?.[parseInt(key) - 1]?.filter(
            (_: any, idx: number) => idx === 0 || idx === 2 || idx === 4,
          );
        else
          parameters = skill.Parameters?.[parseInt(key) - 1]?.filter(
            (_: any, idx: number) =>
              idx === 0 || idx === 3 || idx === 6 || idx === 9,
          );
        if (parameters && !parameters[0]) {
          isNumeric = false;
          parameters = parameters.map((p: string) =>
            !p ? 'No effect' : p.trim(),
          );
        }
        return parameters
          ? isNumeric
            ? parameters.join('/')
            : ` + (${parameters.join('/')})`
          : _match;
      },
    );
    skill.Desc = this.applyBuffLocalization(preProcessed, localization);
    return skill;
  }

  static transformRaidSkillStat(
    skill: RaidSkill,
    difficulty: number,
    localization?: ILocalization,
  ) {
    skill.Name = `[${skill.SkillType}] ${decode(skill.Name).replace(C.REGEX_HTML_TAG, '')}${skill.ATGCost > 0 ? ` \`ATG: ${skill.ATGCost}\`` : ''}`;
    const preProcessed = skill.Desc?.replace(
      C.REGEX_PARAMETERS_REPLACEMENT,
      (m: string, k: string) =>
        skill.Parameters?.[parseInt(k) - 1]?.[difficulty] ?? m,
    );
    skill.Desc = this.applyBuffLocalization(preProcessed, localization);
    return skill;
  }
}
