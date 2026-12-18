
export const CDP_LATENCY_PROFILES = [
  { name: 'baseline',  lagMs: 0,    description: 'No shaping' },
  { name: 'lag-100',   lagMs: 100,  description: 'Mild urban-3G latency' },
  { name: 'lag-500',   lagMs: 500,  description: '500 ms latency' },
  { name: 'lag-1000',  lagMs: 1000, description: '2G / congested cell' },
  { name: 'lag-3000',  lagMs: 3000, description: '3000 ms latency' },
  { name: 'lag-5000',  lagMs: 5000, description: '5000 ms latency' },
];

/** @type {WeakSignalProfile[]} */
export const CDP_BANDWIDTH_PROFILES = [
  {
    name: '3g',
    description: 'Urban 3G cell',
    lagMs: 100, downloadBps: 750 * 1024 / 8, uploadBps: 250 * 1024 / 8,
    connectionType: 'cellular3g',
    cdpUntested: true,
  },
  {
    name: '2g',
    description: 'Rural / fallback cell',
    lagMs: 500, downloadBps: 50 * 1024 / 8, uploadBps: 20 * 1024 / 8,
    connectionType: 'cellular2g',
    cdpUntested: true,
  },
  {
    name: 'bad-wifi',
    description: 'Coffee shop with too many users',
    lagMs: 200, downloadBps: 256 * 1024 / 8, uploadBps: 256 * 1024 / 8,
    connectionType: 'wifi',
    cdpUntested: true,
  },
];

/**
 * Look up a profile by name across both catalogs. Throws if not found.
 * @param {string} name
 * @returns {WeakSignalProfile}
 */
export function getProfile(name) {
  const all = [...CDP_LATENCY_PROFILES, ...CDP_BANDWIDTH_PROFILES];
  const p = all.find(x => x.name === name);
  if (!p) throw new Error(`Unknown weak-signal profile: ${name}. Known: ${all.map(x => x.name).join(', ')}`);
  return p;
}
