/** Apply the same YouTube frame settings to notes and Canvas cards in hosted publications. */
import type {UrlEmbed} from "../ui/features/urlEmbed";
import type {PublicationResources} from "./resources";

export const publicationYouTubeFrame = {
  className: "kplex-publication-web-frame kplex-publication-video-frame",
  sandbox: "allow-scripts allow-same-origin allow-presentation",
  referrerPolicy: "strict-origin-when-cross-origin",
  allow: "encrypted-media; picture-in-picture",
  allowFullScreen: true,
} as const;

/** An offline export remains link-only when opened through a web server. */
export function canEmbedPublicationYouTube(resources: PublicationResources | undefined, video: UrlEmbed): boolean {
  return Boolean(resources && !resources.isOffline && ["https:", "http:"].includes(resources.siteURL.protocol)
    && new URL(video.url).origin !== resources.siteURL.origin);
}
