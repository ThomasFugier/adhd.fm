# ADHD.FM

Radio indépendante, presse musicale et magazine d’écoute. Le MVP tourne en local avec une file de diffusion JSON et un Studio éditorial sur SQLite. La programmation et les articles fournis sont fictifs.

## Démarrer

Node.js 22.13+ est requis.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

Ouvrez [ADHD.FM](http://127.0.0.1:3000) pour consulter la grille, la presse et le magazine. **Listen to radio** rejoint la grille dans le lecteur du bas. Sur mobile, le chevron ouvre ses commandes et sa pochette en plein écran.

Le serveur initialise `.radio-data/radio.sqlite` à la première lecture. Réglez `RADIO_DB_PATH` pour séparer des environnements ou placer la base sur un volume persistant.

Sur Vercel, la démo utilise SQLite en mémoire avec les données fournies. Si les variables système Vercel sont désactivées, configurez `RADIO_DB_PATH=:memory:` dans le projet. Un Studio hébergé avec sauvegarde des modifications nécessite un stockage persistant.

## Studio

Copiez `.env.example` dans `.env.local` et renseignez `STUDIO_ADMIN_USER`, `STUDIO_ADMIN_PASSWORD` (12 caractères minimum) et `STUDIO_SESSION_SECRET` (32 caractères minimum). Redémarrez le serveur et ouvrez [Studio](http://127.0.0.1:3000/studio). Aucun compte de production ou mot de passe par défaut n’est livré.

- **Radio** gère les émissions, leurs programmateurs et un modèle de grille. Le bouton **Schedule as JSON** enregistre une copie du modèle avec une date de départ UTC. Les heures affichées sur le site sont en Europe/Paris.
- **Press et Magazine** gèrent les contenus, images par URL, blocs réorganisables, brouillons et publication programmée en UTC.
- **Bibliothèque** gère les morceaux, leur pochette, durée, artiste, album, label, genre et référence Spotify.
- **Comptes** attribue les rôles Édition, Journalisme et Programmation avec leurs périmètres respectifs.

Le Studio en production doit être servi en HTTPS, avec une base persistante et sauvegardée. L’intégration Spotify est facultative. Consultez [les limites Spotify](SPOTIFY_LIMITATIONS.md).

## File de diffusion JSON

Déposez un fichier `.json` par journée ou créneau dans `.radio-data/queue/`. Le dossier est créé automatiquement. `RADIO_QUEUE_DIR` permet de choisir un autre emplacement. Le Studio liste les fichiers chargés et les erreurs détectées.

Partez de [l’exemple de diffusion](examples/diffusion.json) ou d’un export du Studio pour retrouver les identifiants `trackId` et `showId`. Indiquez `startsAt` avec un décalage explicite ou `Z`, puis ordonnez les passages par heure. Un passage commence à la fin du précédent, sauf si son propre `startsAt` fixe une heure ultérieure. Un `audioUrl` HTTPS ou local comme `/audio/morceau.mp3` permet de fournir un enregistrement autorisé. Ajoutez les fichiers audio locaux sous `public/audio/` avant de démarrer le serveur. Les fichiers JSON sont vérifiés en ordre alphabétique et un fichier en conflit avec un fichier déjà chargé est signalé dans Studio.

## Radio Spotify

**Listen to radio** rejoint la [playlist ADHD.FM](https://open.spotify.com/playlist/0bDLK5QkdnxG7ckq0yrQqt). L’horloge du serveur choisit le même morceau et sa position pour tous les auditeurs. L’ordre est mélangé de façon déterministe à chaque cycle. Le lecteur suit les changements de morceau en restant dans l’onglet. Choisir un morceau dans un article bascule le même lecteur en mode à la demande. **Back to radio** reprend au point en cours.

La liste de titres publiée dans `lib/radio-playlist.ts` est commune à tous les auditeurs. Mettez-la à jour lorsque la playlist change, avec les URI et durées en millisecondes des titres disponibles.

## Flux récent

Depuis la Radio, ouvrez **Recent stream** pour vérifier l’état de la connexion Spotify. La sélection est disponible avec un compte connecté et les permissions de lecture requises.

Pour activer l’intégration, configurez l’application Spotify et définissez `SPOTIFY_RECENT_MODE=true` dans `.env.local` ou les variables du projet Vercel. Ouvrez le site depuis la même origine que le callback enregistré. Dans **Recent stream**, cliquez sur **Link your Spotify account** pour connecter un compte Premium ou **Reconnect for playback** pour compléter ses permissions. Une fois la sélection chargée, cliquez sur **Play recent tracks** dans le lecteur du bas. Le lecteur reste actif entre les pages et le suivi renouvelle la sélection sans modifier la lecture en cours. [Documentation d’intégration](SPOTIFY_LIMITATIONS.md#flux-récent-privé)

## Vérifier

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright démarre le build de production en local sur le port 3086, avec sa propre base. Utilisez `PLAYWRIGHT_CHANNEL=chrome` pour Chrome installé, ou `RADIO_TEST_URL` pour un serveur déjà démarré. [Architecture et modèle de données](ARCHITECTURE.md).

## Identité graphique

Ouvrez [Generative Lab](http://127.0.0.1:3000/lab) pour explorer les sept familles, personnaliser leurs palettes et exporter un PNG ou une configuration JSON. Les presets sont enregistrés dans le navigateur. Les compositions de l’antenne dépendent de l’émission et celles du magazine dépendent du dossier.

La sauvegarde locale de l’interface précédente est dans `.backups/hors-onde-v1.zip`. Elle contient les sources et les visuels avec leur arborescence. Pour la relancer, extrayez-la dans un dossier séparé et lancez `npm ci`, puis `npm run dev`.

