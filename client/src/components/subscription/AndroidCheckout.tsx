import { useEffect, useRef, useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { useAuth } from "@/contexts/AuthContext";
import { useAppStore } from "@/lib/store";
import { stripeCheckoutUrl } from "@/lib/stripeCheckoutUrl";

// /subscribe is the same native modal. Only navigate off-origin, to the
// authenticated account's hosted checkout. Capacitor opens it in the browser.
export function AndroidCheckout({ onStart }: { onStart: () => void }) {
  const { refreshUser } = useAuth();
  const account = useAppStore((s) => s.currentUser?.id);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"checkout" | "access" | null>(null);
  const [url, setUrl] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );

  async function run(checkOnly: boolean) {
    if (pending.current || !account) return;
    const controller = new AbortController();
    pending.current = controller;
    const current = () =>
      !controller.signal.aborted &&
      useAppStore.getState().currentUser?.id === account;
    const timeout = setTimeout(() => controller.abort(), 30000);
    setBusy(checkOnly ? "access" : "checkout");
    setNotice("");
    try {
      if (checkOnly) {
        const active = await refreshUser();
        if (current() && !active)
          setNotice(
            "Activation isn’t confirmed yet. If you paid, don’t pay again. Contact support with your MCV username.",
          );
        return;
      }
      onStart();
      const response = await apiRequest(
        "POST",
        "/api/create-checkout-session",
        { interval: "monthly" },
        controller.signal,
      );
      const checkout = stripeCheckoutUrl((await response.json()).url);
      if (!current()) return;
      setUrl(checkout);
      window.location.assign(checkout);
    } catch (error) {
      if (
        current() &&
        error instanceof Error &&
        error.message.startsWith("409:")
      ) {
        // The server may have linked an existing subscription instead of charging.
        if (await refreshUser()) return;
        if (current())
          setNotice(
            error.message.slice(4).trim() + " If you paid, don’t pay again.",
          );
      } else if (current()) {
        setNotice(
          "Couldn’t open checkout. Open app.marvelcardvault.com/subscribe in Chrome and sign in to the same account. If you paid, check access instead.",
        );
      }
    } finally {
      clearTimeout(timeout);
      if (controller.signal.aborted)
        setNotice("Checkout timed out. Check access before trying again.");
      pending.current = null;
      setBusy(null);
    }
  }
  return (
    <div className="space-y-3 text-center text-sm text-white">
      {url ? (
        <>
          <p role="status">
            Finish checkout in your browser, then return here to check access.
            If you paid, don’t pay again.
          </p>
          <a href={url} className="block underline py-2">
            Reopen the same Stripe checkout
          </a>
        </>
      ) : (
        <>
          <button
            type="button"
            className="w-full bg-red-600 hover:bg-red-700 text-white rounded-xl py-3 font-bold disabled:opacity-60"
            disabled={!!busy || !account}
            onClick={() => run(false)}
          >
            {busy === "checkout"
              ? "Opening checkout…"
              : "Continue to Stripe · $5/month"}
          </button>
          <p className="text-xs text-gray-300">
            Monthly subscription. Enter a promo code at checkout.
          </p>
        </>
      )}
      {notice && (
        <p role="alert" className="text-amber-200 break-words">
          {notice}
        </p>
      )}
      <button
        type="button"
        className="underline py-2"
        disabled={!!busy || !account}
        onClick={() => run(true)}
      >
        {busy === "access" ? "Checking…" : "Already paid? Check access"}
      </button>
    </div>
  );
}
