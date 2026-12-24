// These specific America/Chicago midnights all fall in CST.
export const giftStart = Date.parse("2026-12-24T00:00:00-06:00");
export const giftEnd = Date.parse("2026-12-26T00:00:00-06:00");
export const voteEnd = Date.parse("2027-01-08T00:00:00-06:00");
export const inChristmas = (now = Date.now()) =>
  now >= giftStart && now < giftEnd;
export const holidayName = "Hero of the Holidays";
export const priorities = [
  ["Trade Block", "Find other collectors to trade with."],
  ["Improved Scan to Add", "Identify cards faster and more accurately."],
  ["Universal Search", "Find cards and sets from anywhere in MCV."],
  ["Collector Community", "Share posts, discuss cards and meet collectors."],
  [
    "Personalized Vault Reports",
    "Get updates about your collection and progress.",
  ],
  [
    "Improved Pricing and Sold-Price Insights",
    "Compare recent sales and get better card valuations.",
  ],
  ["Monthly Vault Drops", "Explore collector rewards and giveaways."],
  [
    "Improved Collection Organization and Customization",
    "Arrange and display your cards your way.",
  ],
  ["Other", "Tell us what we missed below."],
] as const;
