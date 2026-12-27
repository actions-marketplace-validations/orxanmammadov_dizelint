const paths = {
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  edit: 'M14 5l5 5M4 20l5-1L21 7l-4-4L5 15z',
  next: 'm9 6 6 6-6 6',
  prev: 'm15 6-6 6 6 6',
  close: 'M6 6l12 12M6 18 18 6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6'
};
export function icon(key, size = 17) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" width="' + size + '" height="' + size +
    '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    paths[key] + '"/></svg>';
}
