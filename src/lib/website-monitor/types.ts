/**
 * Website Monitor: the contract between the API routes and the pages.
 * Every date is an ISO string. No field here ever carries the Slack webhook URL in full.
 */

export type MonitorStatus = "UP" | "DOWN" | "PAUSED" | "PENDING";

/** Root cause codes written by the checker (src/lib/website-monitor/check.ts). */
export type CauseCode =
  | "timeout"
  | "dns"
  | "refused"
  | "reset"
  | "tls"
  | "http_4xx"
  | "http_5xx"
  | "keyword"
  | "redirect"
  | "blocked_target"
  | "unknown";

export const INTERVAL_OPTIONS = [60, 300, 600, 1800, 3600] as const;
export const TIMEOUT_OPTIONS = [5000, 10000, 15000, 30000] as const;

/** One segment of the 24-hour strip (oldest first, 24 items). */
export interface HourBar {
  start: string;
  /** Seconds of downtime inside this hour. */
  downSec: number;
  state: "up" | "partial" | "down" | "nodata";
}

/** A person who looks after a monitor (tagged in its Slack alerts). */
export interface OwnerDto {
  id: string;
  name: string;
}

export interface PersonDto {
  id: string;
  name: string;
  /** Slack member id, e.g. "U012ABCDEF". */
  slackMemberId: string;
  /** How many monitors this person owns. */
  monitorCount: number;
}

/** A Slack channel as stored: id such as "C012ABCDEF" and its name without the leading "#". */
export interface SlackChannelDto {
  id: string;
  name: string;
}

/** Most Slack channels one site can have per kind (Website Monitor alerts, Site Audit report). */
export const MAX_CHANNELS_PER_KIND = 20;

/** One channel in the picker (GET /api/website-monitor/slack/channels). */
export interface SlackChannelOption {
  id: string;
  name: string;
  isPrivate: boolean;
  /** Whether the bot is already in the channel. */
  isMember: boolean;
}

/** GET /api/website-monitor/slack. The bot token itself is never returned. */
export interface SlackStatusDto {
  /** False while the wm_slack table is not created yet. */
  storageReady: boolean;
  /** True when a bot token is stored. */
  configured: boolean;
  /** Last 4 characters of the token, for example "…a1B2", or null. */
  tokenHint: string | null;
  teamName: string | null;
  defaultChannel: SlackChannelDto | null;
  /** True when the one incoming webhook of Settings is stored. */
  webhookConfigured: boolean;
}

export interface MonitorDto {
  id: string;
  name: string;
  url: string;
  status: MonitorStatus;
  /** When the current status began. "Up 25 days" is counted from here. */
  statusSince: string;
  intervalSec: number;
  timeoutMs: number;
  keyword: string | null;
  /** "present" = the keyword must be on the page; "absent" = it must not. */
  keywordMode: "present" | "absent";
  slowThresholdMs: number | null;
  notify: boolean;
  lastCheckedAt: string | null;
  /** While DOWN: human text of the failure. While UP: the note of a check that passed although the site refused the monitor (for example "Monitor blocked: HTTP 403 (Forbidden), server cloudflare"). Otherwise null. */
  lastNote: string | null;
  sslExpiresAt: string | null;
  inMaintenance: boolean;
  bars: HourBar[];
  /** Uptime over the last 24 hours, 0–100, or null when there is no monitored time yet. */
  uptime24h: number | null;
  createdAt: string;
  /** People tagged in Slack alerts of this monitor; empty when none or while the owner tables are not created. */
  owners: OwnerDto[];
  /** The first Website Monitor channel (kept for old callers); null = the default channel (or the webhook). Null while the channel table is not created. */
  slackChannel: SlackChannelDto | null;
  /** Every Website Monitor channel; alerts other than the Site Audit report go to all of them. Empty = the default channel (or the webhook). */
  slackChannels: SlackChannelDto[];
  /** Channels of the Site Audit / broken-link report. Empty = the report is not sent to Slack (it never uses the Website Monitor channels). */
  auditChannels: SlackChannelDto[];
}

export interface MonitorsSummary {
  up: number;
  down: number;
  paused: number;
  pending: number;
  /** Across every monitor, last 24 hours. */
  uptime24h: number | null;
  incidents24h: number;
  /** Mean time between failures over the last 24 hours, in seconds; null when there was no incident. */
  mtbfSec: number | null;
}

export interface MonitorsResponse {
  monitors: MonitorDto[];
  summary: MonitorsSummary;
  /** False until someone saves a Slack webhook URL or a Slack bot token in Settings. */
  slackConfigured: boolean;
}

export interface IncidentDto {
  id: string;
  monitorId: string;
  monitorName: string;
  monitorUrl: string;
  cause: CauseCode;
  /** Human text, for example "HTTP 522 (Cloudflare: Connection Timed Out)". */
  causeDetail: string;
  httpStatus: number | null;
  startedAt: string;
  resolvedAt: string | null;
  /** Seconds. For an open incident: seconds from startedAt until now. */
  durationSec: number;
}

export interface UptimeWindow {
  days: number;
  uptime: number | null;
  incidents: number;
  downSec: number;
}

export interface MonitorDetailResponse {
  monitor: MonitorDto;
  /** 7, 30 and 365 days, in this order. */
  windows: UptimeWindow[];
  /** The last 24 hours, same shape as a window (days = 1). */
  last24h: UptimeWindow;
  /** Mean time between failures over 7, 30 and 365 days, in this order; sec is null when there was no incident. */
  mtbf: { days: number; sec: number | null }[];
  /** Latest 20, newest first. */
  incidents: IncidentDto[];
  sslIssuer: string | null;
  lastResponseMs: number | null;
  lastHttpStatus: number | null;
  /** The maintenance window that is running now or starts next for this monitor; null when none is planned. */
  nextMaintenance: MaintenanceDto | null;
  /** Domain registration; null until the first daily lookup has run (or the table is not created yet). */
  domain: DomainDto | null;
}

export interface DomainDto {
  /** The registered domain the dates belong to, e.g. "example.co.th". */
  domain: string | null;
  expiresAt: string | null;
  registrar: string | null;
  checkedAt: string;
  /** Why the last lookup gave no answer; null when it worked. */
  error: string | null;
}

export interface ResponsePoint {
  t: string;
  /** Milliseconds; null when the check failed. */
  ms: number | null;
}

export interface ResponseSeriesResponse {
  points: ResponsePoint[];
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  /** Uptime, incidents and downtime for the requested range (used by the custom date range). */
  range: UptimeWindow & { from: string; to: string };
}

export interface IncidentsResponse {
  incidents: IncidentDto[];
  /** True when the 500-row cap cut the list. */
  truncated: boolean;
}

export interface SettingsDto {
  /** True when a webhook URL or a bot token is stored. */
  slackConfigured: boolean;
  /** True when a webhook URL is stored. */
  slackWebhookConfigured: boolean;
  /** Last 6 characters only, for example "…a1B2c3", or null. */
  slackWebhookHint: string | null;
  defaultIntervalSec: number;
  defaultTimeoutMs: number;
  /** Consecutive failed checks before a site counts as down and Slack is notified. */
  confirmFailures: number;
  notifyDown: boolean;
  notifyUp: boolean;
  notifySsl: boolean;
}

export interface MaintenanceDto {
  id: string;
  title: string;
  /** null = every monitor. */
  monitorId: string | null;
  monitorName: string | null;
  startsAt: string;
  endsAt: string;
}

/** Body of POST /api/website-monitor/monitors. */
export interface CreateMonitorsBody {
  /** One URL per line (bulk add). A missing scheme means https. */
  urls: string;
  intervalSec?: number;
  timeoutMs?: number;
  keyword?: string;
  keywordMode?: "present" | "absent";
  slowThresholdMs?: number | null;
  /** People (wm_people ids) who own every monitor created by this request. */
  ownerIds?: string[];
  /** Slack channel for every monitor created by this request; absent = the default. Old single-channel form, used when slackChannels is absent. */
  slackChannel?: SlackChannelDto | null;
  /** Website Monitor channels for every monitor created by this request; absent or empty = the default. */
  slackChannels?: SlackChannelDto[];
  /** Site Audit channels for every monitor created by this request; absent or empty = the report is not sent to Slack. */
  auditChannels?: SlackChannelDto[];
}

export interface CreateMonitorsResponse {
  created: number;
  /** URLs that were not added, each with the reason (duplicate, invalid). */
  skipped: { url: string; reason: string }[];
}

/** Body of PATCH /api/website-monitor/monitors/[id]. Every field is optional. */
export interface UpdateMonitorBody {
  name?: string;
  url?: string;
  intervalSec?: number;
  timeoutMs?: number;
  keyword?: string | null;
  keywordMode?: "present" | "absent";
  slowThresholdMs?: number | null;
  notify?: boolean;
  paused?: boolean;
  /** When present, replaces the owners of the monitor; when absent they stay as they are. */
  ownerIds?: string[];
  /** undefined = leave as it is, null = back to the default, an object = send this monitor's alerts to that channel. Used when slackChannels is absent. */
  slackChannel?: SlackChannelDto | null;
  /** undefined = leave as it is, [] = back to the default, a list = send this monitor's alerts to all of them. */
  slackChannels?: SlackChannelDto[];
  /** undefined = leave as it is, [] = no Site Audit channel (the report is not sent to Slack), a list = send the Site Audit report to all of them. */
  auditChannels?: SlackChannelDto[];
}

export interface BulkActionBody {
  ids: string[];
  action: "pause" | "resume" | "delete" | "channel" | "audit-channel";
  /** For action "channel" (old single form, used when slackChannels is absent): null = back to the default, an object = that channel. */
  slackChannel?: SlackChannelDto | null;
  /** For action "channel": [] = back to the default, a list = the Website Monitor channels. */
  slackChannels?: SlackChannelDto[];
  /** For action "audit-channel": [] = no Site Audit channel (the report is not sent to Slack), a list = the Site Audit channels. */
  auditChannels?: SlackChannelDto[];
}
