import type {
  ApiErrorBody,
  CampaignCreated,
  CreateCampaignBody,
  EmailListItem,
  EmailRow,
  Me,
  Page,
  SearchResult,
  Sender,
  SlackStatus,
  Tab,
} from "@/types/api";

export const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:4000";

/** Browser navigations (not fetches): these endpoints redirect. */
export const links = {
  googleLogin: `${BACKEND_URL}/auth/google`,
  slackConnect: `${BACKEND_URL}/api/slack/connect`,
  bullBoard: `${BACKEND_URL}/admin/queues`,
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Fetches a backend path with the session cookie; turns non-2xx responses into ApiError with the server's
// message (plus the first field error for validation failures). 204 resolves to undefined.
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    ...init,
    credentials: "include",
    headers: init.body ? { "content-type": "application/json" } : undefined,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
    const field = Object.entries(body?.issues?.fieldErrors ?? {}).find(([, errs]) => errs?.length);
    const detail = field ? `: ${field[0]} ${field[1]![0]}` : "";
    throw new ApiError(res.status, `${body?.error ?? `Request failed (${res.status})`}${detail}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// Flattens an /api/emails row to the shape the tables render.
function fromRow(r: EmailRow): EmailListItem {
  return { ...r, subject: r.campaign.subject, body: r.campaign.body };
}

export const api = {
  me: () => request<Me>("/api/me"),
  logout: () => request<void>("/auth/logout", { method: "POST" }),

  // One page of a dashboard tab.
  async listEmails(tab: Tab, page: number, limit: number): Promise<Page<EmailListItem>> {
    const res = await request<Page<EmailRow>>(`/api/emails?status=${tab}&page=${page}&limit=${limit}`);
    return { ...res, items: res.items.map(fromRow) };
  },

  // Full-text search (Elasticsearch) over the caller's emails.
  async searchEmails(q: string, limit = 100): Promise<EmailListItem[]> {
    const res = await request<SearchResult>(`/api/emails/search?q=${encodeURIComponent(q)}&limit=${limit}`);
    return res.items.map((h) => ({ ...h, error: null }));
  },

  senders: () => request<Sender[]>("/api/senders"),
  createSender: (name: string) => request<Sender>("/api/senders", { method: "POST", body: JSON.stringify({ name }) }),
  createCampaign: (body: CreateCampaignBody) =>
    request<CampaignCreated>("/api/campaigns", { method: "POST", body: JSON.stringify(body) }),

  slackStatus: () => request<SlackStatus>("/api/slack/status"),
  slackDisconnect: () => request<void>("/api/slack/disconnect", { method: "DELETE" }),
};
