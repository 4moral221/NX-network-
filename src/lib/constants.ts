export const PORTAL_URLS = {
  landing: '/',
  pwa: '/app',
  admin: '/admin',
  hub: '/hub',
  partners: '/partners',
  fmcgs: '/fmcgs',
  sim: '/sim',
};

// Fallback relative paths for single-deployment or Vercel routing
export const getPortalLink = (key: keyof typeof PORTAL_URLS): string => {
  return PORTAL_URLS[key] || '/';
};
