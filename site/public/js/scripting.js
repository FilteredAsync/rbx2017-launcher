// The search box and the copy buttons of develop/scripting.html. The page
// itself comes from tools/build-scripting-page.js.
(function () {
  'use strict';
  var box = document.getElementById('sc-search');
  var hits = document.getElementById('sc-hits');
  var index = document.getElementById('sc-index');
  var main = document.getElementById('sc-main');
  if (!box || !main) return;

  // What can be found: { name, id, of, text }. The name counts more than the text.
  var things = [];
  main.querySelectorAll('.sc-item').forEach(function (item) {
    var name = item.querySelector('h3').firstChild.nodeValue.trim();
    things.push({ name: name, id: item.id, of: '', text: (item.querySelector('p') || item).textContent });
    item.querySelectorAll('tr[id]').forEach(function (row) {
      var last = row.id.split('.').pop();
      things.push({ name: last === 'list' ? name : last, id: row.id, of: name, text: row.textContent });
    });
  });
  things.forEach(function (thing) { thing.low = thing.name.toLowerCase(); thing.text = thing.text.toLowerCase(); });

  function find(text) {
    var words = text.toLowerCase().split(/[\s.:()]+/).filter(Boolean);
    if (words.length === 0) return [];
    var found = [];
    things.forEach(function (thing, i) {
      var points = 0;
      var of = thing.of.toLowerCase();
      for (var k = 0; k < words.length; k++) {
        var word = words[k];
        var at = thing.low.indexOf(word);
        if (thing.low === word) points += 100;
        else if (at === 0) points += 50;
        else if (at > 0) points += 25;
        else if (of.indexOf(word) >= 0) points += 10;
        else if (thing.text.indexOf(word) >= 0) points += 5;
        else return;
      }
      found.push({ thing: thing, points: points + (thing.of ? 0 : 3), i: i });
    });
    found.sort(function (a, b) { return b.points - a.points || a.i - b.i; });
    return found.slice(0, 40).map(function (one) { return one.thing; });
  }

  function show() {
    var text = box.value.trim();
    index.hidden = text !== '';
    hits.hidden = text === '';
    hits.textContent = '';
    if (text === '') return;
    var found = find(text);
    found.forEach(function (thing) {
      var row = document.createElement('li');
      var link = document.createElement('a');
      link.href = '#' + thing.id;
      link.textContent = thing.name;
      if (thing.of && thing.of !== thing.name) {
        var of = document.createElement('small');
        of.textContent = thing.of;
        link.appendChild(of);
      }
      row.appendChild(link);
      hits.appendChild(row);
    });
    if (found.length === 0) {
      var none = document.createElement('li');
      none.textContent = T('Nothing found.');
      hits.appendChild(none);
    }
  }

  box.placeholder = T('Search');
  box.setAttribute('aria-label', T('Search'));
  box.hidden = false;
  box.addEventListener('input', show);
  box.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') { box.value = ''; show(); }
    var first = hits.querySelector('a');
    if (event.key === 'Enter' && first) { event.preventDefault(); location.hash = first.getAttribute('href'); }
  });
  // /develop/scripting?q=raycast
  box.value = (new URLSearchParams(location.search).get('q') || '').slice(0, 60);
  show();

  main.querySelectorAll('.sc-example').forEach(function (example) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'sc-copy';
    button.textContent = T('Copy');
    button.addEventListener('click', function () {
      navigator.clipboard.writeText(example.querySelector('code').textContent + '\n').then(function () {
        button.textContent = T('Copied');
        setTimeout(function () { button.textContent = T('Copy'); }, 1500);
      }, function () { /* the browser said no */ });
    });
    example.querySelector('h4').appendChild(button);
  });
})();
