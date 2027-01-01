// Clothes on a figure before they are uploaded: the launcher's 3D avatar
// (js/avatar3d.js), which puts them on as the 2017 engine does. Its scripts
// are only fetched when a picture was chosen (Rbx.load3d).
// window.DevelopWorn, used by js/develop-creations.js.
(function () {
  'use strict';

  var R = window.Rbx;
  var el = R.el;
  var add = R.add;

  var GREY = { HeadColor: 208, TorsoColor: 208, LeftArmColor: 208, RightArmColor: 208, LeftLegColor: 208, RightLegColor: 208 };

  // kind: "shirt", "pants" or "tshirt" -> { node, show(picture), clear() }
  function create(kind) {
    var box = el('div', 'dv-worn hidden');
    var frame = el('div', 'dv-worn-frame');
    var types = el('div', 'button-group');
    var view = null;
    var type = 'R6';
    var picture = null;
    add(box, frame, types);
    ['R6', 'R15'].forEach(function (name) {
      types.appendChild(R.button(name, 'btn-secondary btn-xs', function () { type = name; paint(); }));
    });

    function paint() {
      types.childNodes.forEach(function (one) { one.setAttribute('aria-pressed', one.textContent === type ? 'true' : 'false'); });
      if (!view || !picture) return Promise.resolve();
      var pictures = {};
      pictures[kind] = picture;
      return view.show({ avatarType: type, bodyColors: GREY, assets: [], pictures: pictures });
    }

    // The picture alone, where 3D doesn't work.
    function flat() {
      var canvas = el('canvas', 'flat');
      canvas.width = picture.width;
      canvas.height = picture.height;
      canvas.getContext('2d').drawImage(picture, 0, 0);
      frame.textContent = '';
      frame.appendChild(canvas);
      types.classList.add('hidden');
    }

    function start() {
      var canvas = el('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', T('How it looks when worn'));
      canvas.title = T('Drag to turn');
      frame.textContent = '';
      frame.appendChild(canvas);
      view = window.Avatar3D.create(canvas);
      if (!view.works) { view = null; return false; }
      R.turnable(canvas, view);
      return true;
    }

    return {
      node: box,
      show: function (bitmap) {
        picture = bitmap;
        box.classList.remove('hidden');
        if (view) return paint();
        frame.appendChild(R.loadingState());
        return R.load3d().then(function () {
          if (!picture) return null;
          return start() ? paint() : flat();
        }).catch(function () { if (picture) flat(); });
      },
      clear: function () { picture = null; box.classList.add('hidden'); },
    };
  }

  window.DevelopWorn = { create: create };
})();
