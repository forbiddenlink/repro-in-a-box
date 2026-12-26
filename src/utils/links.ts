export interface PageLink {
  href: string;
  text: string;
  rel: string;
}

/**
 * Read links from `a[href]` elements. Runs in the browser through `page.$$eval`, so it must not
 * use anything from outside its own body.
 */
export function readLinks(anchors: Element[]): PageLink[] {
  return anchors.map((a) => {
    // An <a> inside an SVG has an SVGAnimatedString for href, not a string.
    const { href } = a as HTMLAnchorElement | SVGAElement;
    let url = typeof href === 'string' ? href : '';
    if (typeof href !== 'string') {
      try {
        url = new URL(href.baseVal, a.baseURI).href;
      } catch {
        // An SVG href that is not a valid URL is not a link to follow.
      }
    }
    return { href: url, text: a.textContent?.trim() ?? '', rel: a.getAttribute('rel') ?? '' };
  });
}
