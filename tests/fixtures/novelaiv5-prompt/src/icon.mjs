import manifest from '../manifest.json' with { type: 'json' };

// Reuse the pen-nib silhouette from the plugin's brand icon on the document.
const [, penNibPath] = /<path\s[^>]*\sd="([^"]+)"/.exec(manifest.iconSvg);

export const NAIV5_FILE_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <path fill="#5b5ce6" d="M5.8 1.2h8.4l5.9 5.9v13.9a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 21V3a1.8 1.8 0 0 1 1.8-1.8Z"/>
  <path fill="#c4b5fd" d="M14.2 1.2v4.3a1.6 1.6 0 0 0 1.6 1.6h4.3Z"/>
  <path fill="#F5F3C2" fill-rule="evenodd" transform="translate(6.8 4.35) scale(.43)" d="${penNibPath}"/>
  <path fill="none" stroke="#f3f1ff" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" d="m7.9 16.3 1.9 1.55-1.9 1.55M12.2 16.7h4.2m-4.2 2.4h3"/>
</svg>`;
