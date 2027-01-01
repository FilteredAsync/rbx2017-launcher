'use strict';

// What the objects in a script's code are, as far as the code and the game's
// own objects tell: for classOf and valueOf in the host's converter rules
// (lib/converterrules.js).
//
//   const types = new ScriptTypes(code, node, root, api)
//   types.tokens                       of lib/luaulower.js
//   types.before(i)                    the object whose code ends before token i:
//                                      { from (its first token), type }
//   types.range(a, b)                  the type of the expression in tokens [a, b)
//   type: { cls, node } or null (not known). cls may be a base class (BaseScript:
//   a Script or a LocalScript); node is the object in the file, when it is one.
//
// node, root: { cls, name, up, kids } of the file's tree; root is the game.
//
// It follows script.Parent.Door, game:GetService(...), WaitForChild and the
// like, Instance.new, locals with what they are set to, loops over
// GetChildren(), players and characters from events, and what an
// "if x:IsA(...)" says about x inside it. Anything else is not known, which
// is an answer too: a rule leaves that place alone.

const luaulower = require('./luaulower');

const { tokenize, matchForward, matchBackward, inExpression, Expressions } = luaulower;
const isSym = (t, v) => Boolean(t) && t.type === 'symbol' && t.value === v;
const isKw = (t, v) => Boolean(t) && t.type === 'keyword' && t.value === v;
const isName = (t, v) => Boolean(t) && t.type === 'name' && (v === undefined || t.value === v);

// Properties that hold an object (the API list only says "Object").
const OBJECTS = {
  CurrentCamera: 'Camera', LocalPlayer: 'Player', PrimaryPart: 'BasePart', SeatPart: 'BasePart', Occupant: 'Humanoid', Terrain: 'Terrain',
  Part0: 'BasePart', Part1: 'BasePart', RootPart: 'BasePart',
};
// What is in a character, and where a player's own copies come from.
const LIMBS = ['Head', 'HumanoidRootPart', 'Torso', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg', 'UpperTorso', 'LowerTorso'];
const CHARACTER = new Map([['Humanoid', 'Humanoid'], ['Animate', 'LocalScript'], ['Health', 'Script'], ...LIMBS.map((name) => [name, 'Part'])]);
const OWN_COPIES = { PlayerGui: 'StarterGui', Backpack: 'StarterPack', StarterGear: 'StarterPack', PlayerScripts: 'StarterPlayerScripts' };
// The first value an event gives.
const EVENTS = {
  PlayerAdded: 'Player', PlayerRemoving: 'Player', OnServerEvent: 'Player', MouseClick: 'Player', RightMouseClick: 'Player',
  CharacterAdded: 'character', CharacterRemoving: 'character', Touched: 'BasePart', TouchEnded: 'BasePart',
};
const MAX_DEPTH = 24;

const known = (cls, node = null) => ({ cls, node });
const character = () => ({ cls: 'Model', node: null, character: true });

class ScriptTypes {
  constructor(code, node, root, api) {
    Object.assign(this, { code, node, root, api });
    this.tokens = tokenize(code);
    this.parser = new Expressions(this.tokens);
    this.blocks = [{ up: null, from: 0, to: this.tokens.length, names: new Map() }];
    this.blockAt = new Int32Array(this.tokens.length);
    this.globals = new Map(); // name -> [type makers]
    this.handlers = new Map(); // function name -> the event it is connected to
    this.guards = []; // { key, type, from, to }
    try { this.scan(); } catch (error) { if (!(error instanceof TypeError || error instanceof RangeError)) throw error; }
  }

  text(a, b) { const out = []; for (let i = a; i < b; i++) out.push(this.code.slice(this.tokens[i].start, this.tokens[i].end)); return out.join(' '); }
  literal(i) { // a string token's text
    const t = this.tokens[i];
    if (!t || t.type !== 'string') return null;
    const raw = this.code.slice(t.start, t.end);
    return t.long ? raw.replace(/^\[=*\[\n?|\]=*\]$/g, '') : raw.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  }
  end(i) { // after the expression that starts at i, or -1
    try { return this.parser.expression(i); } catch (error) { return -1; }
  }

  // --- classes ---

  // One type for what may be either: their nearest common class.
  common(types) {
    if (!types.length || types.some((type) => !type || type.list)) return null;
    let [out] = types;
    for (const type of types.slice(1)) {
      if (out === type || (out.node && out.node === type.node)) continue;
      let { cls } = out;
      while (cls && !(type.cls === cls || this.api && this.api.isA(type.cls, cls))) cls = this.api ? this.api.parentOf(cls) : null;
      if (!cls || cls === 'Instance') return null;
      out = { cls, node: null, character: Boolean(out.character && type.character) };
    }
    return out;
  }
  of(node) {
    if (!node) return null;
    if (node.cls === 'StarterCharacterScripts') return Object.assign(character(), { from: node });
    return known(node.cls, node);
  }
  child(type, name) {
    if (!type) return null;
    const node = type.node || type.from;
    if (node) {
      if (!node.byName) { node.byName = new Map(); for (const kid of node.kids) if (!node.byName.has(kid.name)) node.byName.set(kid.name, kid); }
      const kid = node.byName.get(name);
      if (kid) return this.of(kid);
    }
    return type.character && CHARACTER.has(name) ? known(CHARACTER.get(name)) : null;
  }
  service(name) {
    const node = this.root.kids.find((kid) => kid.cls === name);
    return node ? this.of(node) : this.api && this.api.hasClass(name) ? known(name) : null;
  }
  // type.Name
  member(type, name) {
    if (!type || type.list) return null;
    if (name === 'Parent' || name === 'parent') {
      const node = type.node && type.node.up;
      if (!node) return null;
      // A script kept inside another one is a copy to hand out: where it ends up is not known.
      if (type.node === this.node && type.node.cls !== 'ModuleScript' && /Script$/.test(node.cls)) return null;
      if (node.cls === 'StarterPlayerScripts') return known('PlayerScripts', node);
      return this.of(node);
    }
    if (type.cls === 'DataModel') {
      const service = this.service(name === 'workspace' ? 'Workspace' : name);
      if (service) return service;
    }
    if (type.cls === 'Player') {
      if (name === 'Character') return character();
      if (OWN_COPIES[name]) { const node = this.find(this.root, (kid) => kid.cls === OWN_COPIES[name]); return { cls: name === 'StarterGear' ? 'StarterGear' : name, node: null, from: node || undefined }; }
    }
    if (EVENTS[name]) return { cls: 'RBXScriptSignal', node: null, event: name };
    const member = this.api ? this.api.member(type.cls, name) : null;
    if (member) return member.kind === 'Property' && OBJECTS[name] ? known(OBJECTS[name]) : null;
    return this.child(type, name);
  }
  find(node, test) {
    for (const kid of node.kids) { if (test(kid)) return kid; const below = this.find(kid, test); if (below) return below; }
    return null;
  }
  isA(cls, base) { return cls === base || Boolean(this.api && this.api.isA(cls, base)); }

  // type:Name(args), args in tokens (open, close)
  method(type, name, open) {
    const word = this.literal(open + 1);
    const only = word !== null && (isSym(this.tokens[open + 2], ')') || isSym(this.tokens[open + 2], ','));
    const lower = name[0].toLowerCase() + name.slice(1);
    if (!type) return only && /^(?:findFirst(?:ChildOfClass|ChildWhichIsA|AncestorOfClass|AncestorWhichIsA)|getService)$/.test(lower) && (!this.api || this.api.hasClass(word)) ? known(word) : null;
    if (type.event) return lower === 'wait' ? this.ofEvent(type.event) : null;
    if (type.list) return null;
    const node = type.node || type.from;
    switch (lower) {
      case 'getService': case 'service': case 'findService': return only && type.cls === 'DataModel' ? this.service(word) : null;
      case 'waitForChild': return only ? this.child(type, word) : null;
      case 'findFirstChild': {
        if (!only) return null;
        const own = this.child(type, word);
        return own || !node || !isSym(this.tokens[open + 2], ',') || !isKw(this.tokens[open + 3], 'true') ? own : this.of(this.find(node, (kid) => kid.name === word));
      }
      case 'findFirstChildOfClass': case 'findFirstChildWhichIsA': {
        if (!only) return null;
        const kid = node && node.kids.find((one) => (lower.endsWith('OfClass') ? one.cls === word : this.isA(one.cls, word)));
        return kid ? this.of(kid) : known(word);
      }
      case 'findFirstAncestorOfClass': case 'findFirstAncestorWhichIsA': return only ? known(word) : null;
      case 'clone': return type;
      case 'getChildren': case 'children': return { list: true, each: node && !type.character ? this.each(node, false) : null };
      case 'getDescendants': return { list: true, each: node && !type.character ? this.each(node, true) : null };
      case 'getPlayers': return { list: true, each: known('Player') };
      case 'getPlayerFromCharacter': return known('Player');
      case 'getMouse': return known('PlayerMouse');
      case 'loadAnimation': return known('AnimationTrack');
      default: return null;
    }
  }
  ofEvent(name) { return EVENTS[name] === 'character' ? character() : EVENTS[name] ? known(EVENTS[name]) : null; }
  // What all the children (or all below) of a node are.
  each(node, deep) {
    const key = deep ? 'allBelow' : 'allKids';
    if (node[key] === undefined) {
      const classes = new Set();
      const visit = (one) => { for (const kid of one.kids) { classes.add(kid.cls); if (deep) visit(kid); } };
      visit(node);
      node[key] = this.common([...classes].map((cls) => known(cls)));
    }
    return node[key];
  }

  // --- expressions ---

  // The first token of the object whose last token is "last", or -1.
  start(last) {
    const { tokens } = this;
    for (let i = last; i >= 0;) {
      const t = tokens[i];
      const before = tokens[i - 1];
      if (isSym(t, ')') || isSym(t, ']') || isSym(t, '}')) {
        const open = matchBackward(tokens, i);
        if (open < 0) return -1;
        const owner = tokens[open - 1];
        if (owner && (owner.type === 'name' || isSym(owner, ')') || isSym(owner, ']') || (owner.type === 'string' && !isSym(t, '}')))) { i = open - 1; continue; }
        return isSym(t, ']') ? -1 : open;
      }
      if (t.type === 'string') { if (before && (before.type === 'name' || isSym(before, ')') || isSym(before, ']'))) { i--; continue; } return i; }
      if (t.type !== 'name') return -1;
      if (isSym(before, '.') || isSym(before, ':')) { i -= 2; continue; }
      return i;
    }
    return -1;
  }
  before(i) {
    const from = this.start(i - 1);
    return from < 0 ? { from: -1, type: null } : { from, type: this.range(from, i) };
  }

  range(a, b, depth = 0) {
    if (depth > MAX_DEPTH || a >= b) return null;
    const { tokens } = this;
    // What an "if x:IsA(...)" around it says, unless more is known.
    const guard = this.guard(a, b);
    const type = this.plain(a, b, depth);
    if (!guard) return type;
    return type && !type.list && (type.node || this.isA(type.cls, guard.cls)) && tokens[a] ? type : guard;
  }
  plain(a, b, depth) {
    const { tokens } = this;
    // x or y, x and y: split where the weakest operator is.
    for (const word of ['or', 'and']) {
      const parts = this.split(a, b, word);
      if (parts === null) return null;
      if (parts.length < 2) continue;
      if (word === 'and') { const [from, to] = parts[parts.length - 1]; return this.range(from, to, depth + 1); }
      return this.common(parts.filter(([from, to]) => !(to === from + 1 && isKw(tokens[from], 'nil'))).map(([from, to]) => this.range(from, to, depth + 1)));
    }
    let type;
    let i = a + 1;
    const first = tokens[a];
    if (isSym(first, '(')) {
      const close = matchForward(tokens, a);
      if (close < 0) return null;
      type = this.range(a + 1, close, depth + 1);
      i = close + 1;
    } else if (first.type === 'name') {
      const maker = isName(first, 'Instance') && isSym(tokens[a + 1], '.') && isName(tokens[a + 2], 'new') && !this.bound('Instance', a);
      if (maker) {
        const open = a + 3;
        const word = this.literal(isSym(tokens[open], '(') ? open + 1 : open);
        if (word === null) return null;
        type = known(word);
        i = isSym(tokens[open], '(') ? matchForward(tokens, open) + 1 : open + 1;
      } else type = this.named(first.value, a, depth);
    } else return null;
    while (i < b) {
      if (!type) {
        // FindFirstChildOfClass("Tool") says enough whatever it is asked of.
        let at = i;
        while (at < b && !(isSym(tokens[at], ':') && isName(tokens[at + 1]) && isSym(tokens[at + 2], '('))) at = ['(', '[', '{'].includes(tokens[at].value) && tokens[at].type === 'symbol' ? matchForward(tokens, at) + 1 || b : at + 1;
        if (at >= b) return null;
        i = at;
      }
      const t = tokens[i];
      if (isSym(t, '.') && isName(tokens[i + 1])) { type = this.member(type, tokens[i + 1].value); i += 2; }
      else if (isSym(t, ':') && isName(tokens[i + 1])) {
        const open = i + 2;
        if (isSym(tokens[open], '(')) {
          type = this.method(type, tokens[i + 1].value, open);
          const close = matchForward(tokens, open);
          if (close < 0) return null;
          i = close + 1;
        } else return null;
      } else if (isSym(t, '[')) {
        const close = matchForward(tokens, i);
        if (close < 0) return null;
        const word = close === i + 2 ? this.literal(i + 1) : null;
        type = type && type.list ? type.each : word !== null ? this.member(type, word) : null;
        i = close + 1;
      } else return null; // a call of something, or an operator
      if (!type && i >= b) return null;
    }
    return type;
  }
  // [a, b) split at every "word" outside brackets and functions; null: it compares or calculates.
  split(a, b, word) {
    const { tokens } = this;
    const parts = [];
    let from = a;
    for (let i = a; i < b; i++) {
      const t = tokens[i];
      if (t.type === 'symbol') {
        if (t.value === '(' || t.value === '[' || t.value === '{') { const close = matchForward(tokens, i); if (close < 0) return null; i = close; continue; }
        if (['==', '~=', '<', '>', '<=', '>=', '..', '+', '-', '*', '/', '//', '%', '^', '#'].includes(t.value)) { if (word === 'or') return this.compares(a, b) ? null : []; }
      } else if (t.type === 'keyword') {
        if (t.value === word) { parts.push([from, i]); from = i + 1; } else if (t.value === 'function' || t.value === 'if') return null;
      }
    }
    parts.push([from, b]);
    return parts;
  }
  // Is the whole of it a comparison (not one inside "a == b and c")?
  compares(a, b) { for (let i = a; i < b; i++) if (isKw(this.tokens[i], 'and') || isKw(this.tokens[i], 'or')) return false; return true; }

  // --- names ---

  bound(name, i) {
    for (let block = this.blocks[this.blockAt[i]]; block; block = block.up) {
      const list = block.names.get(name);
      for (let at = list ? list.length - 1 : -1; at >= 0; at--) if (list[at].from <= i) return list[at];
    }
    return null;
  }
  named(name, i, depth) {
    const bind = this.bound(name, i) || this.globals.get(name);
    if (bind) {
      if (bind.type !== undefined) return bind.type;
      bind.type = null; // while it is being worked out: x = x.Parent
      bind.type = bind.given || this.common(bind.values.map((value) => value(depth + 1)));
      return bind.type;
    }
    if (name === 'script') return this.of(this.node);
    if (name === 'game' || name === 'Game') return known('DataModel', this.root);
    if (name === 'workspace' || name === 'Workspace') return this.service('Workspace');
    return null;
  }

  // --- what an "if" says ---

  guard(a, b) {
    if (!this.guards.length) return null;
    const key = this.text(a, b);
    let best = null;
    for (const guard of this.guards) if (guard.from <= a && a < guard.to && guard.key === key && (!best || guard.from >= best.from) && guard.bind === this.bound(this.tokens[a].value, a)) best = guard;
    return best && best.type;
  }
  // "x:IsA("C")" or "x.ClassName == "C"" in tokens [a, b) -> { key, type, at }.
  says(a, b) {
    const { tokens } = this;
    while (isSym(tokens[a], '(') && matchForward(tokens, a) === b - 1) { a++; b--; }
    const any = this.split(a, b, 'or');
    if (any && any.length > 1) {
      const all = any.map(([from, to]) => this.says(from, to));
      if (all.some((one) => !one || one.key !== all[0].key)) return null;
      const type = this.common(all.map((one) => one.type));
      return type ? { key: all[0].key, type, at: all[0].at } : null;
    }
    const isA = isSym(tokens[b - 1], ')') && isSym(tokens[b - 3], '(') && /^[iI]sA$/.test((tokens[b - 4] || {}).value) && isSym(tokens[b - 5], ':');
    const same = !isA && isSym(tokens[b - 2], '==') && /^[cC]lassName$/.test((tokens[b - 3] || {}).value) && isSym(tokens[b - 4], '.');
    const word = isA ? this.literal(b - 2) : same ? this.literal(b - 1) : null;
    const end = isA ? b - 5 : b - 4;
    if (word === null || this.start(end - 1) !== a) return null;
    return { key: this.text(a, end), type: known(word), at: a };
  }
  learn(said, from, to) { if (said && to > from) this.guards.push({ key: said.key, type: said.type, from, to, bind: this.bound(this.tokens[said.at].value, said.at) }); }

  // --- one pass over the code: blocks, their names and the ifs ---

  scan() {
    const { tokens } = this;
    const open = []; // { block } | { bracket } | { head: if, while or for } | { choice: an if-expression }
    let block = this.blocks[0];
    const declare = (name, from, more) => {
      const bind = Object.assign({ from, values: [] }, more);
      if (!block.names.has(name)) block.names.set(name, []);
      block.names.get(name).push(bind);
      return bind;
    };
    const begin = (from, more) => {
      block = Object.assign({ up: block, from, to: tokens.length, names: new Map(), id: this.blocks.length }, more);
      this.blocks.push(block);
      open.push({ block });
    };
    const close = (at) => {
      while (open.length && !open[open.length - 1].block) open.pop();
      if (!open.length) return null;
      const done = open.pop().block;
      done.to = at;
      block = done.up;
      return done;
    };
    const top = () => open[open.length - 1] || {};
    const given = (i) => { // "x: Script" at the ":" -> a type
      const t = tokens[i + 1];
      return isSym(tokens[i], ':') && isName(t) && this.api && this.api.hasClass(t.value) && t.value !== 'Instance' ? known(t.value) : null;
    };
    const skipType = (i) => { // after "x: Type", to the next , = ) or in
      let at = i;
      for (; at < tokens.length && !(isSym(tokens[at], ',') || isSym(tokens[at], '=') || isSym(tokens[at], ')') || tokens[at].type === 'keyword' || tokens[at].type === 'eof'); at++) {
        if (['(', '{', '['].includes(tokens[at].value) && tokens[at].type === 'symbol') { const end = matchForward(tokens, at); if (end < 0) return at; at = end; }
      }
      return at;
    };
    const set = new Set(); // "=" of locals and loops: no assignment of their own

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (top().closeAt === i) close(i);
      this.blockAt[i] = block.id || 0;
      if (t.type === 'symbol') {
        if (t.value === '(' || t.value === '[' || t.value === '{') open.push({ bracket: true });
        else if (t.value === ')' || t.value === ']' || t.value === '}') { if (top().bracket) open.pop(); }
        else if (t.value === '=' && !set.has(i) && !top().bracket) this.assigned(i);
        else if (t.value === ':' && /^[cC]onnect$|^Once$/.test((tokens[i + 1] || {}).value) && isSym(tokens[i + 2], '(') && isName(tokens[i + 3]) && isSym(tokens[i + 4], ')') && EVENTS[(tokens[i - 1] || {}).value]) {
          this.handlers.set(tokens[i + 3].value, tokens[i - 1].value);
        }
        continue;
      }
      // x:IsA("C") and ...: known for what comes after it.
      if (isKw(t, 'and') && isSym(tokens[i - 1], ')') && isSym(tokens[i - 3], '(')) {
        const from = this.start(i - 1);
        const said = from < 0 ? null : this.says(from, i);
        const end = said ? this.parser.sub(i + 1, 2) : -1;
        if (said) this.learn(said, i, end < 0 ? i : end);
      }
      if (t.type !== 'keyword') continue;
      switch (t.value) {
        case 'local': {
          if (isKw(tokens[i + 1], 'function')) { if (isName(tokens[i + 2])) declare(tokens[i + 2].value, i); break; }
          const names = [];
          let at = i + 1;
          while (isName(tokens[at])) {
            const one = { name: tokens[at].value, given: null };
            at++;
            if (isSym(tokens[at], '<')) at += 3; // <const>
            if (isSym(tokens[at], ':')) { one.given = given(at); at = skipType(at + 1); }
            names.push(one);
            if (!isSym(tokens[at], ',')) break;
            at++;
          }
          const values = [];
          if (isSym(tokens[at], '=')) {
            set.add(at);
            for (let from = at + 1; ;) {
              const end = this.end(from);
              if (end < 0) { values.push(null); at = from; break; }
              values.push([from, end]);
              at = end;
              if (!isSym(tokens[end], ',')) break;
              from = end + 1;
            }
          }
          names.forEach((one, n) => {
            const value = values[n];
            const bind = declare(one.name, at, one.given ? { given: one.given } : {});
            if (value && !(value[1] === value[0] + 1 && isKw(tokens[value[0]], 'nil'))) bind.values.push((depth) => this.range(value[0], value[1], depth));
            else if (!value && values.length) bind.values.push(() => null); // more names than values: a call gave it
          });
          break;
        }
        case 'function': {
          let at = i + 1;
          let handler = null;
          if (isName(tokens[at])) { handler = this.handlers.get(tokens[at].value) || { later: tokens[at].value }; while (isName(tokens[at]) || isSym(tokens[at], '.') || isSym(tokens[at], ':')) at++; }
          else if (isSym(tokens[i - 1], '(') && /^[cC]onnect$|^Once$/.test((tokens[i - 2] || {}).value) && isSym(tokens[i - 3], ':')) handler = (tokens[i - 4] || {}).value;
          if (isSym(tokens[at], '<')) while (at < tokens.length && !isSym(tokens[at], '(')) at++;
          if (!isSym(tokens[at], '(')) break;
          const end = matchForward(tokens, at);
          if (end < 0) break;
          for (let j = i + 1; j <= end; j++) this.blockAt[j] = block.id || 0;
          begin(end + 1);
          let n = 0;
          for (let j = at + 1; j < end; j++) {
            if (!isName(tokens[j])) continue;
            const type = isSym(tokens[j + 1], ':') ? given(j + 1) : null;
            const event = n === 0 ? handler : null;
            const bind = declare(tokens[j].value, end + 1, type ? { given: type } : {});
            if (!type) bind.values.push(() => this.ofEvent(event && event.later ? this.handlers.get(event.later) : event));
            n++;
            if (isSym(tokens[j + 1], ':')) j = skipType(j + 2) - 1;
          }
          i = end;
          break;
        }
        case 'if':
          open.push(inExpression(tokens, i) ? { choice: true } : { head: i + 1 });
          break;
        case 'elseif':
          if (top().choice) break;
          close(i);
          open.push({ head: i + 1 });
          break;
        case 'then': {
          if (top().choice) break;
          const from = open.length && top().head !== undefined ? open.pop().head : i;
          begin(i + 1, { said: this.test(from, i) });
          break;
        }
        case 'else':
          if (top().choice) { open.pop(); break; }
          close(i);
          begin(i + 1);
          break;
        case 'while':
          open.push({ head: i + 1, loop: true });
          break;
        case 'for': {
          const names = [];
          let at = i + 1;
          while (isName(tokens[at])) { names.push(tokens[at].value); at++; if (isSym(tokens[at], ':')) at = skipType(at + 1); if (!isSym(tokens[at], ',')) break; at++; }
          if (isSym(tokens[at], '=')) set.add(at);
          open.push({ head: at + 1, loop: true, names, through: isKw(tokens[at], 'in') });
          break;
        }
        case 'do': {
          const head = top().loop ? open.pop() : null;
          begin(i + 1);
          if (!head || !head.names) break;
          head.names.forEach((name, n) => declare(name, i + 1).values.push(() => (head.through && n === 1 ? this.loops(head.head, i) : null)));
          break;
        }
        case 'repeat': begin(i + 1); break;
        case 'until': { // its test still sees the block's locals
          while (open.length && !top().block) open.pop();
          const end = this.end(i + 1);
          if (end < 0 || !open.length) close(i); else top().closeAt = end;
          break;
        }
        case 'end': {
          const done = close(i);
          // if not x:IsA("C") then return end: known from here on.
          if (done && done.said && done.said.not && this.leaves(done.from, i)) done.said.after = { from: i + 1, block };
          break;
        }
        default:
      }
    }
    // The blocks' ends are known only now.
    for (const one of this.blocks) {
      if (!one.said) continue;
      for (const said of one.said.yes) this.learn(said, one.from, one.to);
      if (one.said.after) this.learn(one.said.not, one.said.after.from, one.said.after.block.to);
    }
  }
  // What the test of an "if" in tokens [a, b) says: { yes: [said], not: said }.
  test(a, b) {
    if (isKw(this.tokens[a], 'not')) return { yes: [], not: this.says(a + 1, b) };
    const parts = this.split(a, b, 'and') || [[a, b]];
    return { yes: parts.map(([from, to]) => this.says(from, to)).filter(Boolean), not: null };
  }
  leaves(a, b) {
    const last = this.tokens[b - 1];
    if (isKw(last, 'return') || isKw(last, 'break') || isName(last, 'continue')) return true;
    return isKw(this.tokens[a], 'return');
  }
  // for _, v in pairs(x:GetChildren()): what v is.
  loops(a, b) {
    const { tokens } = this;
    if (isName(tokens[a]) && /^i?pairs$/.test(tokens[a].value) && isSym(tokens[a + 1], '(')) { const close = matchForward(tokens, a + 1); return close < 0 ? null : this.loopList(a + 2, close); }
    if (isName(tokens[a], 'next') && isSym(tokens[a + 1], ',')) return this.loopList(a + 2, b);
    return this.loopList(a, b);
  }
  loopList(a, b) { const end = this.end(a); const type = this.range(a, end > 0 && end < b ? end : b); return type && type.list ? type.each : null; }

  // x = value (or a, b = ...) whose "=" is token i.
  assigned(i) {
    const { tokens } = this;
    const targets = [];
    let at = i - 1;
    for (;;) {
      const from = this.start(at);
      if (from < 0) return;
      targets.unshift(from === at ? tokens[at].value : null);
      if (!isSym(tokens[from - 1], ',')) break;
      at = from - 2;
    }
    let from = i + 1;
    for (const name of targets) {
      const end = from < 0 ? -1 : this.end(from);
      if (name) {
        const range = end < 0 ? null : [from, end];
        const none = range && end === from + 1 && isKw(tokens[from], 'nil');
        let bind = this.bound(name, i);
        if (!bind) { if (!this.globals.has(name)) this.globals.set(name, { values: [] }); bind = this.globals.get(name); }
        if (!none) bind.values.push(range ? (depth) => this.range(range[0], range[1], depth) : () => null);
      }
      from = end > 0 && isSym(tokens[end], ',') ? end + 1 : -1;
    }
  }
}

module.exports = { ScriptTypes };
