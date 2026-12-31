export function stripeCheckoutUrl(value: unknown): string {
  if (typeof value === "string") {
    const url = new URL(value);
    if (
      url.origin === "https://checkout.stripe.com" &&
      !url.username &&
      !url.password &&
      url.pathname !== "/"
    )
      return url.href;
  }
  throw new Error("Stripe checkout is unavailable.");
}
