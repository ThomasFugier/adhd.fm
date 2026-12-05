# Architecture

## Application

Next.js App Router, React, TypeScript, Zustand, Zod et SQLite sont les fondations du MVP. Le style repose sur les propriétés CSS communes et sur les polices Archivo et IBM Plex Mono servies localement. SQLite et un éditeur de blocs typé simplifient l’installation locale. Le Studio opère dans une seule instance Node avec un disque persistant.

- Le groupe de routes public monte le lecteur dans un layout partagé. La navigation interne garde l’état Zustand et le fournisseur audio actifs. Studio possède sa propre interface et ses propres sessions.
- `readRadioQueue` valide les fichiers JSON locaux, résout les références SQLite et produit une chronologie non chevauchante. `resolveQueuedRadio(entries, fallback, now)` détermine le passage, sa position, les titres suivants et l’historique calculé. Le relais AC/DC commence au premier titre après un créneau et s’interrompt à l’heure du suivant. Avant tout premier passage, sa boucle est calée sur l’horloge UTC. Le client recharge les fichiers chaque minute.
- `PlaybackProvider` définit le contrat du lecteur. `MockPlaybackProvider` synthétise de courtes boucles originales avec Web Audio. `RecordedPlaybackProvider` lit les sources audio déclarées dans la file et rejoint l’horloge de l’antenne. RADIO, TRACK, ALBUM, PLAYLIST et EDITORIAL pilotent le transport. `WebRadioPlaybackProvider` accepte un flux indépendant autorisé pour une future exploitation.
- Press et Magazine utilisent des articles structurés et un renderer partagé. Les références temporelles déclenchent la lecture après un clic explicite. Les contenus Spotify s’ouvrent dans un lecteur officiel après action de l’utilisateur. Le retour au direct reprend la programmation courante.
- OAuth Spotify utilise une route serveur pour PKCE et le rafraîchissement des jetons. L’adaptateur `SpotifyPlaybackProvider` attend un transport de compte compatible avant activation. Le lecteur public utilise actuellement le fournisseur de démonstration.

## Données

| Entités du MVP | Stockage et intégrité |
| --- | --- |
| Track, Artist, Album, Label, MediaAsset | `tracks` avec ID stable et métadonnées éditoriales saisies. Artiste, album, label et URL de média sont des champs intégrés. |
| RadioShow, RadioSchedule, RadioProgram, BroadcastItem | Modèles dans `shows`, `settings` et `broadcast_slots`. Passages datés dans `.radio-data/queue/*.json`. |
| BroadcastHistory | Vue calculée des passages récents de la grille courante. |
| Article, Author, Category, Tag | `articles` avec slug unique, section, état et heure de publication. Auteur, catégorie et tags font partie des données éditoriales. |
| ArticleBlock, Playlist, PlaylistTrack | `article_blocks` référencés à leur article et ordonnés. Les sélections embarquées référencent les IDs des morceaux dans l’ordre choisi. |
| User, Role | `users` et ensemble de rôles contrôlé. L’administration initiale est configurée côté serveur. Les mots de passe des comptes locaux utilisent scrypt. |
| PlaybackSession, SpotifyConnection, SiteSettings | État du lecteur en mémoire. Session Spotify chiffrée dans un cookie HttpOnly à portée API. Paramètres de grille en base et capacités de déploiement en environnement. |

Le Studio vérifie les permissions côté serveur à chaque mutation. Les journalistes éditent leurs brouillons. Les éditeurs publient. Les programmateurs administrent la grille, les émissions et le catalogue. Le rôle admin gère les comptes et tous les périmètres. Les transactions protègent la réorganisation et les références. Les mises à jour de la grille et des articles rejettent une version devenue obsolète.

Pour une exploitation multi-instance, migrer les tables vers PostgreSQL et normaliser les artistes, albums, labels, médias, auteurs et taxonomies. Un historique immuable et des comptes de programmateurs reliés aux émissions prolongeraient le modèle actuel. En production, utiliser des sources audio pour lesquelles la station dispose des droits.

## Identité générative

`lib/generative.ts` rend sept familles Canvas 2D à partir d’une graine, de paramètres et d’un temps graphique. Le layout public utilise une tour SVG et des composants neutres. La Radio sélectionne une composition par émission et les dossiers du Magazine la déclinent par slug. Press s’appuie surtout sur les photographies et les filets typographiques.

`GraphicArtwork` dessine à la taille disponible, avec une résolution plafonnée et une animation limitée à 30 images par seconde. Le mouvement s’arrête hors écran et quand l’onglet est masqué, et suit `prefers-reduced-motion`. Le moteur ne lit aucun signal audio. Le Lab utilise le même rendu pour l’aperçu et les exports statiques.

## Visuels de démonstration

Les deux photos éditoriales ont été générées avec l’outil intégré ImageGen, puis compressées en WebP.

- `public/images/digue.webp` — « Square photographic record jacket for an independent experimental radio called Hors Onde. No writing or typography. Realistic cinematic editorial photograph, high angle view of a brutalist concrete sea breakwater extending from lower right into choppy cobalt ultramarine sea, a single white shaft of late afternoon light on white foam at the center, lots of rich saturated blue, coarse 35mm grain, slight halation, understated underground electronic record cover, stark composition. Edge to edge photo, no frames. »
- `public/images/studio.webp` — « Wide 3:2 black and white 35mm editorial photograph for an independent French underground music magazine. A hand reaching over a compact vintage mixing desk in a tiny nighttime community radio studio, desk with densely packed dials in foreground, background fading into dark, harsh direct flash, high tonal contrast, candid authentic DIY zine photography, no text, no clearly readable labels, no logos. »

