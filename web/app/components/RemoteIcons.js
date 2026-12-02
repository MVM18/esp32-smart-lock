const paths = {
  garage: <path d="m3 10 9-6 9 6v10H3V10Zm4 10V11h10v9M7 14h10M7 17h10"/>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></>,
  light: <><path d="M9 18h6m-5 4h4m-5-7v-1a6 6 0 1 1 6 0v1"/><path d="M12 3V1m7 4 2-2m-16 2L3 3m18 7h2M1 10h2"/></>,
  alarm: <><path d="M5 16h14l-2-3V9a5 5 0 0 0-10 0v4l-2 3Zm5 4h4M3 5a8 8 0 0 0-2 5m20-5a8 8 0 0 1 2 5"/></>,
  sensor: <><circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4m8.4-8.4a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></>,
  up: <path d="m6 15 6-6 6 6"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  activity: <path d="M2 12h5l3-8 4 16 3-8h5"/>,
  refresh: <path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/>,
  logout: <path d="M11 4H5v16h6m-1-8h11m-4-4 4 4-4 4"/>,
  x: <path d="m6 6 12 12M18 6 6 18"/>,
};

export function Icon({ name, size = 24 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
