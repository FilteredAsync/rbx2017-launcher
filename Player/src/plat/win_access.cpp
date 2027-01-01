// The tree of a window for screen readers: what can be used or read, without
// the boxes around it. Nothing of this runs until such a program asks.
#include "plat/win_access.h"
#include <ole2.h>
#include <uiautomation.h>

namespace {
std::map<HWND, Document*> known;

typedef LRESULT(WINAPI* ReturnProvider)(HWND, WPARAM, LPARAM, IRawElementProviderSimple*);
typedef HRESULT(WINAPI* HostProvider)(HWND, IRawElementProviderSimple**);
typedef HRESULT(WINAPI* Raise)(IRawElementProviderSimple*, EVENTID);
typedef BOOL(WINAPI* Listening)();
template <class T> T uia(const char* name) { return dllFunction<T>("uiautomationcore.dll", name); }

Atom kindOf(const Node* n) { auto* r = n->attrOf(W_role); return r ? atom(*r) : 0; }
bool isHidden(const Node* n) {
  if (n->tag == W_text) return n->words.find_first_not_of(" \n\t") == string::npos;
  static const Atom hide = atom("aria-hidden"); auto* h = n->attrOf(hide);
  return !n->style || n->style->display == Display::None || n->style->hidden || (h && *h == "true");
}
bool isLeaf(const Node* n) { // read as one, whatever is inside
  switch (n->tag) { case W_text: case W_button: case W_a: case W_input: case W_select: case W_textarea: case W_img: case W_h1: case W_h2: case W_h3: case W_h4: case W_progress: case W_option: return true; }
  static const Atom leafs[] = {atom("option"), atom("link"), atom("img"), atom("tab"), atom("switch"), atom("button")}; Atom k = kindOf(n); for (Atom l : leafs) if (k == l) return true;
  return k == 0 && n->handles(Ev::Click) && !n->kids.empty();
}
bool counts(const Node* n) {
  static const Atom label = atom("aria-label");
  return isLeaf(n) || n->tag == W_main || n->tag == W_nav || n->tag == W_header || n->tag == W_form || n->tag == W_li || n->attrOf(W_role) || n->attrOf(label);
}
Node* upTo(Node* n) { for (n = n->parent; n; n = n->parent) if (n->parent && counts(n)) return n; return nullptr; } // none: the window
void kidsOf(Node* n, vector<Node*>& out) { if (n->parent && isLeaf(n)) return; for (auto& k : n->kids) if (!isHidden(k.get())) { if (counts(k.get())) out.push_back(k.get()); else kidsOf(k.get(), out); } }
// The one that is read for a node: itself, or the button it is in.
Node* wholeOf(Node* n) { Node* best = nullptr; for (Node* p = n; p && p->parent; p = p->parent) if (isLeaf(p) || (!best && counts(p))) best = p; return best; }

string tidy(const string& s) { string o; bool gap = false; for (char c : s) { if (c == ' ' || c == '\n' || c == '\t') gap = !o.empty(); else { if (gap) o += ' '; gap = false; o += c; } } return o; }
void wordsOf(const Node* n, string& o) { if (isHidden(n)) return; if (n->tag == W_text) { o += n->words; return; } static const Atom label = atom("aria-label"); if (auto* l = n->attrOf(label)) { o += ' ' + *l + ' '; return; } for (auto& k : n->kids) { wordsOf(k.get(), o); if (k->tag != W_text && (!k->style || k->style->display != Display::Inline || n->style->display != Display::Inline)) o += ' '; } }
string nameOf(Node* n) {
  static const Atom label = atom("aria-label"), alt = atom("alt");
  if (n->tag == W_text) return tidy(n->words);
  if (auto* l = n->attrOf(label)) return *l;
  if (n->tag == W_img) { auto* a = n->attrOf(alt); return a ? *a : ""; }
  string o;
  if (n->tag == W_input || n->tag == W_select || n->tag == W_textarea) {
    for (Node* p = n->parent; p; p = p->parent) if (p->tag == W_label) { for (auto& k : p->kids) if (k.get() != n) wordsOf(k.get(), o); break; }
    if (o.empty()) if (auto* p = n->attrOf(W_placeholder)) o = *p;
  } else if (isLeaf(n)) wordsOf(n, o);
  o = tidy(o); if (o.empty()) if (auto* t = n->attrOf(W_title)) o = *t;
  return o;
}
bool isToggle(const Node* n) { static const Atom sw = atom("switch"), pressed = atom("aria-pressed"), type = atom("type"); if (n->tag == W_input) { auto* t = n->attrOf(type); return t && *t == "checkbox"; } return kindOf(n) == sw || n->attrOf(pressed); }
bool isOn(const Node* n) { static const Atom a = atom("aria-checked"), b = atom("aria-pressed"); if (n->tag == W_input) return n->checked; for (Atom q : {a, b}) if (auto* v = n->attrOf(q)) return *v == "true"; return n->hasClass("on"); }
CONTROLTYPEID typeOf(const Node* n) {
  static const Atom tab = atom("tab"), tabs = atom("tablist"), dialog = atom("dialog"), option = atom("option"), link = atom("link"), img = atom("img"), type = atom("type"), sw = atom("switch");
  Atom k = kindOf(n); if (k == tab) return UIA_TabItemControlTypeId; if (k == tabs) return UIA_TabControlTypeId; if (k == dialog) return UIA_WindowControlTypeId; if (k == option) return UIA_ListItemControlTypeId; if (k == link) return UIA_HyperlinkControlTypeId; if (k == img) return UIA_ImageControlTypeId; if (k == sw) return UIA_CheckBoxControlTypeId;
  switch (n->tag) {
    case W_text: case W_h1: case W_h2: case W_h3: case W_h4: return UIA_TextControlTypeId; case W_a: return UIA_HyperlinkControlTypeId; case W_img: return UIA_ImageControlTypeId; case W_select: return UIA_ComboBoxControlTypeId; case W_textarea: return UIA_EditControlTypeId; case W_li: return UIA_ListItemControlTypeId; case W_progress: return UIA_ProgressBarControlTypeId; case W_option: return UIA_ListItemControlTypeId;
    case W_input: { auto* t = n->attrOf(type); if (!t) return UIA_EditControlTypeId; return *t == "checkbox" ? UIA_CheckBoxControlTypeId : *t == "radio" ? UIA_RadioButtonControlTypeId : *t == "range" ? UIA_SliderControlTypeId : UIA_EditControlTypeId; }
    case W_button: return UIA_ButtonControlTypeId;
  }
  return n->handles(Ev::Click) ? UIA_ButtonControlTypeId : UIA_GroupControlTypeId;
}
bool canBeFocused(const Node* n) { static const Atom t = atom("tabindex"); if (n->disabled) return false; if (auto* v = n->attrOf(t)) return toInt(*v) >= 0; return n->tag == W_button || n->tag == W_a || n->tag == W_input || n->tag == W_select || n->tag == W_textarea; }

struct Part final : IRawElementProviderSimple, IRawElementProviderFragment, IRawElementProviderFragmentRoot, IInvokeProvider, IToggleProvider, IValueProvider, IScrollItemProvider {
  long refs = 1; HWND w; N n; // no node: the window
  Part(HWND window, Node* node) : w(window), n(node) {}
  Document* doc() const { auto i = known.find(w); return i == known.end() ? nullptr : i->second; }
  bool there() const { auto* d = doc(); return d && (!n || n->document() == d); }
  template <class I> HRESULT give(I** out, Node* node) { *out = nullptr; if (node) *out = static_cast<I*>(new Part(w, node)); return S_OK; }

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void** out) override {
    *out = nullptr;
    if (id == __uuidof(IUnknown) || id == __uuidof(IRawElementProviderSimple)) *out = static_cast<IRawElementProviderSimple*>(this);
    else if (id == __uuidof(IRawElementProviderFragment)) *out = static_cast<IRawElementProviderFragment*>(this);
    else if (id == __uuidof(IRawElementProviderFragmentRoot) && !n) *out = static_cast<IRawElementProviderFragmentRoot*>(this);
    else if (id == __uuidof(IInvokeProvider)) *out = static_cast<IInvokeProvider*>(this);
    else if (id == __uuidof(IToggleProvider)) *out = static_cast<IToggleProvider*>(this);
    else if (id == __uuidof(IValueProvider)) *out = static_cast<IValueProvider*>(this);
    else if (id == __uuidof(IScrollItemProvider)) *out = static_cast<IScrollItemProvider*>(this);
    else return E_NOINTERFACE;
    AddRef(); return S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; } // on the window's thread only (see ProviderOptions)
  ULONG STDMETHODCALLTYPE Release() override { long r = --refs; if (!r) delete this; return r; }

  HRESULT STDMETHODCALLTYPE get_ProviderOptions(ProviderOptions* out) override { *out = (ProviderOptions)(ProviderOptions_ServerSideProvider | ProviderOptions_UseComThreading); return S_OK; }
  HRESULT STDMETHODCALLTYPE get_HostRawElementProvider(IRawElementProviderSimple** out) override { *out = nullptr; static auto host = uia<HostProvider>("UiaHostProviderFromHwnd"); return !n && host ? host(w, out) : S_OK; }
  HRESULT STDMETHODCALLTYPE GetPatternProvider(PATTERNID id, IUnknown** out) override {
    *out = nullptr; if (!n || !there()) return S_OK; CONTROLTYPEID t = typeOf(n.get());
    bool edits = t == UIA_EditControlTypeId || t == UIA_ComboBoxControlTypeId || t == UIA_SliderControlTypeId, toggles = isToggle(n.get());
    if (id == UIA_TogglePatternId && toggles) *out = static_cast<IToggleProvider*>(this); else if (id == UIA_ValuePatternId && edits && secret()) return S_OK; else if (id == UIA_ValuePatternId && edits) *out = static_cast<IValueProvider*>(this);
    else if (id == UIA_InvokePatternId && !edits && !toggles && (n->tag == W_a || n->tag == W_button || n->handles(Ev::Click))) *out = static_cast<IInvokeProvider*>(this); else if (id == UIA_ScrollItemPatternId) *out = static_cast<IScrollItemProvider*>(this);
    if (*out) AddRef(); return S_OK;
  }
  bool secret() const { static const Atom type = atom("type"); auto* t = n ? n->attrOf(type) : nullptr; return t && *t == "password"; }
  static HRESULT say(VARIANT* v, const string& s) { v->vt = VT_BSTR; v->bstrVal = SysAllocString(wide(s).c_str()); return S_OK; }
  static HRESULT say(VARIANT* v, bool b) { v->vt = VT_BOOL; v->boolVal = b ? VARIANT_TRUE : VARIANT_FALSE; return S_OK; }
  HRESULT STDMETHODCALLTYPE GetPropertyValue(PROPERTYID id, VARIANT* v) override {
    v->vt = VT_EMPTY; if (!there()) return UIA_E_ELEMENTNOTAVAILABLE; if (!n) return S_OK; Node* p = n.get();
    static const Atom label = atom("aria-label"), now = atom("aria-selected"), cur = atom("aria-current"), open = atom("aria-expanded"); Document* d = doc();
    switch (id) {
      case UIA_NamePropertyId: return say(v, nameOf(p));
      case UIA_ControlTypePropertyId: v->vt = VT_I4; v->lVal = typeOf(p); return S_OK;
      case UIA_HelpTextPropertyId: { auto* t = p->attrOf(W_title); if (t && *t != nameOf(p)) return say(v, *t); return S_OK; }
      case UIA_AutomationIdPropertyId: if (p->id) return say(v, wordOf(p->id)); return S_OK;
      case UIA_ClassNamePropertyId: return say(v, p->tag == W_text ? string() : wordOf(p->tag));
      case UIA_IsEnabledPropertyId: return say(v, !p->disabled);
      case UIA_IsKeyboardFocusablePropertyId: return say(v, canBeFocused(p));
      case UIA_HasKeyboardFocusPropertyId: return say(v, d->focus.get() == p);
      case UIA_IsPasswordPropertyId: return say(v, secret());
      case UIA_IsControlElementPropertyId: case UIA_IsContentElementPropertyId: return say(v, true);
      case UIA_IsOffscreenPropertyId: { Rect b = whole(p); return say(v, b.w <= 0 || b.h <= 0 || b.x >= d->w || b.y >= d->h || b.x + b.w <= 0 || b.y + b.h <= 0); }
      case UIA_IsDialogPropertyId_: return say(v, typeOf(p) == UIA_WindowControlTypeId);
      case UIA_HeadingLevelPropertyId_: v->vt = VT_I4; v->lVal = p->tag == W_h1 ? 80051 : p->tag == W_h2 ? 80052 : p->tag == W_h3 ? 80053 : p->tag == W_h4 ? 80054 : 80050; return S_OK;
      case UIA_ItemStatusPropertyId: for (Atom a : {now, cur}) if (auto* s = p->attrOf(a)) if (*s != "false") return say(v, string("selected")); if (auto* s = p->attrOf(open)) return say(v, string(*s == "true" ? "expanded" : "collapsed")); return S_OK;
    }
    return S_OK;
  }
  static constexpr PROPERTYID UIA_IsDialogPropertyId_ = 30174, UIA_HeadingLevelPropertyId_ = 30173;
  static Rect whole(Node* p) { // a text's lines stand in its block
    if (p->tag != W_text) return p->box();
    Node* b = p->parent; while (b && b->parent && b->frags.empty()) b = b->parent; if (!b) return {};
    Rect at = b->box(); float x0 = 1e9f, y0 = 1e9f, x1 = -1e9f, y1 = -1e9f; for (auto& f : b->frags) if (f.node == p) { float h = b->style ? b->style->size : 16; x0 = std::min(x0, f.x); x1 = std::max(x1, f.x + f.w); y0 = std::min(y0, f.y - h); y1 = std::max(y1, f.y + h * .3f); }
    return x1 < x0 ? p->parent->box() : Rect{at.x + x0 - b->scrollX, at.y + y0 - b->scrollY, x1 - x0, y1 - y0};
  }

  HRESULT STDMETHODCALLTYPE Navigate(NavigateDirection way, IRawElementProviderFragment** out) override {
    *out = nullptr; if (!there()) return UIA_E_ELEMENTNOTAVAILABLE; Node* self = n ? n.get() : doc()->root.get(); vector<Node*> l;
    if (way == NavigateDirection_FirstChild || way == NavigateDirection_LastChild) { kidsOf(self, l); return give(out, l.empty() ? nullptr : way == NavigateDirection_FirstChild ? l.front() : l.back()); }
    if (!n) return S_OK; Node* up = upTo(self);
    if (way == NavigateDirection_Parent) { *out = new Part(w, up); return S_OK; }
    kidsOf(up ? up : doc()->root.get(), l); for (size_t i = 0; i < l.size(); i++) if (l[i] == self) { if (way == NavigateDirection_NextSibling) return give(out, i + 1 < l.size() ? l[i + 1] : nullptr); return give(out, i ? l[i - 1] : nullptr); }
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetRuntimeId(SAFEARRAY** out) override { *out = nullptr; if (!n) return S_OK; int id[2] = {UiaAppendRuntimeId, (int)(intptr_t)n.get()}; *out = SafeArrayCreateVector(VT_I4, 0, 2); for (long i = 0; i < 2; i++) SafeArrayPutElement(*out, &i, &id[i]); return S_OK; }
  HRESULT STDMETHODCALLTYPE get_BoundingRectangle(UiaRect* r) override { *r = {0, 0, 0, 0}; if (!there() || !n) return S_OK; Rect b = whole(n.get()); float s = doc()->scale; POINT p{0, 0}; ClientToScreen(w, &p); *r = {p.x + b.x * s, p.y + b.y * s, b.w * s, b.h * s}; return S_OK; }
  HRESULT STDMETHODCALLTYPE GetEmbeddedFragmentRoots(SAFEARRAY** out) override { *out = nullptr; return S_OK; }
  HRESULT STDMETHODCALLTYPE SetFocus() override { if (there() && n && canBeFocused(n.get())) { ::SetFocus(w); doc()->setFocus(n.get(), true); } return S_OK; }
  HRESULT STDMETHODCALLTYPE get_FragmentRoot(IRawElementProviderFragmentRoot** out) override { *out = new Part(w, nullptr); return S_OK; }
  HRESULT STDMETHODCALLTYPE ElementProviderFromPoint(double x, double y, IRawElementProviderFragment** out) override { *out = nullptr; if (!there()) return S_OK; POINT p{(LONG)x, (LONG)y}; ScreenToClient(w, &p); Node* h = doc()->hit(p.x / doc()->scale, p.y / doc()->scale); return give(out, h ? wholeOf(h) : nullptr); }
  HRESULT STDMETHODCALLTYPE GetFocus(IRawElementProviderFragment** out) override { *out = nullptr; return there() ? give(out, doc()->focus ? wholeOf(doc()->focus.get()) : nullptr) : S_OK; }

  void click() { HWND window = w; N node = n; loop::post([window, node] { auto i = known.find(window); if (i != known.end() && node->document() == i->second && !node->disabled) i->second->clickOn(node.get()); }); }
  HRESULT STDMETHODCALLTYPE Invoke() override { if (!there() || !n) return UIA_E_ELEMENTNOTAVAILABLE; click(); return S_OK; }
  HRESULT STDMETHODCALLTYPE Toggle() override { return Invoke(); }
  HRESULT STDMETHODCALLTYPE get_ToggleState(ToggleState* s) override { *s = n && isOn(n.get()) ? ToggleState_On : ToggleState_Off; return S_OK; }
  HRESULT STDMETHODCALLTYPE SetValue(LPCWSTR s) override { if (!there() || !n || n->disabled || !edit::isText(n.get())) return UIA_E_ELEMENTNOTENABLED; doc()->setFocus(n.get(), true); n->select(); edit::insert(n.get(), narrow(s)); return S_OK; }
  HRESULT STDMETHODCALLTYPE get_Value(BSTR* s) override { string v; if (n && !secret()) { v = n->value(); if (n->tag == W_select) for (auto& o : n->kids) if (o->get("value") == v) { v = tidy(o->textContent()); break; } } *s = SysAllocString(wide(v).c_str()); return S_OK; }
  HRESULT STDMETHODCALLTYPE get_IsReadOnly(BOOL* b) override { *b = !(n && edit::isText(n.get()) && !n->disabled); return S_OK; }
  HRESULT STDMETHODCALLTYPE ScrollIntoView() override { if (there() && n) (n->tag == W_text ? n->parent : n.get())->scrollIntoView(); return S_OK; }
};
}

LRESULT access::answer(HWND w, Document* d, WPARAM a, LPARAM b) {
  static auto give = uia<ReturnProvider>("UiaReturnRawElementProvider"); if (!give) return 0;
  if (!known.count(w)) { known[w] = d; d->onFocus = [w](Node* n) { static auto listening = uia<Listening>("UiaClientsAreListening"); static auto raise = uia<Raise>("UiaRaiseAutomationEvent"); if (n && raise && listening && listening()) if (Node* q = wholeOf(n)) { auto* p = new Part(w, q); raise(p, UIA_AutomationFocusChangedEventId); p->Release(); } }; }
  auto* p = new Part(w, nullptr); LRESULT r = give(w, a, b, p); p->Release(); return r;
}
void access::gone(HWND w) { if (!known.erase(w)) return; static auto give = uia<ReturnProvider>("UiaReturnRawElementProvider"); if (give) give(w, 0, 0, nullptr); }
