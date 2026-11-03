import { formatDateTime, preview } from "@/lib/format";
import type { EmailListItem, EmailStatus, Tab } from "@/types/api";
import { AlertIcon, ClockIcon, SendIcon } from "./icons";
import { Badge, type BadgeTone } from "./ui/Badge";
import { Table, type Column } from "./ui/Table";

const STATUS: Record<EmailStatus, { tone: BadgeTone; label: string }> = {
  scheduled: { tone: "orange", label: "Scheduled" },
  rate_limited_delayed: { tone: "amber", label: "Delayed by limit" },
  processing: { tone: "blue", label: "Sending" },
  sent: { tone: "grey", label: "Sent" },
  failed: { tone: "red", label: "Failed" },
};

// Status pill; failed emails show their error on hover.
function StatusBadge({ email }: { email: EmailListItem }) {
  const { tone, label } = STATUS[email.status];
  const icon = email.status === "failed" ? <AlertIcon className="size-3" /> : email.status === "sent" ? null : <ClockIcon className="size-3" />;
  return (
    <Badge tone={tone} icon={icon} title={email.error ?? undefined}>
      {label}
    </Badge>
  );
}

const recipient: Column<EmailListItem> = {
  key: "email",
  header: "Email",
  className: "w-[26%]",
  render: (e) => (
    <span className="block truncate text-zinc-900">
      <span className="text-zinc-500">To: </span>
      {e.recipient}
    </span>
  ),
};

const subject: Column<EmailListItem> = {
  key: "subject",
  header: "Subject",
  render: (e) => (
    <span className="block truncate">
      <span className="font-medium text-zinc-900">{e.subject}</span>
      <span className="text-zinc-400"> - {preview(e.body)}</span>
    </span>
  ),
};

const status: Column<EmailListItem> = { key: "status", header: "Status", className: "w-40", render: (e) => <StatusBadge email={e} /> };

// Column sets per tab; only the time column differs.
const COLUMNS: Record<Tab, Column<EmailListItem>[]> = {
  scheduled: [
    recipient,
    subject,
    { key: "time", header: "Scheduled for", className: "w-56 tabular-nums text-zinc-600", render: (e) => formatDateTime(e.scheduledAt) },
    status,
  ],
  sent: [
    recipient,
    subject,
    { key: "time", header: "Sent at", className: "w-56 tabular-nums text-zinc-600", render: (e) => formatDateTime(e.sentAt) || "Not sent" },
    status,
  ],
};

const EMPTY: Record<Tab, { icon: React.ReactNode; title: string; hint: string }> = {
  scheduled: { icon: <ClockIcon className="size-5" />, title: "Nothing scheduled", hint: "Compose an email to schedule your first campaign." },
  sent: { icon: <SendIcon className="size-5" />, title: "No sent emails yet", hint: "Scheduled emails appear here once they go out." },
};

// The dashboard list for either tab, or for search results (searching = different empty state).
export function EmailTable({ tab, rows, searching }: { tab: Tab; rows: EmailListItem[] | null; searching: boolean }) {
  const empty = searching ? { ...EMPTY[tab], title: "No matches", hint: "Try a different recipient, subject or word from the body." } : EMPTY[tab];
  return (
    <Table
      caption={tab === "scheduled" ? "Scheduled emails" : "Sent emails"}
      columns={COLUMNS[tab]}
      rows={rows}
      rowKey={(e) => e.id}
      empty={
        <div className="flex flex-col items-center gap-2 text-zinc-500">
          <span className="grid size-10 place-items-center rounded-full bg-zinc-100 text-zinc-400">{empty.icon}</span>
          <p className="font-medium text-zinc-800">{empty.title}</p>
          <p className="text-sm">{empty.hint}</p>
        </div>
      }
    />
  );
}
