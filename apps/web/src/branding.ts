/**
 * Branding — the ONLY web file with the product / author branding text.
 */
export interface BrandLink { label: string; href: string }
export const BRAND: { product: string; tagline: string; org: { name: string; href?: string }; links: BrandLink[] } = {
  product: 'InfraMatrix',
  tagline: 'Open-source Infrastructure Tracker by',
  org: { name: 'Muhammed Noufal', href: 'https://muhammednoufal.cybermavericx.com' },
  links: [
    { label: 'cybermavericx.com', href: 'https://cybermavericx.com' },
    { label: 'GitHub', href: 'https://github.com/cybermavericx/inframatrix' },
  ],
};
