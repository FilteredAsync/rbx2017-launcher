'use strict';

// The page's icons: 20 x 20, drawn with one 1.5 px line in the text's color.
//   icon('search') -> <svg class="icon">, or data-icon="search" in index.html

const ICONS = {
  home: 'M3.5 9 10 3.5 16.5 9M5 8v8.5h3.5V12h3v4.5H15V8',
  inbox: 'M3 11.5 5 4.5h10l2 7v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4ZM3 11.5h4l1 2h4l1-2h4',
  people: 'M10 6.75a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0ZM2 16.25c.4-3 2.4-4.5 5.25-4.5s4.85 1.5 5.25 4.5M12 4.2a2.75 2.75 0 0 1 0 5.1M14 12.2c2.2.4 3.6 1.8 4 4.05',
  chart: 'M3.5 16.5h13M5.5 13.5v-3M9 13.5v-8M12.5 13.5V8M16 13.5V4',
  server: 'M4 3.5h12a1 1 0 0 1 1 1v3.75a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1ZM4 10.75h12a1 1 0 0 1 1 1v3.75a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3.75a1 1 0 0 1 1-1ZM6 6.4h.01M6 13.6h.01',
  play: 'M7 4.5v11l8.5-5.5L7 4.5Z',
  pause: 'M7 4.5v11M13 4.5v11',
  sound: 'M4 8v4h2.5L10 15.5v-11L6.5 8H4ZM12.8 7.4a3.7 3.7 0 0 1 0 5.2M15 5.2a6.8 6.8 0 0 1 0 9.6',
  box: 'M10 3 3.5 6.5v7L10 17l6.5-3.5v-7L10 3ZM3.5 6.5 10 10l6.5-3.5M10 10v7',
  filter: 'M3.5 6h13M6 10h8M8.5 14h3',
  tiles: 'M4 4h4.5v4.5H4V4ZM11.5 4H16v4.5h-4.5V4ZM4 11.5h4.5V16H4v-4.5ZM11.5 11.5H16V16h-4.5v-4.5Z',
  rows: 'M4 5.5h.01M7.5 5.5H16.5M4 10h.01M7.5 10H16.5M4 14.5h.01M7.5 14.5H16.5',
  keys: 'M3.5 5.5h13a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM5.5 8.5h.01M8.5 8.5h.01M11.5 8.5h.01M14.5 8.5h.01M7 11.5h6',
  search: 'M14 8.75a5.25 5.25 0 1 1-10.5 0 5.25 5.25 0 0 1 10.5 0ZM12.6 12.6l4.4 4.4',
  sun: 'M13.25 10a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 0 1 6.5 0ZM10 2.5v1.75M10 15.75v1.75M2.5 10h1.75M15.75 10h1.75M4.7 4.7l1.25 1.25M14.05 14.05l1.25 1.25M4.7 15.3l1.25-1.25M14.05 5.95l1.25-1.25',
  moon: 'M16.5 11.7A6.9 6.9 0 0 1 8.3 3.5a6.9 6.9 0 1 0 8.2 8.2Z',
  screen: 'M4 3.5h12A1.5 1.5 0 0 1 17.5 5v7a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V5A1.5 1.5 0 0 1 4 3.5ZM10 13.5V17M7 17h6',
  user: 'M13.25 6.75a3.25 3.25 0 1 1-6.5 0 3.25 3.25 0 0 1 6.5 0ZM3.75 16.75c.6-3.1 3.1-4.75 6.25-4.75s5.65 1.65 6.25 4.75',
  close: 'M5 5l10 10M15 5 5 15',
  down: 'M5.5 8l4.5 4.5L14.5 8',
  right: 'M8 5.5l4.5 4.5L8 14.5',
  left: 'M12 5.5 7.5 10l4.5 4.5',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  check: 'M4 10.5l4 4 8-9',
  more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
  upload: 'M10 13V3.5M6.5 7 10 3.5 13.5 7M3.5 13v2.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13',
  restart: 'M16 10a6 6 0 1 1-1.75-4.25L16.5 8M16.5 4v4h-4',
  alert: 'M10 3.25 2.5 16.5h15L10 3.25ZM10 8.25v4M10 14.4h.01',
  copy: 'M8.5 7H15a1.5 1.5 0 0 1 1.5 1.5V15a1.5 1.5 0 0 1-1.5 1.5H8.5A1.5 1.5 0 0 1 7 15V8.5A1.5 1.5 0 0 1 8.5 7ZM13 7V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v6.5A1.5 1.5 0 0 0 5 13h2',
  external: 'M8 4.5H5A1.5 1.5 0 0 0 3.5 6v9A1.5 1.5 0 0 0 5 16.5h9a1.5 1.5 0 0 0 1.5-1.5v-3M11.5 3.5h5v5M16.5 3.5 9 11',
  trash: 'M4 5.5h12M8 5.5v-2h4v2M5.5 5.5l.7 11h7.6l.7-11',
  edit: 'M12.5 4.5l3 3L7 16l-3.5.5L4 13l8.5-8.5Z',
  up: 'M10 15.5v-11M5.5 9 10 4.5 14.5 9',
  fall: 'M10 4.5v11M5.5 11l4.5 4.5 4.5-4.5',
  game: 'M6.5 4.25v11.5L15.5 10 6.5 4.25Z',
  page: 'M5 2.75h6.5l3.5 3.5v11H5v-14.5ZM11.5 2.75v3.5H15',
  table: 'M4 4h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM3 8h14M3 12h14M8 8v8',
  lock: 'M5.5 9h9a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM7 9V6.5a3 3 0 0 1 6 0V9',
  image: 'M4 4h12a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM3.5 14l4-4 3 3 2.5-2.5 3.5 3.5M12.5 7.5h.01',
};

function icon(name, className) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 20 20');
  node.setAttribute('class', `icon${name === 'more' ? ' dots' : ''}${className ? ` ${className}` : ''}`);
  node.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', ICONS[name] || '');
  node.append(line);
  return node;
}

document.addEventListener('DOMContentLoaded', () => {
  for (const place of document.querySelectorAll('[data-icon]')) place.prepend(icon(place.dataset.icon));
});
