import type { Site } from '@eolian/core';

/** Where sites and draft previews are reached. */
export interface UrlConfig {
  /** Public origin of the main site. */
  origin: string;
  /** Origin of the account area. */
  dashOrigin?: string;
  /** Base domain of published sites; unset: sites are shown under <origin>/s/. */
  sitesDomain?: string;
}

const at = (cfg: UrlConfig, label: string) =>
  cfg.sitesDomain ? `https://${label}.${cfg.sitesDomain}/` : `${cfg.origin}/s/${label}/`;

export const liveUrl = (cfg: UrlConfig, site: Pick<Site, 'slug'>) => at(cfg, site.slug);

/** Address of the open draft, from core.previewLabel. */
export const previewUrl = (cfg: UrlConfig, label: string | null) => (label ? at(cfg, label) : null);

/** Where the owner approves. The middleware moves /dashboard paths to the dash origin. */
export const reviewUrl = (cfg: UrlConfig, site: Pick<Site, 'id'>) =>
  `${cfg.dashOrigin ?? cfg.origin}/dashboard/${site.id}/review`;

/** Where the owner confirms facts and rules. */
export const factsUrl = (cfg: UrlConfig, site: Pick<Site, 'id'>) =>
  `${cfg.dashOrigin ?? cfg.origin}/dashboard/${site.id}/facts`;
