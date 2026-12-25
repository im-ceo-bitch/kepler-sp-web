// A single set of line icons, all decorative. Their controls provide names.
const paths = {
  add: 'M5 12h14M12 5v14',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H9q-2 0-2-2v-9q0-2 2-2ZM3 15V5q0-2 2-2h10',
  refresh: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
  close: 'm6 6 12 12M18 6 6 18',
  offline: 'M3 8a14 14 0 0 1 18 0M6 12a9 9 0 0 1 12 0M10 16a3 3 0 0 1 4 0M12 20h.01M3 3l18 18',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  open: 'M5 19 19 5M6 5h13v13',
  back: 'M20 12H4m6-6-6 6 6 6',
  down: 'm6 9 6 6 6-6',
  prev: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  moon: 'M20 14A9 9 0 0 1 10 4a8.5 8.5 0 1 0 10 10Z',
  system: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M12 2v20M15 6v12M18 9v6',
  home: 'M3 10 12 3l9 7v9a2 2 0 0 1-2 2h-5v-7h-4v7H5a2 2 0 0 1-2-2Z',
  spaces: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  cards: 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM6 10h4m-4 4h7m4-4h1v4h-1Z',
  business: 'M3 21V4a1 1 0 0 1 1-1h10v18m0-12h6v12M2 21h20M7 8h3m-3 4h3m-3 4h3',
  settings: 'M4 7h4m4 0h8M4 17h9m4 0h3M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  edit: 'm4 15 12-12q1-1 2 0l3 3q1 1 0 2L9 20l-6 1Zm10-10 5 5',
  check: 'm4 12 5 5L20 6',
  signature: 'M5 20h14M5 15l4-9 3 9 3-5 4 5',
  nfc: 'M5 10q1.5 2 0 4M9 7.5q3 4.5 0 9M13 5q5 7 0 14M17 2q7 10 0 20'
};
export const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
