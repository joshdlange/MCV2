export type HeroInterval = "monthly" | "annual";
export interface HeroBilling {
  provider: "stripe" | "apple" | "complimentary" | "unknown";
  interval?: HeroInterval;
  status: string;
  renewal?: number;
  cancellation?: number;
  pending?: number;
  switchAllowed?: boolean;
  undoAllowed?: boolean;
  revision?: string;
  notice?: string;
}
