'use strict';

// The launcher's look (Settings > Theme). Loaded in <head>, so the saved theme
// is on <html> before anything draws:
//   data-theme   "web2017-dark" (Dark, the default) or "web2017" (Light),
//                the two built-in looks (theme-web.css)
//   data-family  always "web" (theme-web.css scopes its rules by it)
//   data-nav     "side": the pages are in a column on the left
//   data-dark    on dark looks
// A theme pack (imported, or made in Settings > Theme) runs on top of it: its
// colors go on <html> as custom properties and its CSS in an adopted sheet.
// The active pack is cached in localStorage so it, too, is there before paint.
(function () {
  const BUILTIN = [
    { id: 'web2017-dark', name: 'Dark', year: 2017, nav: 'side', dark: true },
    { id: 'web2017', name: 'Light', year: 2017, nav: 'side' },
  ];
  const DEFAULT = 'web2017-dark';
  // Looks older launchers had (1.17 to 1.25): a saved one, or a pack built on
  // one, gets Light or Dark now, whichever it was closer to. The Xbox looks
  // ("xbox", "xbox2016") are not here: packs built on them aren't used.
  const RETIRED = {
    site: 'web2017', web2014: 'web2017', web2015: 'web2017', web2016: 'web2017', web2018: 'web2017',
    web2019: 'web2017', 'studio-light': 'web2017', light: 'web2017',
    'web2018-dark': 'web2017-dark', 'web2019-dark': 'web2017-dark', 'studio-dark': 'web2017-dark',
    bc: 'web2017-dark', midnight: 'web2017-dark', contrast: 'web2017-dark',
  };
  const CUSTOM = 'custom:';

  function read(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }

  function find(id) {
    if (Object.prototype.hasOwnProperty.call(RETIRED, id)) id = RETIRED[id];
    return BUILTIN.find((theme) => theme.id === id) || null;
  }

  // The built-in look under a pack: its base, but a dark pack made from Light
  // (or the other way round) takes what it doesn't set from the look that is
  // as dark as it is.
  function under(pack) {
    return (typeof pack.dark === 'boolean' && BUILTIN.find((theme) => Boolean(theme.dark) === pack.dark)) || find(pack.base) || find(DEFAULT);
  }

  let customVars = [];
  function clearCustom(root) {
    for (const name of customVars) root.style.removeProperty(name);
    customVars = [];
    root.style.removeProperty('color-scheme');
    delete root.dataset.custom;
    try { document.adoptedStyleSheets = []; } catch (error) { /* older engine */ }
  }

  // id: a built-in id, or a pack: { id, base, dark, vars, css } (css with
  // its pictures already in place, from ThemePack.compile). A pack built on
  // an Xbox look isn't used: the default instead.
  function apply(choice) {
    const root = document.documentElement;
    let pack = choice && typeof choice === 'object' ? choice : null;
    if (pack && !find(pack.base)) pack = null;
    const theme = pack ? under(pack) : find(choice) || find(DEFAULT);
    clearCustom(root);
    root.dataset.theme = theme.id;
    root.dataset.family = 'web';
    root.dataset.nav = theme.nav;
    root.toggleAttribute('data-dark', pack && typeof pack.dark === 'boolean' ? pack.dark : Boolean(theme.dark));
    if (!pack) return theme;
    root.dataset.custom = pack.id;
    for (const name of Object.keys(pack.vars || {})) {
      root.style.setProperty(name, pack.vars[name]);
      customVars.push(name);
    }
    if (typeof pack.dark === 'boolean') root.style.setProperty('color-scheme', pack.dark ? 'dark' : 'light');
    if (pack.css) {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(pack.css);
        document.adoptedStyleSheets = [sheet];
      } catch (error) { /* a sheet this engine can't take: colors only */ }
    }
    return theme;
  }

  // The saved choice: a built-in id, or "custom:<id>" with the pack cached.
  function saved() {
    const value = read('theme');
    if (value && value.indexOf(CUSTOM) === 0) {
      try {
        const pack = JSON.parse(read('themePack') || 'null');
        if (pack && CUSTOM + pack.id === value && find(pack.base)) return pack;
      } catch (error) { /* a broken cache: the default */ }
      return DEFAULT;
    }
    const theme = find(value);
    return theme ? theme.id : DEFAULT;
  }

  window.LauncherThemes = { BUILTIN, DEFAULT, CUSTOM, find, under, apply, saved };
  apply(saved());
}());
