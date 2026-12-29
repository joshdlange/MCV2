import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import type { AdminUser } from "@/pages/admin/users";
import { UserAccess, when, type Editor, type Photo } from "./user-access";

type Details = {
  stats: Record<
    "copies" | "favorites" | "badges" | "following" | "followers" | "approved" | "pending" | "rejected",
    number
  >;
  binders: { id: number; name: string; cards: number }[];
  events: { provider: string; type: string; reason: string; occurred_at: string }[];
  platforms: { platform: string; first_seen_at: string; last_seen_at: string }[];
  mail: { sent: number; latest: string | null };
  photo: Photo;
};
type Invoice = {
  created: number;
  paidAt: number | null;
  status: string;
  amountPaid: number;
  due: number;
  currency: string;
};
function useRecords<T>(id: number, kind: string) {
  return useQuery<T>({
    queryKey: ["/api/admin/users", id, kind],
    retry: false,
    gcTime: 0,
    staleTime: 0,
    queryFn: async ({ signal }) =>
      (await apiRequest("GET", `/api/admin/users/${id}/${kind}`, undefined, signal)).json(),
  });
}
function Invoices({ id }: { id: number }) {
  const { data, isError, refetch } = useRecords<{ preview?: boolean; invoices?: Invoice[] }>(id, "invoices");
  if (isError)
    return (
      <button className="text-red-700 underline" onClick={() => void refetch()}>
        Invoices unavailable. Retry
      </button>
    );
  if (!data) return <p>Loading invoices…</p>;
  if (data.preview) return <p>Live invoices are disabled in development.</p>;
  if (!data.invoices?.length) return <p>No Stripe invoices found.</p>;
  return (
    <div className="divide-y">
      {data.invoices.map((i, index) => {
        const currency = i.currency.toUpperCase();
        const money = new Intl.NumberFormat("en-US", { style: "currency", currency });
        const format = (amount: number) =>
          money.format(amount / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2));
        return (
          <div className="py-2" key={index}>
            <strong>
              {format(i.amountPaid)} {currency} paid
            </strong>{" "}
            · {i.status !== "paid" && `${i.status} · `}
            {format(i.due)} invoiced
            <p className="text-xs text-gray-600">
              {i.paidAt ? "Paid" : "Created"} {when(new Date((i.paidAt || i.created) * 1000).toISOString())}
            </p>
          </div>
        );
      })}
    </div>
  );
}
function Facts({ title, rows }: { title: string; rows: Record<string, ReactNode> }) {
  return (
    <section>
      <h3 className="font-semibold mb-2">{title}</h3>
      <dl className="grid grid-cols-2 rounded-lg border bg-gray-50 gap-4 p-4">
        {Object.entries(rows).map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-gray-600">{label}</dt>
            <dd className="font-medium">{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function Payments({ user: u, data }: { user: AdminUser; data: Details }) {
  const b = u.billing;
  return (
    <>
      <Facts
        title="Subscription"
        rows={{
          Plan: u.plan,
          Provider: b?.provider,
          Status: b?.status.replaceAll("_", " ") || "No verified status",
          Interval: b?.interval,
          "Upgrade recorded": when(u.upgradedAt),
          "Status changed": when(b?.changedAt),
          "Complimentary grant": when(u.complimentaryAccessGrantedAt),
          "Recovery ends": when(b?.recoveryEndsAt),
          ...(b?.pendingAnnual
            ? { "Annual starts": when(new Date(b.pendingAnnual * 1000).toISOString()) }
            : {}),
        }}
      />
      {b?.reason && <p>{b.reason}</p>}
      {u.hasStripe && (
        <section>
          <h3 className="font-semibold">Latest Stripe invoices (up to 12)</h3>
          <p className="text-xs text-gray-600 mb-2">Amounts paid on invoices, before refunds or fees.</p>
          <Invoices id={u.id} />
        </section>
      )}
      {b?.provider === "apple" && (
        <p>Apple reports subscription changes, not individual payment amounts here.</p>
      )}
      <section>
        <h3 className="font-semibold">Recent subscription events</h3>
        {!data.events.length && <p>No recorded events.</p>}
        {data.events.map((e, i) => (
          <div key={i} className="border-b py-2">
            <strong>
              {e.provider} · {e.type.replaceAll("_", " ")}
            </strong>
            <div>{e.reason}</div>
            <p className="text-xs text-gray-600">{when(e.occurred_at)}</p>
          </div>
        ))}
      </section>
    </>
  );
}
function Overview({ user: u, data: d }: { user: AdminUser; data: Details }) {
  const s = d.stats;
  return (
    <>
      <Facts
        title="Account"
        rows={{
          Plan: u.plan,
          "Last login": u.lastLogin ? when(u.lastLogin) : "Never",
          Joined: when(u.createdAt),
          "Login days": u.totalLogins,
          "Login streak": u.loginStreak,
          "Native logins": u.nativeMobileLogins,
          Stage: u.lifecycleStage,
          Onboarding: u.onboardingComplete ? "Complete" : "Incomplete",
          "Heard about MCV": u.heardAbout,
          Visibility: u.profileVisibility,
        }}
      />
      <Facts
        title="Collection"
        rows={{
          "Card entries": u.cardsInCollection,
          "Total copies": s.copies,
          "PC binders": u.pcBinderCount,
          "Shared binders": u.sharedBinders,
          Wishlist: u.wishlistCount,
          Favorites: s.favorites,
          Level: u.collectorLevel,
          XP: u.totalXp,
          Badges: s.badges,
          Followers: s.followers,
          Following: s.following,
        }}
      />
      {d.binders.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">PC binder names and counts</summary>
          {d.binders.map((b) => (
            <p className="border-b py-2" key={b.id}>
              {b.name} · {b.cards} cards
            </p>
          ))}
        </details>
      )}
      <Facts
        title="Image submissions"
        rows={{
          Approved: s.approved,
          Pending: s.pending,
          Rejected: s.rejected,
          "Qualifying reviews": d.photo.n,
        }}
      />
      <Facts
        title="Communication"
        rows={{
          "Marketing emails": u.marketingOptIn ? "On" : "Off",
          Push: u.pushEnabled ? "On" : "Off",
          "Emails logged as sent": d.mail.sent,
          "Last sent": when(d.mail.latest),
        }}
      />
      {d.platforms.map((p) => (
        <Facts
          key={p.platform}
          title={p.platform}
          rows={{ "First seen": when(p.first_seen_at), "Last seen": when(p.last_seen_at) }}
        />
      ))}
    </>
  );
}
export function UserDetails({
  user,
  editor,
  onClose,
  onEdit,
}: {
  user: AdminUser;
  editor?: Editor;
  onClose: () => void;
  onEdit: () => void;
}) {
  const [tab, setTab] = useState("Overview");
  const { data, isError, refetch } = useRecords<Details>(user.id, "details");
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent className="w-full sm:max-w-xl p-0 bg-white text-gray-900 flex flex-col gap-0 [overflow-wrap:anywhere]">
        <header className="px-5 pt-5 border-b">
          <SheetTitle className="pr-7 text-gray-900">{user.username}</SheetTitle>
          <SheetDescription className="text-gray-600">
            {user.email} · #{user.id}
          </SheetDescription>
          <div className="flex items-center justify-between flex-wrap gap-2 my-3">
            <p className="text-sm">
              {user.displayName && `${user.displayName} · `}
              {user.isAdmin ? "Admin" : user.imageAdmin ? "Image Admin" : "Collector"}
              {user.trustedUploader ? " · Trusted uploader" : ""}
            </p>
            <Button variant="outline" size="sm" onClick={onEdit}>
              Edit user
            </Button>
          </div>
          <nav aria-label="User details" className="flex gap-4 text-sm font-semibold">
            {["Overview", "Payments", "Images"].map((t) => (
              <button
                key={t}
                aria-pressed={t === tab}
                onClick={() => setTab(t)}
                className={`py-3 border-b-2 ${tab === t ? "text-red-700 border-red-600" : "border-transparent text-gray-600"}`}
              >
                {t}
              </button>
            ))}
          </nav>
        </header>
        <div key={tab} className="min-h-0 overflow-y-auto p-5 space-y-5 text-sm">
          {isError ? (
            <button className="text-red-700 underline" onClick={() => void refetch()}>
              Could not load user details. Retry
            </button>
          ) : !data ? (
            <p>Loading details…</p>
          ) : tab === "Overview" ? (
            <Overview user={user} data={data} />
          ) : tab === "Payments" ? (
            <Payments user={user} data={data} />
          ) : (
            <UserAccess user={user} photo={data.photo} editor={editor} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
