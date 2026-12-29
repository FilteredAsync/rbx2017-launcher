'use strict';

// Ads (#ads, lib/ads.js): the User Ads players make for their games, items and
// groups. The host approves or turns down each one in the inbox before it can
// run; the creator bids Robux to show it. This page has the decided ones. The
// file, its ids and its classes say "poster" because ad blockers stop files
// called ads.js and hide what is called ad-something (trends.js is not called
// analytics.js for the same reason).

const adView = { list: null, sizes: {}, error: null };
const AD_SIZES = { leaderboard: 'Leaderboard', skyscraper: 'Skyscraper', rectangle: 'Rectangle' };

async function loadAds() {
  try {
    const result = await getJson('/api/manage/posters');
    Object.assign(adView, { list: result.ads, sizes: result.sizes, error: null });
  } catch (error) {
    adView.error = error.message;
  }
  renderAds();
  renderNav();
  redraw('ads');
}

// Waiting, running or turned down: the colour and the word.
function adState(ad) {
  if (ad.status === 'pending') return ['busy', 'Waiting'];
  if (ad.status === 'rejected') return ['off', 'Turned down'];
  return ad.running ? ['live', 'Running'] : ['live', 'Approved'];
}

function adSummary(list) {
  const running = list.filter((ad) => ad.running).length;
  return list.length ? `${running || 'None'} running` : '';
}

function renderAds() {
  // The ones waiting are decided in the inbox.
  const waits = (adView.list || []).filter((ad) => ad.status === 'pending');
  const list = adView.list && adView.list.filter((ad) => ad.status !== 'pending');
  paint($('poster-sub'), JSON.stringify([adView.error, waits.length, list && adSummary(list)]), () => [adView.error || (list ? adSummary(list) : ''), waits.length ? link(`${waits.length} waiting in the inbox`, `inbox/d${waits[0].id}`) : null]);
  if (!list) return;
  paint($('poster-rows'), JSON.stringify([list, data.accounts.length, data.places.length]), () => (list.length ? list.map((ad) => {
    const [kind, text] = adState(ad);
    const [w, high] = adView.sizes[ad.size] || [1, 1];
    const today = ad.running ? `R$ ${number(ad.bidToday)}` : (ad.status === 'approved' ? 'Not running' : '\u2014');
    const status = h('span', { class: `state ${kind}`, text });
    if (ad.status === 'rejected' && ad.reason) status.title = ad.reason;
    return h('tr', {},
      h('td', {}, h('div', { class: 'poster-cell' },
        h('div', { class: 'poster-pic' }, h('img', { src: ad.image, alt: '', loading: 'lazy', style: `aspect-ratio: ${w} / ${high}` })),
        h('div', { class: 'game-text' }, h('div', { class: 'game-name' }, h('span', { text: ad.title || 'No title' })),
          h('div', { class: 'sub', text: `${AD_SIZES[ad.size] || ad.size} ${w} x ${high}` })))),
      h('td', { class: 'hide-sm' }, ad.target && ad.target.kind === 'game' && placeById(ad.target.id) ? link(ad.targetName, `games/${ad.target.id}`, 'plain') : h('span', { text: ad.targetName }), h('div', { class: 'sub', text: ad.target ? ad.target.kind : '' })),
      h('td', { class: 'hide-sm nowrap' }, playerLink(ad.userId, ad.by)),
      h('td', { class: 'nowrap' }, status),
      h('td', { class: 'hide-md nowrap', text: today }),
      h('td', { class: 'num', text: number(ad.impressions) }),
      h('td', { class: 'num', text: number(ad.clicks) }),
      h('td', { class: 'num hide-sm', text: `R$ ${number(ad.spent || 0)}` }),
      h('td', { class: 'actions' },
        ad.status === 'approved' ? iconBtn('close', 'Turn off', () => rejectAd(ad)) : null,
        ad.status === 'rejected' ? iconBtn('check', 'Approve', () => decideAd(ad, true)) : null,
        iconBtn('trash', 'Delete', () => deleteAd(ad))));
  }) : h('tr', {}, h('td', { class: 'empty-cell', colSpan: 9 }, h('div', { class: 'empty-start' }, h('div', { text: 'No ads yet.' }))))));
}

// Approve, or (approve false) turn down with a reason the creator sees.
const decideAd = (ad, approve, reason) => act(async () => {
  await change('POST', `/api/manage/posters/${ad.id}`, JSON.stringify({ approve, reason: reason || '', was: ad.status }));
  await loadAds();
}, approve ? 'Approving' : 'Turning it down', approve ? 'Approved' : 'Turned down');

function rejectAd(ad) {
  const why = h('textarea', { maxLength: 200, rows: 3, placeholder: 'What should they change? The creator sees this.' });
  openForm({
    title: `Turn down ${ad.title || 'this ad'}?`,
    ok: 'Turn down',
    body: [h('div', { class: 'field' }, h('span', { text: 'Reason (optional)' }), why)],
    save: async () => {
      await change('POST', `/api/manage/posters/${ad.id}`, JSON.stringify({ approve: false, reason: why.value.trim(), was: ad.status }));
      toast('Turned down', 'good');
      loadAds();
      return true;
    },
  });
}

async function deleteAd(ad) {
  if (!await ask(`Delete ${ad.title || 'this ad'}?`, 'Its picture and its numbers go with it. The creator is not refunded.', 'Delete', true)) return;
  act(async () => { await change('DELETE', `/api/manage/posters/${ad.id}`); await loadAds(); }, 'Deleting', 'Deleted');
}

views.ads = {
  title: 'Ads',
  show() { loadAds(); },
};

document.addEventListener('DOMContentLoaded', () => {
  // The numbers grow while the page is open.
  setInterval(() => { if (view === 'ads' && unlocked && !busy && !document.hidden) loadAds(); }, 60 * 1000);
});
