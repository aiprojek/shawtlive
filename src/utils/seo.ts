export interface RouteSeoMeta {
  title: string;
  description: string;
  path: '/' | '/landing';
}

export const APP_SEO: RouteSeoMeta = {
  title: 'ShawtLive — Aplikasi Siaran Radio Web & Studio DSP',
  description:
    'Siaran radio web langsung ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP dari browser atau ponsel. Lengkap dengan DSP, EQ 10 pita, rekam lokal & PWA offline.',
  path: '/',
};

export const LANDING_SEO: RouteSeoMeta = {
  title: 'ShawtLive — Studio Siaran Radio Online dari Browser & Ponsel',
  description:
    'Mulai siaran radio ke Icecast, SHOUTcast, Radio.co & WebRTC WHIP langsung dari browser. Dilengkapi DSP peredam dengung, EQ 10 pita, dan rekam lokal offline.',
  path: '/landing',
};

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel: string, href: string): void {
  let el = document.head.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export function syncRouteSeo(isLanding: boolean): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const meta = isLanding ? LANDING_SEO : APP_SEO;
  const origin = window.location.origin;
  const canonicalUrl = `${origin}${meta.path}`;
  const ogImageUrl = `${origin}/og-image.png`;

  document.title = meta.title;
  upsertMeta('name', 'description', meta.description);
  upsertMeta('property', 'og:title', meta.title);
  upsertMeta('property', 'og:description', meta.description);
  upsertMeta('property', 'og:url', canonicalUrl);
  upsertMeta('property', 'og:image', ogImageUrl);
  upsertMeta('name', 'twitter:title', meta.title);
  upsertMeta('name', 'twitter:description', meta.description);
  upsertMeta('name', 'twitter:image', ogImageUrl);
  upsertLink('canonical', canonicalUrl);
}
