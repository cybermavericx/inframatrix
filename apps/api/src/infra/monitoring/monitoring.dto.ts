import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const INTERVALS = [2, 5, 10, 15, 30, 60];
export const RETRY_INTERVALS = [1, 2, 5, 10, 15];
const SLOW = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Per-site overrides. `null` = use the global rule. Unknown fields are rejected (global ValidationPipe). */
export class UpdateSiteDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @Type(() => Number) @IsIn(INTERVALS) intervalMin?:
    number | null;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  failsBeforeAlert?: number | null;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(90, { each: true })
  sslDays?: number[] | null;
  @IsOptional() @IsDateString() pausedUntil?: string | null;
  @IsOptional() @Type(() => Number) @IsIn(RETRY_INTERVALS) retryIntervalMin?:
    number | null;
}

/** Global alert rules (full replace). */
export class MonitorSettingsDto {
  @Type(() => Number) @IsIn(INTERVALS) intervalMin: number;
  @Type(() => Number) @IsInt() @Min(1) @Max(10) failsBeforeAlert: number;
  @Type(() => Number) @IsInt() @Min(5) @Max(30) timeoutSec: number;
  @Type(() => Number) @IsIn(SLOW) slowMultiplier: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(90, { each: true })
  sslDays: number[];
  @Type(() => Number) @IsIn(RETRY_INTERVALS) retryIntervalMin: number;
  @Type(() => Number) @IsInt() @Min(0) @Max(24) repeatHours: number;
  @IsBoolean() recoveryAlert: boolean;
  @IsBoolean() emailEnabled: boolean;
  @Type(() => Number) @IsInt() @Min(20) @Max(100) guardPercent: number;
  /** optional so an older page that doesn't send them keeps the stored values */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  serverGroupPercent?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  cdnGroupPercent?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsInt({ each: true })
  @Min(1, { each: true })
  cdnIntegrationTypeIds?: number[] | null;
  @IsOptional()
  @Matches(HM, { message: 'quietFrom must be HH:MM' })
  quietFrom?: string | null;
  @IsOptional() @Matches(HM, { message: 'quietTo must be HH:MM' }) quietTo?:
    string | null;
}

/** A shared Teams channel (admin). The webhook is write-only: it is never returned by the API. */
export class ChannelDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsString() @MaxLength(2000) webhookUrl: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
export class UpdateChannelDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  /** omit to keep the stored webhook */
  @IsOptional() @IsString() @MaxLength(2000) webhookUrl?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
/** The signed-in user's own Teams chat webhook (one per user). */
export class MyChannelDto {
  @IsString() @MaxLength(2000) webhookUrl: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}

export const ROUTE_SCOPES = ['all', 'server', 'project', 'site', 'poc'];
export const ROUTE_TARGETS = ['channel', 'user', 'group', 'poc'];
/** "These sites → this destination". Combinations are checked in the service. */
export class RouteDto {
  @IsIn(ROUTE_SCOPES) scope: 'all' | 'server' | 'project' | 'site' | 'poc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) scopeId?: number | null;
  @IsIn(ROUTE_TARGETS) target: 'channel' | 'user' | 'group' | 'poc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) targetId?: number | null;
  @IsOptional() @IsBoolean() outagesOnly?: boolean;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
export class UpdateRouteDto {
  @IsOptional() @IsBoolean() outagesOnly?: boolean;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
