const LOGO_BASE = "https://image.tmdb.org/t/p/w185";

export const OTT_PLATFORMS = [
  {
    id: 8,
    name: "Netflix",
    logo: `${LOGO_BASE}/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg`,
    watchRegion: "IN",
  },
  {
    id: 119,
    name: "Prime Video",
    logo: `${LOGO_BASE}/qR6FKvnPBx2O37FDg8PNM7efwF3.jpg`,
    watchRegion: "IN",
  },
  {
    id: 337,
    name: "Disney+",
    logo: `${LOGO_BASE}/97yvRBw1GzX7fXprcF80er19ot.jpg`,
    watchRegion: "IN",
  },
  {
    id: 350,
    name: "Apple TV+",
    logo: `${LOGO_BASE}/SPnB1qiCkYfirS2it3hZORwGVn.jpg`,
    watchRegion: "IN",
  },
  {
    id: 15,
    name: "Hulu",
    logo: `${LOGO_BASE}/bxBlRPEPpMVDc4jMhSrTf2339DW.jpg`,
    watchRegion: "US",
  },
  {
    id: 1899,
    name: "HBO Max",
    logo: `${LOGO_BASE}/jbe4gVSfRlbPTdESXhEKpornsfu.jpg`,
    watchRegion: "US",
  },
  {
    id: 531,
    name: "Paramount+",
    logo: `${LOGO_BASE}/fts6X10Jn4QT0X6ac3udKEn2tJA.jpg`,
    watchRegion: "US",
    providerIds: [2303, 2616],
  },
  {
    id: 99,
    name: "Shudder",
    logo: `${LOGO_BASE}/vEtdiYRPRbDCp1Tcn3BEPF1Ni76.jpg`,
    watchRegion: "US",
  },
];

/* ---------- Provider filters ---------- */

export function getProviderFilters(provider) {
  const platform = OTT_PLATFORMS.find(
    (p) => String(p.id) === String(provider)
  );

  return {
    watch_region: platform?.watchRegion || "IN",

    with_watch_providers: platform?.providerIds?.length
      ? platform.providerIds.join("|")
      : String(provider),
  };
}