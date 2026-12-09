import type { ThemeId } from './event-config';

export type { ThemeId };

export type EmailStatus = 'pending' | 'sent' | 'failed' | 'disabled';
export type TicketState = 'valid' | 'checked_in' | 'invalid' | 'revoked';
export type RegistrationStatus = 'active' | 'cancelled';
export type EmailJobStatus = 'pending' | 'processing' | 'sent' | 'failed';

export interface ThemeSummary {
  id: ThemeId;
  index: string;
  name: string;
  place: string;
  line: string;
}

export interface PublicConfig {
  event: {
    name: string;
    tagline: string;
    jp: string;
    romaji: string;
    dateISO: string;
    dateLabel: string;
    dateShort: string;
    time: string | null;
    venue: { hall: string; place: string; city: string; line: string };
    dressCode: { label: string; value: string }[];
    hosts: string;
    meaning: string;
  };
  themes: ThemeSummary[];
  themeAvailability: Record<ThemeId, boolean>;
  registrationOpen: boolean;
  /** Planning target only. Never a capacity limit. */
  planningTarget: number;
  email: { configured: boolean };
  database: { driver: 'postgres' | 'embedded'; durable: boolean };
}

export interface TicketArtifact {
  /** Human readable code printed on the invitation, e.g. AAG-7K2M-Q9XD */
  code: string;
  /** Bearer token encoded in the QR. Never includes name/roll/email. */
  token: string;
  /** Absolute verification URL encoded in the QR. */
  url: string;
}

export interface StudentPass {
  name: string;
  theme: ThemeId;
  registeredAt: string;
}

export interface RegistrationResult {
  ok: true;
  /** True when this request replayed or matched an existing registration. */
  alreadyRegistered: boolean;
  /** Present whenever the pass may be shown to this browser. */
  ticket: TicketArtifact | null;
  student: StudentPass;
  email: { status: EmailStatus; configured: boolean; queued: boolean };
  /** Where the pass went if it could not be displayed. */
  delivery: 'screen' | 'email';
  message?: string;
}

export interface RecoveryResult {
  ok: true;
  message: string;
}

export interface TicketView {
  ok: true;
  state: TicketState;
  code: string;
  name: string;
  theme: ThemeId;
  registeredAt: string;
  checkedInAt: string | null;
  /** Organiser email is never exposed publicly — only a role label. */
  checkedInBy: string | null;
  issued: string;
  revokedAt: string | null;
}

export interface AdminIdentity {
  id: string;
  email: string;
  role: 'owner' | 'staff';
}

export interface AdminStats {
  registrations: number;
  checkedIn: number;
  pending: number;
  attendanceRate: number;
  byTheme: Record<string, number>;
  email: Record<EmailStatus, number>;
  revoked: number;
  cancellation: number;
  registrationOpen: boolean;
  planningTarget: number;
  generatedAt: string;
}

export interface TimelinePoint {
  /** ISO timestamp for the start of the bucket. */
  at: string;
  registrations: number;
  checkIns: number;
}

export interface EmailQueueHealth {
  /** Never attempted yet. */
  pending: number;
  processing: number;
  /** Accepted by the provider — not proof of delivery. */
  sent: number;
  /** Attempted, waiting for the next backoff. */
  retrying: number;
  /** Out of attempts. Needs a manual resend. */
  failed: number;
  /** Delivery confirmed by a provider webhook. */
  delivered: number;
  retryable: number;
  oldestPendingAt: string | null;
}

export interface OrganizerAccount {
  id: string;
  email: string;
  role: 'owner' | 'staff';
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  passwordUpdatedAt: string | null;
}

export interface EmailConfigStatus {
  configured: boolean;
  sender: string | null;
  usingTestSender: boolean;
  replyTo: string | null;
  webhookConfigured: boolean;
  publicUrlConfigured: boolean;
  missing: string[];
}

export interface ActivityEntry {
  id: string;
  kind: string;
  message: string;
  actor: string | null;
  createdAt: string;
}

export interface AdminOverview {
  event: {
    name: string;
    tagline: string;
    dateISO: string;
    dateLabel: string;
    venue: { hall: string; place: string; city: string };
    dressCode: { label: string; value: string }[];
    hosts: string;
  };
  counts: AdminStats;
  timeline: TimelinePoint[];
  emailQueue: EmailQueueHealth;
  recentRegistrations: {
    id: string;
    name: string;
    theme: ThemeId;
    registeredAt: string;
    emailStatus: EmailStatus;
  }[];
  recentCheckIns: { id: string; name: string; theme: ThemeId; checkedInAt: string; method: string }[];
  activity: ActivityEntry[];
  system: {
    database: { driver: string; durable: boolean; label: string };
    emailConfigured: boolean;
    emailSender: string | null;
    emailUsingTestSender: boolean;
    emailWebhookConfigured: boolean;
    publicUrlConfigured: boolean;
    ticketSecretConfigured: boolean;
    registrationOpen: boolean;
    worker: { running: boolean; lastRunAt: string | null; lastError: string | null };
  };
  generatedAt: string;
}

export interface Attendee {
  id: string;
  name: string;
  email: string;
  theme: ThemeId;
  registeredAt: string;
  status: RegistrationStatus;
  emailStatus: EmailStatus;
  emailError: string | null;
  ticketId: string | null;
  ticketCode: string;
  ticketStatus: 'issued' | 'void';
  ticketRevokedAt: string | null;
  checkedInAt: string | null;
  checkedInBy: string | null;
  checkInMethod: 'scan' | 'manual' | null;
}

export type AttendeeSort =
  | 'name'
  | 'registered_desc'
  | 'registered_asc'
  | 'checked_desc'
  | 'theme';

export interface AttendeeQuery {
  q?: string;
  theme?: ThemeId | 'all';
  status?: 'all' | 'pending' | 'checked_in' | 'revoked' | 'cancelled';
  email?: EmailStatus | 'all';
  sort?: AttendeeSort;
  page?: number;
  pageSize?: number;
}

export interface AttendeePage {
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  rows: Attendee[];
}

export interface VerifyResult {
  state: TicketState;
  attendee: Attendee | null;
  checkedInAt: string | null;
  checkedInBy: string | null;
  message: string;
}

export interface CheckInResult {
  /** `new` = this call recorded the entry, `duplicate` = already inside. */
  outcome: 'new' | 'duplicate' | 'invalid' | 'revoked';
  state: TicketState;
  attendee: Attendee | null;
  checkedInAt: string | null;
  checkedInBy: string | null;
  message: string;
}

export interface AuditEntry {
  id: string;
  kind: string;
  message: string;
  actor: string | null;
  actorRole: string | null;
  registrationId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}
