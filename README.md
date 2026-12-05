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

**Listen to radio** rejoint la rotation partagée de la station. L’horloge du serveur choisit le même morceau et sa position pour tous les auditeurs. L’ordre est mélangé de façon déterministe à chaque cycle. Le lecteur suit les changements de morceau en restant dans l’onglet. Choisir un morceau dans un article bascule le même lecteur en mode à la demande. **Back to radio** reprend au point en cours.

Pour changer la rotation, ouvrez [radio-playlist.json](radio-playlist.json) dans GitHub et cliquez sur le crayon. Dupliquez un bloc par morceau et renseignez son titre, son artiste, le lien obtenu avec **Share → Copy Song Link** dans Spotify et sa durée au format `3:08` ou `3:08.320`. Enregistrez sur `main` avec **Commit changes** pour déclencher la mise à jour sur Vercel. Le fichier contient au départ les titres de la [playlist ADHD.FM](https://open.spotify.com/playlist/0bDLK5QkdnxG7ckq0yrQqt).

La synchronisation Spotify est facultative. Avec `RADIO_PLAYLIST_SOURCE=spotify` et l’autorisation du propriétaire de la playlist, le serveur recharge ses titres depuis Spotify. Il garde la liste en cache pendant une minute et utilise les durées Spotify pour synchroniser les lecteurs. Les mises à jour sont prises en compte pendant la diffusion aux changements de titre.

Pour activer la synchronisation, arrêtez le serveur de développement et lancez `node --env-file=.env.local scripts/authorize-radio.mjs`. Ouvrez l’adresse affichée et connectez le compte qui possède la playlist ou peut la modifier. Le callback local indiqué dans `.env.local` doit être enregistré pour l’application Spotify.

Le script vérifie l’accès à la playlist et écrit `SPOTIFY_RADIO_REFRESH_TOKEN` dans le fichier local ignoré `.env.spotify-radio`. Ajoutez cette valeur et `RADIO_PLAYLIST_SOURCE=spotify` dans les variables du projet Vercel pour Production avec le même `SPOTIFY_CLIENT_ID`, puis redéployez. Pour un essai local, ajoutez les deux variables dans `.env.local`. Si Spotify révoque le jeton ou qu’il expire, relancez l’autorisation.

## Compte Spotify

Configurez l’application Spotify et définissez `SPOTIFY_RECENT_MODE=true` dans `.env.local` ou les variables du projet Vercel. Ouvrez le site depuis la même origine que le callback enregistré. Sur **Spotify account** (`/recent`), cliquez sur **Link your Spotify account** pour connecter un compte Premium ou sur **Reconnect for playback** pour compléter ses permissions. **Disconnect Spotify** met fin à la session. [Documentation d’intégration](SPOTIFY_LIMITATIONS.md#compte-spotify)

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

