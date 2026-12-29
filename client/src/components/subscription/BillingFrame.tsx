import type { ReactNode } from "react";
import logo from "@assets/Marvelous_Card_Valut_-_Trans_1772678671637.png";
export function BillingFrame({ premium, children }: { premium: boolean; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-gray-950 text-white px-3 py-6 sm:py-10">
      <div className="mx-auto max-w-lg rounded-2xl bg-gradient-to-b from-slate-900 to-gray-950 border border-slate-700 p-4 sm:p-6 space-y-5">
        <header className="flex gap-4 items-center">
          <img src={logo} className="w-14 h-14 rounded-xl" alt="MCV" />
          <div>
            <p className="text-red-400 uppercase font-bold tracking-wider text-xs">Super Hero</p>
            <h1 className="font-bold text-xl sm:text-2xl">{premium ? "Your membership" : "Upgrade your vault"}</h1>
          </div>
        </header>
        {!premium && (
          <p className="text-sm text-slate-200">
            Track unlimited cards, scan your collection and create personal PC Binders. Same benefits with either
            billing option.
          </p>
        )}
        {children}
      </div>
    </main>
  );
}
