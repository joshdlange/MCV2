import { useState, type ReactNode } from "react";
import {
  ArrowLeft, Palette, Settings, UserPlus, UserCheck, MessageCircle, MoreVertical,
  ShieldOff, Flag, MapPin, Globe, Instagram, ExternalLink, Calendar, Star, Zap,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ComicBolt } from "@/components/ui/comic-bolt";
import { VaultCoverBanner } from "@/components/profile/VaultCoverBanner";
import { avatarUrl } from "@/lib/collectorAvatars";
import { normalizeExternalProfileUrl } from "@shared/externalProfileUrl";

export interface HeroUser {
  id: number;
  username: string;
  displayName: string;
  photoURL?: string;
  bio?: string;
  location?: string;
  website?: string;
  instagramUrl?: string;
  whatnotUrl?: string;
  isAdmin: boolean;
  plan: string;
  createdAt: string;
  collectorAvatarKey?: string | null;
  vaultCoverId?: string | null;
  collectorFocus?: string | null;
}

export interface HeroFollowInfo {
  followerCount: number;
  followingCount: number;
  friendCount: number;
  isFollowing: boolean;
  followsYou: boolean;
  isFriend: boolean;
  canFollow: boolean;
}

/**
 * Collector identity card. The Vault Cover stays the centrepiece (only its
 * top edge and bottom fade are darkened); the avatar, name, username and
 * level tag overlap its lower edge so they read as one unit with the cover.
 * Owner-only controls (Edit Cover, Edit Profile) never render for visitors.
 */
export function ProfileHero({
  user, level, isOwnProfile, followInfo, coverNew, onEditCover, onEditProfile,
  onFollow, followPending, onMessage, onBlock, onReport,
}: {
  user: HeroUser;
  level: number;
  isOwnProfile: boolean;
  followInfo?: HeroFollowInfo;
  coverNew?: boolean;
  onEditCover: () => void;
  onEditProfile: () => void;
  onFollow: () => void;
  followPending: boolean;
  onMessage: () => void;
  onBlock: () => void;
  onReport: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isSuperHero = user.plan === "SUPER_HERO";
  // Usernames only on public-facing pages — never real names.
  const displayName = user.username || user.displayName;
  const website = normalizeExternalProfileUrl(user.website);
  const instagram = normalizeExternalProfileUrl(user.instagramUrl, ["instagram.com"]);
  const whatnot = normalizeExternalProfileUrl(user.whatnotUrl, ["whatnot.com"]);

  const actions: ReactNode = isOwnProfile ? null : (
    <>
      {followInfo && (followInfo.canFollow || followInfo.isFollowing) && (
        <button
          type="button"
          onClick={onFollow}
          disabled={followPending}
          className={`cc-btn cc-btn--sm cc-focus justify-center disabled:opacity-60${followInfo.isFollowing ? "" : " cc-btn--primary"}`}
          data-testid="button-follow"
          aria-pressed={followInfo.isFollowing}
        >
          {followInfo.isFriend ? <UserCheck aria-hidden="true" /> : followInfo.isFollowing ? <UserCheck aria-hidden="true" /> : <UserPlus aria-hidden="true" />}
          <span>{followInfo.isFriend ? "Friends" : followInfo.isFollowing ? "Following" : followInfo.followsYou ? "Follow Back" : "Follow"}</span>
        </button>
      )}
      <button type="button" onClick={onMessage} className="cc-btn cc-btn--sm cc-focus justify-center" data-testid="button-message">
        <MessageCircle aria-hidden="true" />
        <span>Message</span>
      </button>
      <div className="relative">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="cc-btn cc-btn--sm cc-btn--icon cc-focus"
          aria-label="More actions"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="button-profile-more"
        >
          <MoreVertical aria-hidden="true" />
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} aria-hidden="true" />
            <div role="menu" className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-50 min-w-[150px] overflow-hidden">
              <button role="menuitem" className="w-full text-left px-4 py-3 text-sm text-orange-600 hover:bg-orange-50 flex items-center gap-2"
                onClick={() => { setMenuOpen(false); onBlock(); }} data-testid="button-block-user">
                <ShieldOff className="w-4 h-4" /> Block User
              </button>
              <button role="menuitem" className="w-full text-left px-4 py-3 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                onClick={() => { setMenuOpen(false); onReport(); }} data-testid="button-report-user">
                <Flag className="w-4 h-4" /> Report User
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );

  return (
    <header className="relative" aria-label={`${displayName}'s collector profile`}>
      <VaultCoverBanner coverId={user.vaultCoverId} className="cc-cover h-40 sm:h-56 lg:h-64">
        <div className="cc-cover__shade" aria-hidden="true" />
        <div className="absolute top-3 left-3 sm:top-4 sm:left-4">
          <button type="button" onClick={() => window.history.back()} className="cc-cover__btn" data-testid="button-profile-back" aria-label="Back">
            <ArrowLeft className="w-4 h-4" aria-hidden="true" /> <span className="max-[379px]:sr-only">Back</span>
          </button>
        </div>
        {isOwnProfile && (
          /* Owner actions live together on the cover, so Edit Profile no longer needs its own row. */
          <div className="absolute top-3 right-3 sm:top-4 sm:right-4 flex items-center gap-2">
            <button type="button" onClick={onEditProfile} className="cc-cover__btn" data-testid="button-edit-profile" aria-label="Edit Profile">
              <Settings className="w-4 h-4" aria-hidden="true" /> <span className="max-[379px]:sr-only">Edit Profile</span>
            </button>
            <button type="button" onClick={onEditCover} className="cc-cover__btn" data-testid="button-edit-cover" aria-label={coverNew ? "Edit Cover, new cover unlocked" : "Edit Cover"}>
              <Palette className="w-4 h-4" aria-hidden="true" /> <span className="max-[379px]:sr-only">Edit Cover</span>
              {/* Inside the button: the angular clip-path would cut off an overhanging badge. */}
              {coverNew && (
                <span className="bg-yellow-400 text-yellow-950 text-[10px] leading-none font-black px-1.5 py-1 rounded-full" data-testid="badge-cover-new" aria-hidden="true">NEW</span>
              )}
            </button>
          </div>
        )}
      </VaultCoverBanner>

      <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex flex-col md:flex-row md:items-end gap-3 md:gap-6 -mt-11 sm:-mt-16 md:-mt-20">
          <div className="cc-enter-fade flex items-end gap-3 sm:gap-4 min-w-0 flex-1">
            <div className={`cc-avatar${isSuperHero ? " cc-avatar--hero" : ""}`}>
              <Avatar className="w-[4.75rem] h-[4.75rem] min-[400px]:w-24 min-[400px]:h-24 sm:w-28 sm:h-28 md:w-36 md:h-36 bg-[var(--cc-bg)]">
                <AvatarImage referrerPolicy="no-referrer" src={avatarUrl(user.collectorAvatarKey) ?? user.photoURL} alt={displayName} />
                <AvatarFallback className="bg-red-600 text-white text-4xl font-bold">{displayName.charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              {isSuperHero && (
                <span className="cc-avatar__star" aria-label="Super Hero member">
                  <Star className="w-3.5 h-3.5 text-yellow-950 fill-yellow-950" aria-hidden="true" />
                </span>
              )}
            </div>
            <div className="min-w-0 pb-1">
              <h1 className="cc-name text-[1.8rem] min-[400px]:text-[2.1rem] sm:text-[2.7rem] md:text-[3.2rem]" data-testid="text-profile-name">{displayName}</h1>
              <p className="text-[0.8rem] text-white/60 mt-1 break-all">
                @{user.username}
                {followInfo?.followsYou && !followInfo.isFriend && !isOwnProfile && (
                  <span className="ml-2 text-[0.62rem] font-bold uppercase tracking-[0.1em] text-white/75 border border-white/25 px-1.5 py-0.5">Follows you</span>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span className="cc-tag" data-testid="text-profile-level"><ComicBolt className="w-3 h-3" /> Level {level}</span>
                {isSuperHero && <span className="cc-tag"><Star className="w-3 h-3 fill-current" aria-hidden="true" /> Super Hero</span>}
                {user.isAdmin && <span className="cc-tag cc-tag--red"><Zap className="w-3 h-3" aria-hidden="true" /> Admin</span>}
              </div>
            </div>
          </div>
          {actions && (
            /* Visitor actions: a full-width Follow / Message pair on phones, compact on desktop. */
            <div className="cc-enter-fade grid grid-cols-[1fr_1fr_auto] md:flex md:flex-wrap items-center gap-2 md:pb-2 md:justify-end" style={{ ["--cc-base" as any]: "120ms" }}>
              {actions}
            </div>
          )}
        </div>

        <div className="cc-enter-fade mt-3 md:mt-4 grid gap-3 md:gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start" style={{ ["--cc-base" as any]: "180ms" }}>
          <div className="min-w-0 space-y-1.5 md:space-y-2">
            {user.bio && <p className="text-sm md:text-[0.95rem] text-white/85 max-w-2xl break-words leading-snug md:leading-relaxed" data-testid="text-profile-bio">{user.bio}</p>}
            {user.collectorFocus && (
              <p className="text-[0.82rem] md:text-sm max-w-2xl break-words leading-snug">
                <span className="text-[0.64rem] md:text-[0.68rem] font-bold uppercase tracking-[0.12em] text-[var(--cc-red)] mr-2">Collecting focus</span>
                <span className="text-white/80">{user.collectorFocus}</span>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[0.76rem] md:text-[0.8rem] text-white/60">
              {user.location && <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" aria-hidden="true" /> {user.location}</span>}
              {website && (
                <a href={website} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[var(--cc-cyan)] hover:underline min-w-0 max-w-full">
                  <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> <span className="break-all">{user.website}</span>
                </a>
              )}
              {instagram && (
                <a href={instagram} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[var(--cc-pink)] hover:underline">
                  <Instagram className="w-3.5 h-3.5" aria-hidden="true" /> Instagram
                </a>
              )}
              {whatnot && (
                <a href={whatnot} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[var(--cc-violet)] hover:underline">
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Whatnot
                </a>
              )}
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" aria-hidden="true" /> Joined {new Date(user.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
              </span>
            </div>
          </div>

          {followInfo && (
            <div className="cc-panel cc-panel--quiet cc-panel--sm cc-social grid grid-cols-3 gap-3 px-3 py-2 md:px-4 md:py-3 md:min-w-[300px]" data-testid="text-follow-counts">
              {[
                { n: followInfo.followerCount, l: "Followers" },
                { n: followInfo.followingCount, l: "Following" },
                { n: followInfo.friendCount, l: "Friends" },
              ].map(({ n, l }, i) => (
                <div key={l} className={`cc-social-count${i ? " border-l border-white/10 pl-3" : ""}`}>
                  <span className="cc-num cc-social-count__num text-white">{n.toLocaleString()}</span>
                  <span className="cc-social-count__label">{l}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
