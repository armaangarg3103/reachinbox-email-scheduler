// Response and request shapes of the backend API (backend/src/routes, auth.ts, slack.ts).

export type EmailStatus = "scheduled" | "processing" | "sent" | "failed" | "rate_limited_delayed";
export type Tab = "scheduled" | "sent";

export interface Me {
  name: string;
  email: string;
  avatar: string | null;
}

/** One row of GET /api/emails. */
export interface EmailRow {
  id: string;
  recipient: string;
  status: EmailStatus;
  scheduledAt: string;
  sentAt: string | null;
  error: string | null;
  campaign: { id: string; subject: string; body: string };
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

/** One hit of GET /api/emails/search (the Elasticsearch document). */
export interface SearchHit {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  status: EmailStatus;
  scheduledAt: string;
  sentAt: string | null;
  campaignId: string;
}

export interface SearchResult {
  total: number;
  items: SearchHit[];
}

/** What the tables render: list rows and search hits are both mapped to this. */
export interface EmailListItem {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  status: EmailStatus;
  scheduledAt: string;
  sentAt: string | null;
  error: string | null;
}

export interface Sender {
  id: string;
  name: string;
  fromEmail: string;
  createdAt: string;
}

export type SlackStatus =
  | { connected: false }
  | { connected: true; active: boolean; teamName: string; channel: string };

export interface CreateCampaignBody {
  subject: string;
  body: string;
  recipients: string[];
  startTime: string; // ISO 8601 with offset
  delayBetweenMs: number;
  hourlyLimit: number;
  senderId?: string;
}

export interface CampaignCreated {
  campaignId: string;
  emailCount: number;
  firstSendAt: string;
  lastSendAt: string;
}

export interface ApiErrorBody {
  error: string;
  issues?: { fieldErrors?: Record<string, string[] | undefined> };
}
