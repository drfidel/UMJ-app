import { Helmet } from 'react-helmet-async';
import { useSiteAssets } from '@/lib/SiteAssetsContext';

interface SEOProps {
  title?: string;
  description?: string;
  type?: string;
  name?: string;
  url?: string;
  image?: string;
}

export default function SEO({
  title = 'Uganda Medical Journal',
  description = 'The Uganda Medical Journal is a peer-reviewed open access journal published by the Uganda Medical Association.',
  type = 'website',
  name = 'Uganda Medical Journal',
  url = 'https://www.uma.ug',
  image,
}: SEOProps) {
  const { getAssetUrl } = useSiteAssets();
  const resolvedImage = image || getAssetUrl('og_share_image');
  const fullTitle = title !== name ? `${title} | ${name}` : title;

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={description} />

      <meta property="og:type" content={type} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={url} />
      {resolvedImage && <meta property="og:image" content={resolvedImage} />}

      <meta name="twitter:creator" content={name} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={description} />
      {resolvedImage && <meta name="twitter:image" content={resolvedImage} />}

      <meta name="robots" content="index, follow" />
    </Helmet>
  );
}
