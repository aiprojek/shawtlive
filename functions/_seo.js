const APP_META = {
  title: 'ShawtLive — Aplikasi Siaran Radio Web & Studio DSP',
  description:
    'Siaran radio web langsung ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP dari browser atau ponsel. Lengkap dengan DSP, EQ 10 pita, rekam lokal & PWA offline.',
  path: '/',
};

const LANDING_META = {
  title: 'ShawtLive — Studio Siaran Radio Online dari Browser & Ponsel',
  description:
    'Mulai siaran radio ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP langsung dari browser. Dilengkapi DSP peredam dengung, EQ 10 pita, dan rekam lokal offline.',
  path: '/landing',
};

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function resolveSiteOrigin(request) {
  const url = new URL(request.url);
  return url.origin;
}

export async function renderSeoPage({ request, env, isLanding }) {
  const origin = resolveSiteOrigin(request);
  const meta = isLanding ? LANDING_META : APP_META;
  const canonicalUrl = `${origin}${meta.path}`;
  const ogImageUrl = `${origin}/og-image.png`;

  const assetUrl = new URL('/index.html', request.url);
  const assetRes = await env.ASSETS.fetch(assetUrl);
  if (!assetRes.ok) {
    return assetRes;
  }

  const headers = new Headers(assetRes.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-cache');

  if (typeof HTMLRewriter === 'function') {
    const rewritten = new HTMLRewriter()
      .on('title', {
        element(el) {
          el.setInnerContent(meta.title);
        },
      })
      .on('meta[name="description"], meta[property="og:description"], meta[name="twitter:description"]', {
        element(el) {
          el.setAttribute('content', meta.description);
        },
      })
      .on('meta[property="og:title"], meta[name="twitter:title"]', {
        element(el) {
          el.setAttribute('content', meta.title);
        },
      })
      .on('meta[property="og:image"], meta[name="twitter:image"]', {
        element(el) {
          el.setAttribute('content', ogImageUrl);
        },
      })
      .on('head', {
        element(el) {
          const safeCanonical = escapeHtmlAttr(canonicalUrl);
          el.append(
            `<link rel="canonical" href="${safeCanonical}" /><meta property="og:url" content="${safeCanonical}" />`,
            { html: true },
          );
        },
      })
      .transform(new Response(assetRes.body, { status: assetRes.status, headers }));

    return rewritten;
  }

  return new Response(assetRes.body, { status: assetRes.status, headers });
}
