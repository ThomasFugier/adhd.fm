import type { Block } from '../../lib/content';

export const blockTypes: Record<Block['type'], string> = {
  text: 'Text',
  heading: 'Subheading',
  quote: 'Quote',
  divider: 'Divider',
  image: 'Image',
  gallery: 'Gallery',
  video: 'Video',
  artist: 'Artist profile',
  album: 'Album',
  track: 'Track',
  playlist: 'Playlist',
  analysis: 'Analysis',
  timestamp: 'Timestamp',
  embed: 'Spotify embed',
  link: 'Link',
};
