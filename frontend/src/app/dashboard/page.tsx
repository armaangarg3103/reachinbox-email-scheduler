"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ComposeModal } from "@/components/ComposeModal";
import { EmailTable } from "@/components/EmailTable";
import { RefreshIcon, SearchIcon } from "@/components/icons";
import { Sidebar } from "@/components/Sidebar";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { ApiError, api } from "@/lib/api";
import type { EmailListItem, EmailStatus, Me, SlackStatus, Tab } from "@/types/api";

const PAGE_SIZE = 20;
const REFRESH_MS = 5000;
const TAB_STATUSES: Record<Tab, EmailStatus[]> = {
  scheduled: ["scheduled", "processing", "rate_limited_delayed"],
  sent: ["sent", "failed"],
};

// Dashboard: sidebar + searchable, paginated email list for the active tab, refreshed every 5 s.
export default function DashboardPage() {
  const router = useRouter();
  const toast = useToast();
  const [me, setMe] = useState<Me | null>(null);
  const [slack, setSlack] = useState<SlackStatus | null>(null);
  const [tab, setTab] = useState<Tab>("scheduled");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<EmailListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<Tab, number | undefined>>({ scheduled: undefined, sent: undefined });
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);

  // Sends the user to /login on 401, otherwise shows the error once.
  const handleError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      else toast("error", (err as Error).message);
    },
    [router, toast],
  );

  // Loads the visible rows (list page or search hits for this tab) and both tab counts.
  const load = useCallback(async () => {
    const other: Tab = tab === "scheduled" ? "sent" : "scheduled";
    if (search) {
      const [hits, a, b] = await Promise.all([api.searchEmails(search), api.listEmails(tab, 1, 1), api.listEmails(other, 1, 1)]);
      const visible = hits.filter((h) => TAB_STATUSES[tab].includes(h.status));
      setRows(visible);
      setTotal(visible.length);
      setCounts({ [tab]: a.total, [other]: b.total } as Record<Tab, number>);
    } else {
      const [list, b] = await Promise.all([api.listEmails(tab, page, PAGE_SIZE), api.listEmails(other, 1, 1)]);
      setRows(list.items);
      setTotal(list.total);
      setCounts({ [tab]: list.total, [other]: b.total } as Record<Tab, number>);
    }
  }, [tab, page, search]);

  // Profile + Slack status once; also reports the Slack OAuth result from the ?slack= redirect.
  useEffect(() => {
    api.me().then(setMe, handleError);
    api.slackStatus().then(setSlack, () => setSlack({ connected: false }));
    const result = new URLSearchParams(window.location.search).get("slack");
    if (result) {
      toast(result === "connected" ? "success" : "error", result === "connected" ? "Slack connected. Limit alerts will post there." : "Slack connection didn't complete. Try again.");
      window.history.replaceState(null, "", "/dashboard");
    }
  }, [handleError, toast]);

  // (Re)load when tab/page/search change, then poll every 5 s while mounted.
  useEffect(() => {
    let cancelled = false;
    const tick = () => load().catch((err: unknown) => !cancelled && handleError(err));
    tick();
    const id = setInterval(tick, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [load, handleError]);

  // Debounces the search box so ES isn't queried on every keystroke.
  useEffect(() => {
    const id = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(id);
  }, [query]);

  // Switching tab or search resets to page 1 and shows skeletons.
  function changeTab(next: Tab) {
    setTab(next);
    setPage(1);
    setRows(null);
  }

  async function refreshNow() {
    setRefreshing(true);
    await load().catch(handleError).finally(() => setRefreshing(false));
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;

  return (
    <div className="flex min-h-dvh flex-col bg-white md:h-dvh md:flex-row">
      <Sidebar
        me={me}
        tab={tab}
        onTab={changeTab}
        counts={counts}
        slack={slack}
        onCompose={() => setComposeOpen(true)}
        onDisconnectSlack={async () => {
          try {
            await api.slackDisconnect();
            setSlack({ connected: false });
            toast("success", "Slack disconnected.");
          } catch (err) {
            handleError(err);
          }
        }}
        onLogout={async () => {
          await api.logout().catch(() => undefined);
          router.replace("/login");
        }}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 px-4 pt-4 pb-3 md:px-6">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-zinc-400" />
            <Input
              variant="filled"
              type="search"
              aria-label="Search emails"
              placeholder="Search by recipient, subject or message"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              className="pl-10"
            />
          </div>
          <Button variant="ghost" onClick={refreshNow} aria-label="Refresh" className="px-2.5">
            {refreshing ? <Spinner /> : <RefreshIcon />}
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto px-2 md:px-4">
          <EmailTable tab={tab} rows={rows} searching={search !== ""} />
        </div>

        {!search && total > PAGE_SIZE && (
          <nav aria-label="Pagination" className="flex items-center justify-end gap-3 border-t border-zinc-100 px-6 py-3 text-sm text-zinc-600">
            <span className="tabular-nums">
              {from}–{Math.min(page * PAGE_SIZE, total)} of {total}
            </span>
            <Button variant="ghost" className="px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button variant="ghost" className="px-3 py-1.5" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </nav>
        )}
        {search && rows && (
          <p className="border-t border-zinc-100 px-6 py-3 text-sm text-zinc-500">
            {total} {total === 1 ? "match" : "matches"} in {tab === "scheduled" ? "Scheduled" : "Sent"}
          </p>
        )}
      </main>

      <ComposeModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        onScheduled={() => {
          changeTab("scheduled");
        }}
      />
    </div>
  );
}
