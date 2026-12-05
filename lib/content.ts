export const stationName = 'ADHD.FM'

export type Track = { id: string; title: string; artist: string; album: string; duration: number; art: string; spotifyUri?: string; label?: string; genre?: string; audioUrl?: string }
export type Show = { id: string; title: string; host: string; description: string }
export type Slot = { trackId: string; showId: string }
export type Block = {
  type: 'text' | 'heading' | 'quote' | 'divider' | 'image' | 'gallery' | 'video' | 'artist' | 'album' | 'track' | 'playlist' | 'analysis' | 'timestamp' | 'embed' | 'link'
  text?: string
  title?: string
  url?: string
  images?: string[]
  trackIds?: string[]
  seconds?: number
}
export type Article = {
  slug: string; section: 'press' | 'magazine'; title: string; category: string; author: string; date: string
  description: string; art: string; tags: string[]; blocks: Block[]; status?: 'draft' | 'published'; publishAt?: string
}
export type Content = { tracks: Track[]; shows: Show[]; slots: Slot[]; articles: Article[]; anchor: number }

const sea = '/images/digue.webp'
const desk = '/images/studio.webp'
const tracks: Track[] = [
  { id: 'marea', title: 'Beneath the Surface', artist: 'Marea', album: 'Countercurrents', duration: 293, art: sea, label: 'Sillage', genre: 'Ambient dub' },
  { id: 'lignes', title: 'Vanishing Lines', artist: 'Marea', album: 'Countercurrents', duration: 248, art: sea, label: 'Sillage', genre: 'Ambient dub' },
  { id: 'nadir', title: 'Contour', artist: 'Nadir FM', album: 'Nothing to Report', duration: 326, art: desk, label: 'Transit', genre: 'Dub techno' },
  { id: 'lune', title: 'Nightfall', artist: 'Lune Basse', album: 'Echo Chamber', duration: 275, art: desk, label: 'Sillage', genre: 'Electronic' },
  { id: 'serein', title: 'Blind Spots', artist: 'Serein', album: 'Near Field', duration: 207, art: sea, label: 'Transit', genre: 'Electroacoustic' },
  { id: 'ima', title: 'At the Edge of Day', artist: 'Ima Sato', album: 'Indirect Light', duration: 315, art: desk, label: 'Matière', genre: 'Ambient' },
]
const shows: Show[] = [
  { id: 'derive', title: 'The Drift', host: 'Camille Vera', description: 'Dub, ambient and floating forms at the outer edges of electronic music.' },
  { id: 'relais', title: 'Night Relay', host: 'Malik Daoud', description: 'Bass music, tape noise and rhythms in half-light.' },
  { id: 'matiere', title: 'Slow Matter', host: 'Lou Marin', description: 'Sounds that take their time changing shape.' },
]
const articles: Article[] = [
  {
    slug: 'radios-libres', section: 'press', title: 'What Remains of Free Radio', category: 'Feature',
    author: 'Nina Sorel', date: '2026-11-25', description: 'In community studios, a different way of making radio is still passed on, record by record.',
    art: desk, tags: ['Free radio', 'Local scenes'], blocks: [
      { type: 'text', text: 'Sometimes it takes crossing a courtyard, climbing two flights of stairs and opening an unmarked door to hear what radio sounds like outside the big networks. On air, the voices have the intimacy of a conversation that runs long.' },
      { type: 'heading', title: 'Room to experiment' },
      { type: 'text', text: 'Programming grows out of time spent together. A resident presenter hands a newcomer a stack of records. A show opens with something discovered the night before. The studio gives those gestures a place to happen and time to unfold.' },
      { type: 'quote', text: 'Programming means deciding when to let the silence in.', title: 'Camille Vera, fictional radio programmer' },
      { type: 'image', url: desk, text: 'Illustration of a community radio studio.' },
      { type: 'text', text: 'What gets passed on at the mixing desk is as much about listening as technique. When a track comes on without an introduction, even the person who cued it can be surprised.' },
    ],
  },
  {
    slug: 'labels-sans-adresse', section: 'press', title: 'Labels Without an Address', category: 'Industry',
    author: 'Salomé Brun', date: '2026-11-18', description: 'A portrait of small labels that work remotely, release in short runs and set their own pace.',
    art: sea, tags: ['Labels', 'Publishing'], blocks: [
      { type: 'text', text: 'A box of cassettes under a desk can be enough to start a label. A physical release is made up of small, precise tasks, from designing the booklet to making the trip to the post office.' },
      { type: 'heading', title: 'Releasing at a slower pace' },
      { type: 'text', text: 'The gaps tell you something about a catalogue. The months between releases give records time to circulate through shops, radio shows and home listening.' },
    ],
  },
  {
    slug: 'courants-contraires', section: 'magazine', title: 'Countercurrents', category: 'Album focus',
    author: 'Lou Marin', date: '2026-11-28', description: 'Two pieces by Marea that let you hear the movement beneath an almost still surface.',
    art: sea, tags: ['Ambient dub', 'Sillage'], blocks: [
      { type: 'album', title: 'Countercurrents', trackIds: ['marea', 'lignes'] },
      { type: 'text', text: 'A bass line sweeps slowly across the stereo field. The bright pulses sound distant at first, then their echoes trace out a space of their own. On Countercurrents, the echoes take up as much room as the attacks.' },
      { type: 'heading', title: 'Beneath the Surface' },
      { type: 'track', trackIds: ['marea'] },
      { type: 'timestamp', title: 'Listen at 0:42', trackIds: ['marea'], seconds: 42, text: 'The pattern is easiest to follow if you listen to the echoes rather than the beat.' },
      { type: 'divider' },
      { type: 'analysis', title: 'Vanishing Lines', text: 'Listen at the edge of the frequency range. Small, high notes hang there as the bass drops away.', trackIds: ['lignes'] },
    ],
  },
  {
    slug: 'apprendre-lecho', section: 'magazine', title: 'Learning to Hear Echoes', category: 'Listening guide',
    author: 'Malik Daoud', date: '2026-11-21', description: 'A short selection that follows a sound after its source falls silent.',
    art: desk, tags: ['Dub', 'Listening'], blocks: [
      { type: 'text', text: 'The way a sound comes back can tell you what kind of room you are in. In dub, studio tools let you build that room and change its shape from bar to bar.' },
      { type: 'playlist', title: 'Three Echo Chambers', trackIds: ['nadir', 'lune', 'ima'] },
      { type: 'gallery', title: 'Listening Surfaces', images: [desk, sea] },
    ],
  },
]
export const demoContent: Content = {
  tracks, shows, articles,
  slots: tracks.map((track, i) => ({ trackId: track.id, showId: shows[Math.floor(i / 2)].id })),
  anchor: Date.UTC(2026, 0, 1),
}

export const acdcListeningArticle: Article = {
  slug: 'acdc-two-riffs', section: 'magazine', title: 'AC/DC in Two Riffs', category: 'Listening guide',
  author: stationName, date: '2026-12-05',
  description: 'Two title tracks, two singers, and a year that changed AC/DC.',
  art: desk, tags: ['AC/DC', 'Hard rock'], blocks: [
    { type: 'text', text: 'A year separates Highway to Hell (1979) and Back in Black (1980). Heard side by side, the two title tracks make it easy to hear what AC/DC carried across that year: guitar riffs you can sing back and a rhythm section that leaves them room.' },
    { type: 'heading', title: 'Highway to Hell' },
    { type: 'text', text: 'Listen to the space between the opening chords. That little gap gives the guitar its swagger before the drums settle in. Bon Scott sounds relaxed even when the chorus goes full throttle, as though he already knows everyone will sing along.' },
    { type: 'embed', title: 'Highway to Hell', text: 'AC/DC', url: 'https://open.spotify.com/track/2zYzyRzz6pRmhPzyfMEC8s' },
    { type: 'heading', title: 'Back in Black' },
    { type: 'text', text: 'After Scott’s death, Brian Johnson took over on vocals. On Back in Black, hear how the clipped opening chords leave a gap for the little guitar run. Johnson’s higher rasp comes in against that same space. The riff and the voice sound like they’re trading lines.' },
    { type: 'embed', title: 'Back in Black', text: 'AC/DC', url: 'https://open.spotify.com/track/08mG3Y1vljYA6bvDt4Wqkj' },
    { type: 'link', title: 'Highway to Hell · AC/DC’s official discography', url: 'https://www.acdc.com/music/highway-to-hell/' },
    { type: 'link', title: 'Back in Black · AC/DC’s official release notes', url: 'https://www.acdc.com/on-this-day-1980-5/' },
  ],
}
