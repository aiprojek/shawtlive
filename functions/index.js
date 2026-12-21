import { renderSeoPage } from './_seo.js';

export function onRequestGet({ request, env }) {
  return renderSeoPage({ request, env, isLanding: false });
}
