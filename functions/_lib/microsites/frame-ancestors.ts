/** Both production hostnames serve the same trusted TG website/admin. */
export function micrositeFrameAncestors(siteOrigin: string) {
  return siteOrigin === 'https://trantergrey.com' || siteOrigin === 'https://www.trantergrey.com'
    ? 'https://trantergrey.com https://www.trantergrey.com'
    : siteOrigin;
}
