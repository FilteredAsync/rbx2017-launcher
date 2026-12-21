'use strict';

// The launcher's look (Settings > Theme). Loaded in <head>, so the saved theme
// is on <html> before anything draws:
//   data-theme   always "web2017", the one built-in look (theme-web.css)
//   data-family  always "web" (theme-web.css scopes its rules by it)
//   data-nav     "side": the tabs are a column on the left
// A theme pack (imported, or made in Settings > Theme) runs on top of it: its
// colors go on <html> as custom properties and its CSS in an adopted sheet.
// The active pack is cached in localStorage so it, too, is there before paint.
(function () {
  const BUILTIN = [
    { id: 'web2017', name: '2017', year: 2017, nav: 'side' },
  ];
  const DEFAULT = 'web2017';
  // Looks older launchers had (1.20 to 1.25): a saved one, or a pack built on
  // one, gets 2017 now. The Xbox looks ("xbox", "xbox2016") are not here:
  // packs built on them aren't used.
  const RETIRED = ['site', 'web2014', 'web2015', 'web2016', 'web2017-dark', 'web2018', 'web2018-dark',
    'web2019', 'web2019-dark', 'studio-light', 'studio-dark', 'bc', 'midnight', 'light', 'contrast'];
  const CUSTOM = 'custom:';

  function read(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }

  function find(id) {
    if (RETIRED.includes(id)) id = DEFAULT;
    return BUILTIN.find((theme) => theme.id === id) || null;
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
    const theme = find(pack ? pack.base : choice) || find(DEFAULT);
    clearCustom(root);
    root.dataset.theme = theme.id;
    root.dataset.family = 'web';
    root.dataset.nav = theme.nav;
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

  window.LauncherThemes = { BUILTIN, DEFAULT, CUSTOM, find, apply, saved };
  apply(saved());
}());
