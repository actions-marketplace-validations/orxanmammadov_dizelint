const paths = {
  lock:'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14 M12 17h.01',
  down:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  csv:'M5 3h10l4 4v14H5z M14 3v6h5 M9 13h6M9 17h5',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  up:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
  edit:'M14 5l5 5M4 20l5-1L21 7l-4-4L5 15z',
  github:'M6 3v12 M18 9a9 9 0 0 1-9 9 M21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M9 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  braces:'M9 3c-6 0 0 9-6 9 6 0 0 9 6 9M15 3c6 0 0 9 6 9-6 0 0 9-6 9',
  ok:'M4 12l5 5L20 6', next:'m9 6 6 6-6 6', prev:'m15 6-6 6 6 6',
  close:'M6 6l12 12M6 18 18 6',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  undo:'M4 5v6h6 M4 11a8.5 8.5 0 1 1 2 8',
  folder:'M3 6h6l2 3h10v10H3z',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2c-6 5-6 15 0 20 6-5 6-15 0-20',
  missing:'M4 4h16v16H4z M8 12h8 M12 8v8',
  blank:'M3 5h18v14H3z M8 15h8', extra:'M4 4h16v16H4z M8 12h8',
  type:'m9 6-6 6 6 6m6-12 6 6-6 6', icu:'M12 3 2 21h20ZM12 10v4M12 17h.01',
  tag:'m8 6-6 6 6 6M16 6l6 6-6 6M14 4l-4 16', plural:'M4 4h11v11H4z M9 19h11V8',
  untranslated:'M8 8h12v12H8z M4 16V4h12', duplicate:'M4 5h16v5H4z M4 14h16v5H4z',
  bolt:'M13 2 4 14h7l-1 8 10-13h-8Z', trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15 M10 10v7m4-7v7'
};
export function icon(key, size = 17) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" width="' + size + '" height="' + size +
    '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    paths[key] + '"/></svg>';
}
