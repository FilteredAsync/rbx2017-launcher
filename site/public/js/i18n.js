// The language of the page. T('English text') gives it in the player's
// language, T('Add {0} to friends', name) fills in the gaps. The English text
// is the key: a text without a translation stays English.
//
// The same file is Launcher/renderer/i18n.js. The words are in lang/<code>.js,
// each a call of Lang.words({ 'English text': 'translation' }).
(function () {
  'use strict';
  var KEY = 'rbx2017.language';
  var words = {};
  var said = []; // the server's texts with gaps: [how to know one, its key]

  function T(text) {
    var out = Object.prototype.hasOwnProperty.call(words, text) ? words[text] : text;
    if (arguments.length === 1) return out;
    var values = arguments;
    return out.replace(/\{(\d)\}/g, function (gap, n) {
      var value = values[Number(n) + 1];
      return value === undefined ? gap : String(value);
    });
  }

  // What the server says, already put together: "You can block up to 50 players."
  T.server = function (text) {
    if (typeof text !== 'string' || code === 'en') return text;
    if (Object.prototype.hasOwnProperty.call(words, text)) return words[text];
    // What stands in a gap can be words of the server's own; names have no spaces.
    function put(i, found) {
      return T.apply(null, [said[i][1]].concat(found.slice(1).map(function (part) { return / /.test(part) ? T.server(part) : part; })));
    }
    var wide = null;
    for (var i = 0; i < said.length; i++) {
      var found = said[i][0].exec(text);
      if (!found) continue;
      if (!found.slice(1).some(function (part) { return /\. [A-Z]/.test(part); })) return put(i, found);
      wide = wide || [i, found]; // a gap that swallowed whole sentences: only if nothing else fits
    }
    // Several sentences: one after the other.
    var parts = text.split(/\. (?=[A-Z])/);
    var one = parts.map(function (part, at) { return at < parts.length - 1 ? part + '.' : part; });
    if (one.length > 1 && T.server(one[0]) !== one[0]) return one.map(T.server).join(' ');
    return wide ? put(wide[0], wide[1]) : one.length > 1 ? one.map(T.server).join(' ') : text;
  };

  // "3 days": n for the right form, shown for how it is written. The words have
  // it under '{0} days', as one text or as a list by the language's own rules
  // (one, many or, in Russian and Polish, one, few, many).
  T.count = function (n, shown, one, many) {
    var forms = words['{0} ' + many];
    if (!forms) return shown + ' ' + (n === 1 ? one : many);
    if (Array.isArray(forms)) {
      var kind = 'other';
      try { kind = new Intl.PluralRules(LANGUAGES[code][1]).select(n); } catch (error) { kind = n === 1 ? 'one' : 'other'; }
      forms = forms[kind === 'one' ? 0 : kind === 'few' ? 1 : forms.length - 1];
    }
    return forms.replace('{0}', shown);
  };

  // code: [its name in itself, the locale for dates and numbers]
  var LANGUAGES = {
    en: ['English', 'en-US'], es: ['Español', 'es'], 'pt-br': ['Português (Brasil)', 'pt-BR'], fr: ['Français', 'fr'], de: ['Deutsch', 'de'],
    pl: ['Polski', 'pl'], ru: ['Русский', 'ru'], tr: ['Türkçe', 'tr'], id: ['Bahasa Indonesia', 'id'],
  };

  // A language from this browser's or (in the launcher) this PC's own list -> code,
  // English when we have none of them.
  function own() {
    var pc = window.launcher && window.launcher.languages;
    var wanted = pc && pc.length ? pc : navigator.languages || [navigator.language || 'en'];
    for (var i = 0; i < wanted.length; i++) {
      var tag = String(wanted[i]).toLowerCase();
      if (LANGUAGES[tag]) return tag;
      if (tag.slice(0, 2) === 'pt') return 'pt-br';
      if (LANGUAGES[tag.slice(0, 2)]) return tag.slice(0, 2);
    }
    return 'en';
  }

  var chosen = '';
  try { chosen = localStorage.getItem(KEY) || ''; } catch (error) { /* no storage */ }
  var code = LANGUAGES[chosen] ? chosen : own();

  // What a page brings along in its HTML: visit(text, set) for each text, hint
  // and label. A sentence with links or code in it is one text, tags and all.
  var INLINE = { A: 1, B: 1, I: 1, STRONG: 1, EM: 1, CODE: 1, KBD: 1, BR: 1 };
  function each(root, visit) {
    (function walk(at) {
      if (/^(?:SCRIPT|STYLE|SVG|TEMPLATE|PRE|CODE)$/i.test(at.nodeName) || at.hasAttribute('translate')) return;
      var parts = Array.prototype.slice.call(at.childNodes);
      var texts = parts.some(function (part) { return part.nodeType === 3 && /[^\s]/.test(part.nodeValue); });
      if (texts && at.children.length && parts.every(function (part) { return part.nodeType !== 1 || (INLINE[part.nodeName] && !part.id && !part.children.length); })) {
        visit(at.innerHTML.replace(/\s+/g, ' ').trim(), function (text) { at.innerHTML = text; });
        return;
      }
      parts.forEach(function (part) {
        if (part.nodeType === 1) walk(part);
        else if (part.nodeType === 3 && /[^\s]/.test(part.nodeValue)) {
          visit(part.nodeValue.replace(/\s+/g, ' ').trim(), function (text) { part.nodeValue = /^\s*/.exec(part.nodeValue)[0] + text + /\s*$/.exec(part.nodeValue)[0]; });
        }
      });
    })(root);
    ['placeholder', 'aria-label', 'title', 'alt'].forEach(function (name) {
      root.querySelectorAll('[' + name + ']').forEach(function (at) {
        if (at.getAttribute(name)) visit(at.getAttribute(name), function (text) { at.setAttribute(name, text); });
      });
    });
  }
  function page(root) {
    if (code === 'en') return;
    each(root, function (text, set) { var said = T(text); if (said !== text) set(said); });
    document.title = title(document.title);
  }
  // A sentence with links, prices or bold names in it: {0}, {1} become the nodes.
  function fill(text) {
    var nodes = Array.prototype.slice.call(arguments, 1);
    var box = document.createDocumentFragment();
    text.split(/(\{\d\})/).forEach(function (part) {
      var gap = /^\{(\d)\}$/.exec(part);
      var node = gap ? nodes[Number(gap[1])] : part;
      if (node) box.appendChild(typeof node === 'object' ? node : document.createTextNode(node));
    });
    return box;
  }
  // "Games - Radon": each part by itself.
  function title(text) { return text.split(' - ').map(function (part) { return T(part); }).join(' - '); }

  window.T = T;
  window.Lang = {
    KEY: KEY, LANGUAGES: LANGUAGES, chosen: chosen, code: code, locale: LANGUAGES[code][1], page: page, each: each, fill: fill, title: title,
    // fromServer: these are what the server says (T.server).
    words: function (more, fromServer) {
      for (var text in more) {
        words[text] = more[text];
        if (fromServer && text.indexOf('{0}') !== -1) said.push([new RegExp('^' + text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.*?)') + '$'), text]);
      }
      if (fromServer) said.sort(function (a, b) { return b[1].length - a[1].length; }); // the most exact one first
    },
  };
  document.documentElement.lang = LANGUAGES[code][1];
  // Its words, before any other script runs.
  var me = document.currentScript;
  if (code !== 'en' && me) document.write('<script src="' + me.src.replace(/i18n\.js.*$/, '') + 'lang/' + code + '.js?v=' + (me.dataset.lang || '0') + '"><\/script>');
})();
