import { useState, useEffect, useLayoutEffect, useRef, useCallback, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Award, Bell, CheckCheck, Image as ImageIcon, UserPlus, Users, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { formatDistanceToNow } from "date-fns";
import { useAppStore } from "@/lib/store";
import { vaultCoverThumb } from "@/lib/vaultCovers";
import "@/styles/notification-panel.css";

function coverThumbFor(n: { type: string; data?: string }): string | null {
  if (n.type !== 'vault_cover_unlocked') return null;
  try { return vaultCoverThumb(JSON.parse(n.data || '{}').highlight); } catch { return null; }
}

interface Notification {
  id: number;
  type: string;
  title: string;
  message: string;
  data?: string;
  isRead: boolean;
  createdAt: string;
}

// Icon + accent for the notification types the server actually sends.
// Unknown/legacy types fall back to the plain bell.
const CATEGORY: Record<string, { icon: LucideIcon; rgb: string }> = {
  badge_earned: { icon: Award, rgb: "251, 191, 36" },
  achievement_unlocked: { icon: Award, rgb: "251, 191, 36" },
  new_friend: { icon: Users, rgb: "34, 211, 238" },
  new_follower: { icon: UserPlus, rgb: "34, 211, 238" },
  image_approved: { icon: ImageIcon, rgb: "52, 211, 153" },
  vault_cover_unlocked: { icon: Award, rgb: "161, 96, 255" },
};
const FALLBACK = { icon: Bell, rgb: "239, 43, 43" };

const SHEET_QUERY = "(max-width: 639px)";
const GAP = 8;
const MARGIN = 8;

export function NotificationBell({ tone = "light" }: { tone?: "light" | "dark" } = {}) {
  const [isOpen, setIsOpen] = useState(false);
  const [sheet, setSheet] = useState(() => typeof window !== "undefined" && window.matchMedia(SHEET_QUERY).matches);
  const [pos, setPos] = useState<CSSProperties>({});
  const bellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const { currentUser } = useAppStore();

  // Get unread notification count
  const { data: unreadCountData } = useQuery({
    queryKey: ['/api/notifications/unread-count'],
    refetchInterval: 120000,
    staleTime: 60000,
    refetchOnWindowFocus: false,
  });
  const unreadCount = (unreadCountData as { count: number })?.count || 0;

  // Get notifications (only while open; opening does NOT mark anything read)
  const { data: notificationsData, isLoading } = useQuery({
    queryKey: ['/api/notifications'],
    enabled: isOpen,
  });
  const notifications = (notificationsData as Notification[]) || [];

  // Mark notification as read
  const markAsReadMutation = useMutation({
    mutationFn: async (notificationId: number) => {
      const response = await apiRequest('PUT', `/api/notifications/${notificationId}/read`);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/notifications'] });
      queryClient.invalidateQueries({ queryKey: ['/api/notifications/unread-count'] });
    },
    onError: (error) => {
      console.error('Mark as read error:', error);
      toast({
        title: "Error",
        description: "Failed to mark notification as read",
        variant: "destructive",
      });
    },
  });

  // Mark all as read
  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest('PUT', '/api/notifications/mark-all-read');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/notifications'] });
      queryClient.invalidateQueries({ queryKey: ['/api/notifications/unread-count'] });
      queryClient.refetchQueries({ queryKey: ['/api/notifications/unread-count'] });
      toast({
        title: "All notifications marked as read",
        description: "Your notifications have been cleared.",
      });
    },
    onError: (error) => {
      console.error('Mark all as read error:', error);
      toast({
        title: "Error",
        description: "Failed to mark all notifications as read. Please try again.",
        variant: "destructive",
      });
    },
  });

  const close = useCallback((returnFocus = true) => {
    setIsOpen(false);
    if (returnFocus) requestAnimationFrame(() => bellRef.current?.focus());
  }, []);

  const handleNotificationClick = (notification: Notification) => {
    if (!notification.isRead) {
      markAsReadMutation.mutate(notification.id);
    }
    if (notification.type === 'badge_earned' || notification.type === 'achievement_unlocked') {
      setLocation('/social?tab=badges');
      close(false);
    } else if (notification.type === 'vault_cover_unlocked') {
      let highlight = '';
      try { highlight = JSON.parse(notification.data || '{}').highlight || ''; } catch { /* ignore */ }
      if (currentUser?.username) {
        const q = `?vaultCovers=open${highlight ? `&highlight=${encodeURIComponent(highlight)}` : ''}`;
        setLocation(`/collectors/${encodeURIComponent(currentUser.username)}${q}`);
      }
      close(false);
    }
  };

  // Desktop: anchor under the bell, clamped inside the viewport on every side.
  const place = useCallback(() => {
    const bell = bellRef.current;
    if (!bell) return;
    const isSheet = window.matchMedia(SHEET_QUERY).matches;
    setSheet(isSheet);
    if (isSheet) return;
    const r = bell.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const width = Math.min(400, vw - MARGIN * 2);
    const left = Math.min(Math.max(MARGIN, r.right - width), vw - width - MARGIN);
    const top = r.bottom + GAP;
    setPos({ top, left, width, maxHeight: Math.max(240, vh - top - MARGIN * 2) });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [isOpen, place]);

  // Escape (also used by the Android back handler for open dialogs) and outside clicks close it.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || bellRef.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    requestAnimationFrame(() => closeRef.current?.focus({ preventScroll: true }));
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [isOpen, close]);

  // Phone sheet: the page behind does not scroll.
  useEffect(() => {
    if (!isOpen || !sheet) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [isOpen, sheet]);

  const panel = isOpen && createPortal(
    <>
      {sheet && <div className="ntf-backdrop" aria-hidden="true" />}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal={sheet ? true : undefined}
        aria-labelledby="ntf-title"
        data-state="open"
        className={`ntf-panel ${sheet ? "ntf-panel--sheet" : "ntf-panel--pop"}`}
        style={sheet ? undefined : pos}
        data-testid="notification-panel"
      >
        <div className="ntf-head">
          {sheet && <span className="ntf-grip" aria-hidden="true" />}
          <div className="ntf-head__row">
            <h2 id="ntf-title" className="ntf-title">Notifications</h2>
            <div className="ntf-head__actions">
              {unreadCount > 0 && (
                <button type="button" className="ntf-btn" onClick={() => markAllReadMutation.mutate()}
                  disabled={markAllReadMutation.isPending} data-testid="button-mark-all-read">
                  <CheckCheck aria-hidden="true" /> Mark all read
                </button>
              )}
              <button ref={closeRef} type="button" className="ntf-btn ntf-btn--icon" onClick={() => close()} aria-label="Close notifications" data-testid="button-close-notifications">
                <X aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        <div className="ntf-body">
          {isLoading ? (
            <div role="status" className="ntf-empty">Loading notifications…</div>
          ) : notifications.length === 0 ? (
            <div className="ntf-empty">
              <Bell aria-hidden="true" className="mx-auto mb-2 h-8 w-8 opacity-30" />
              No notifications yet
            </div>
          ) : (
            <ul className="ntf-list">
              {notifications.map((n) => {
                const cat = CATEGORY[n.type] ?? FALLBACK;
                const Icon = cat.icon;
                const thumb = coverThumbFor(n);
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      className={`ntf-item${n.isRead ? "" : " ntf-item--unread"}`}
                      style={{ ["--ntf-rgb" as any]: cat.rgb }}
                      onClick={() => handleNotificationClick(n)}
                      data-testid={`notification-${n.id}`}
                    >
                      {thumb ? (
                        <img src={thumb} alt="" className="ntf-thumb" />
                      ) : (
                        <span className="ntf-icon" aria-hidden="true"><Icon /></span>
                      )}
                      <span className="ntf-text">
                        <span className="ntf-item__title">{n.title}</span>
                        <span className="ntf-item__msg">{n.message}</span>
                        <span className="ntf-item__time">{formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}</span>
                      </span>
                      {!n.isRead && <span className="ntf-dot"><span className="sr-only">Unread</span></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </>,
    document.body,
  );

  return (
    <div className="relative">
      <Button
        ref={bellRef}
        variant="ghost"
        size="icon"
        className={tone === "dark"
          ? "relative bg-white/5 text-white/85 hover:text-white hover:bg-white/10 border border-white/20 rounded-lg"
          : "relative text-gray-700 hover:text-gray-900 hover:bg-gray-100 border border-gray-300 rounded-lg"}
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-testid="button-notifications"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <Badge
            variant="destructive"
            className="absolute -top-1 -right-1 h-5 min-w-5 px-1 flex items-center justify-center text-xs bg-red-500 text-white"
            aria-hidden="true"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </Badge>
        )}
      </Button>
      {panel}
    </div>
  );
}
