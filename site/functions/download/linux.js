// /download/linux: straight to the newest Linux AppImage on GitHub
// (latest-linux.yml), or to the releases page if that can't be read.
import { cached, release, RELEASES } from '../../lib/edge.js';

export async function onRequest(context) {
  let target = `${RELEASES}/latest`;
  try {
    const response = await cached(context, '/release-linux', () => release('latest-linux'), 'GitHub did not answer.');
    if (response.ok) {
      const info = await response.json();
      if (info && typeof info.url === 'string' && info.url.startsWith(`${RELEASES}/download/`)) target = info.url;
    }
  } catch (error) { /* the releases page */ }
  return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } });
}
