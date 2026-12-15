// Who operates this site, for the public Privacy Policy and Terms pages.
// Phone carriers check these pages before they allow business texting, and
// the name must match the registered brand exactly. Set the three
// variables in the host's environment settings to change them.

export const LEGAL = {
  brand: process.env.LEGAL_BRAND_NAME?.trim() || "Grun Facility Services",
  email: process.env.LEGAL_CONTACT_EMAIL?.trim() || null,
  phone: process.env.LEGAL_CONTACT_PHONE?.trim() || null,
  updated: "December 15, 2026",
};
