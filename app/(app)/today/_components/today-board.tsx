"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2Icon, MessageCircleIcon } from "lucide-react";
import { useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useT } from "@/components/lang-provider";
import { attempt } from "@/lib/attempt";
import type { CustomerLanguage } from "@/lib/customer-language.mjs";
import type { ReplyRow } from "@/lib/today/replies";
import {
  daysSince,
  waitingFor,
  whatsappChat,
  winbackMessage,
  type Winback,
} from "@/lib/today/format";
import { formatDateTime } from "@/lib/time";

import { setAppointmentStatus } from "../../appointments/actions";
import { markWinback } from "../actions";

export interface ConfirmRow {
  id: string;
  name: string;
  service: string;
  startsAt: string;
}

/**
 * The first things to do: customers who wrote and wait for an answer (longest first), bookings waiting to be confirmed (soonest first), and
 * customers who came and have not for a while, with a message ready. One tap each; a list that is empty says so.
 */
export function TodayBoard({
  replies,
  confirms,
  showConfirm,
  winback,
  timeZone,
  language,
  businessName,
  bookingUrl,
  now,
  sendSection,
  sendWaiting = 0,
  postSection,
  postsWaiting = 0,
}: {
  replies: ReplyRow[];
  confirms: ConfirmRow[];
  /** A shop that takes no appointments has nothing to confirm: the list is left out. */
  showConfirm: boolean;
  winback: Winback;
  timeZone: string;
  language: CustomerLanguage;
  businessName: string;
  bookingUrl: string | null;
  now: number;
  /** The "To send today" card, between the bookings to confirm and the customers to win back. */
  sendSection?: ReactNode;
  /** How many messages wait in it: the day is not all clear while some do, nor while that is not known (null: the list could not be read). */
  sendWaiting?: number | null;
  /** The "Post today" card, after the messages to send. */
  postSection?: ReactNode;
  /** How many posts it asks about: not all clear while some do, nor while that is not known (null). */
  postsWaiting?: number | null;
}) {
  const translator = useT();
  const { t, tn, lang } = translator;
  const [busy, startTransition] = useTransition();
  const router = useRouter();
  const confirm = (id: string) =>
    startTransition(async () => {
      const result = await attempt(setAppointmentStatus(id, "confirmed", true));
      // (what the booking says to the customer is the calendar's: here the team is told it is done, in their language)
      if (result.ok) toast.success(t("Confirmed."));
      else toast.error(result.message);
      // (also when it was confirmed already, or is gone: the list should say what is true now)
      router.refresh();
    });
  const written = (contactId: string, message?: string, sent = false) =>
    startTransition(async () => {
      const result = await attempt(markWinback(contactId, sent));
      if (result.ok) toast.success(message ?? result.message);
      else toast.error(result.message);
    });
  const allClear =
    replies.length === 0 &&
    (!showConfirm || confirms.length === 0) &&
    sendWaiting === 0 &&
    postsWaiting === 0 &&
    winback.total === 0;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {allClear ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2Icon className="size-5 text-emerald-600" />{" "}
              {t("All clear")}
            </CardTitle>
            <CardDescription>
              {t(
                "Nobody is waiting for an answer, nothing needs confirming, and nobody has gone quiet. Enjoy the day.",
              )}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("Reply to")}</CardTitle>
          <CardDescription>
            {t(
              "Customers who wrote and have not had an answer, the longest wait first.",
            )}
          </CardDescription>
          <CardAction>
            {replies.length ? <Badge>{replies.length}</Badge> : null}
          </CardAction>
        </CardHeader>
        <CardContent>
          {replies.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("Nobody is waiting for an answer.")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y">
              {replies.slice(0, 8).map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{row.name}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      {row.preview ?? "…"}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {waitingFor(row.at, now, translator)}
                      {row.unread > 1
                        ? ` · ${t("{n} messages", { n: row.unread })}`
                        : ""}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    nativeButton={false}
                    render={<Link href={`/inbox/${row.id}`} />}
                  >
                    {t("Reply")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {replies.length > 8 ? (
            <Button
              variant="link"
              size="sm"
              className="mt-2 px-0"
              nativeButton={false}
              render={<Link href="/inbox" />}
            >
              {t("And {n} more in the inbox", { n: replies.length - 8 })}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {showConfirm ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("Confirm")}</CardTitle>
            <CardDescription>
              {t(
                "Bookings in the next two weeks that wait for you to say yes, the soonest first.",
              )}
            </CardDescription>
            <CardAction>
              {confirms.length ? <Badge>{confirms.length}</Badge> : null}
            </CardAction>
          </CardHeader>
          <CardContent>
            {confirms.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("Nothing waits for you to confirm.")}
              </p>
            ) : (
              <ul className="flex flex-col divide-y">
                {confirms.slice(0, 8).map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{row.name}</span>
                      <span className="text-sm text-muted-foreground">
                        {row.service} ·{" "}
                        {formatDateTime(row.startsAt, timeZone, lang)}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => confirm(row.id)}
                    >
                      {t("Confirm")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {confirms.length > 8 ? (
              <Button
                variant="link"
                size="sm"
                className="mt-2 px-0"
                nativeButton={false}
                render={<Link href="/appointments" />}
              >
                {t("And {n} more in Appointments", { n: confirms.length - 8 })}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {sendSection}

      {postSection}

      <Card>
        <CardHeader>
          <CardTitle>{t("Win back")}</CardTitle>
          <CardDescription>
            {t(
              "Customers who came before and have not for two months, the most loyal first. The message is ready: you send it from your own WhatsApp, and they are left alone for 30 days.",
            )}
          </CardDescription>
          <CardAction>
            {winback.total ? <Badge>{winback.total}</Badge> : null}
          </CardAction>
        </CardHeader>
        <CardContent>
          {winback.people.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("Nobody has gone quiet.")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y">
              {winback.people.map((person) => {
                const chat = whatsappChat(
                  person.phone,
                  winbackMessage(
                    language,
                    person.name,
                    businessName,
                    bookingUrl,
                  ),
                );
                return (
                  <li
                    key={person.contactId}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <span className="flex min-w-0 flex-col">
                      <Link
                        href={`/contacts/${person.contactId}`}
                        className="truncate font-medium hover:underline"
                      >
                        {person.name}
                      </Link>
                      <span className="text-sm text-muted-foreground">
                        {tn(person.visits, "{n} visit", "{n} visits")} ·{" "}
                        {tn(
                          daysSince(person.lastVisitAt, now),
                          "last came {n} day ago",
                          "last came {n} days ago",
                        )}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {chat ? (
                        <Button
                          size="sm"
                          nativeButton={false}
                          render={
                            <a
                              href={chat}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() =>
                                written(
                                  person.contactId,
                                  t("Marked as written to."),
                                  true,
                                )
                              }
                            />
                          }
                        >
                          <MessageCircleIcon /> {t("Message on WhatsApp")}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => written(person.contactId)}
                      >
                        {t("Not now")}
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {winback.total > winback.people.length ? (
            <Button
              variant="link"
              size="sm"
              className="mt-2 px-0"
              nativeButton={false}
              render={<Link href="/contacts?activity=inactive_60d" />}
            >
              {t(
                "{n} more. Contacts shows everyone not seen for two months",
                { n: winback.total - winback.people.length },
              )}
            </Button>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
