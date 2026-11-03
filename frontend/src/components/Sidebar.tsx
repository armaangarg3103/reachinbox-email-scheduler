"use client";

import { useState } from "react";
import { links } from "@/lib/api";
import type { Me, SlackStatus, Tab } from "@/types/api";
import { ClockIcon, LogoutIcon, QueueIcon, SendIcon, SlackIcon } from "./icons";
import { Button } from "./ui/Button";
import { Tabs } from "./ui/Tabs";

interface Props {
  me: Me | null;
  tab: Tab;
  onTab: (tab: Tab) => void;
  counts: Record<Tab, number | undefined>;
  slack: SlackStatus | null;
  onCompose: () => void;
  onDisconnectSlack: () => Promise<void>;
  onLogout: () => void;
}

// User avatar, or their initial on green when there's no photo.
function Avatar({ me }: { me: Me }) {
  return me.avatar ? (
    // eslint-disable-next-line @next/next/no-img-element -- Google avatar host isn't worth a next/image remote config
    <img src={me.avatar} alt="" referrerPolicy="no-referrer" className="size-9 shrink-0 rounded-full object-cover" />
  ) : (
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-green-600 text-sm font-semibold text-white">{me.name[0]?.toUpperCase()}</span>
  );
}

// Left rail from the Figma: logo, user card, Compose, the Scheduled/Sent tabs; plus Slack, Bull Board and logout.
export function Sidebar({ me, tab, onTab, counts, slack, onCompose, onDisconnectSlack, onLogout }: Props) {
  const [disconnecting, setDisconnecting] = useState(false);

  return (
    <aside className="flex w-full shrink-0 flex-col gap-5 border-b border-zinc-100 p-4 md:h-dvh md:w-64 md:border-r md:border-b-0">
      <p className="font-pixel text-[34px] leading-none tracking-tight text-zinc-950" aria-label="ONB">
        ONB
      </p>

      <div className="flex items-center gap-3 rounded-xl bg-zinc-50 p-2.5">
        {me ? (
          <>
            <Avatar me={me} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-zinc-900">{me.name}</p>
              <p className="truncate text-xs text-zinc-500">{me.email}</p>
            </div>
          </>
        ) : (
          <div className="flex w-full items-center gap-3" aria-hidden>
            <span className="size-9 animate-pulse rounded-full bg-zinc-200" />
            <span className="h-3 flex-1 animate-pulse rounded bg-zinc-200" />
          </div>
        )}
      </div>

      <Button variant="outline" onClick={onCompose} className="w-full">
        Compose New Email
      </Button>

      <nav aria-label="Mailboxes" className="flex flex-col gap-2">
        <p className="px-3 text-[11px] font-medium tracking-wide text-zinc-400">CORE</p>
        <Tabs
          label="Mailboxes"
          value={tab}
          onChange={onTab}
          items={[
            { value: "scheduled", label: "Scheduled", icon: <ClockIcon />, count: counts.scheduled },
            { value: "sent", label: "Sent", icon: <SendIcon />, count: counts.sent },
          ]}
        />
      </nav>

      <div className="mt-auto flex flex-col gap-1 border-t border-zinc-100 pt-4 text-sm">
        <div className="flex items-center gap-3 px-3 py-2">
          <SlackIcon className="size-4 text-zinc-500" />
          <div className="min-w-0 flex-1">
            <p className="text-zinc-800">Slack alerts</p>
            <p className="truncate text-xs text-zinc-500">
              {slack === null
                ? "Checking…"
                : !slack.connected
                  ? "Not connected"
                  : slack.active
                    ? `${slack.teamName} ${slack.channel}`
                    : "Disconnected by Slack, reconnect"}
            </p>
          </div>
          {slack?.connected && slack.active ? (
            <Button
              variant="danger"
              className="px-2 py-1 text-xs"
              loading={disconnecting}
              onClick={async () => {
                setDisconnecting(true);
                await onDisconnectSlack().finally(() => setDisconnecting(false));
              }}
            >
              Disconnect
            </Button>
          ) : (
            <a href={links.slackConnect} className="rounded-md px-2 py-1 text-xs font-medium text-green-700 hover:bg-green-50">
              Connect
            </a>
          )}
        </div>
        <a href={links.bullBoard} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-lg px-3 py-2 text-zinc-700 hover:bg-zinc-50">
          <QueueIcon className="size-4 text-zinc-500" /> Queue dashboard
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        <button onClick={onLogout} className="flex items-center gap-3 rounded-lg px-3 py-2 text-left text-zinc-700 hover:bg-zinc-50">
          <LogoutIcon className="size-4 text-zinc-500" /> Log out
        </button>
      </div>
    </aside>
  );
}
